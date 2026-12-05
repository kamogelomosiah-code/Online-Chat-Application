import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { motion } from 'motion/react';
import { LogOut, MessageCircle, Volume2, VolumeX } from 'lucide-react';
import { createSocket, request } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { playChime, previewText, randomId, showDesktopNotification } from './lib/utils';
import { Ack, Message, Settings } from './types';
import { Avatar } from './components/Avatar';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { ThemeToggle } from './components/ThemeToggle';

const newVisitorId = () => randomId().replace(/[^A-Za-z0-9_-]/g, '');

interface Profile {
  name: string;
  email?: string;
}

interface HelloResponse extends Ack {
  messages: Message[];
  ownerLastReadAt: number;
  settings: Settings;
}

export default function VisitorChat() {
  const [theme, toggleTheme] = useTheme();
  const [visitorId, setVisitorId] = useStoredState<string>('visitor_id', newVisitorId());
  const [profile, setProfile] = useStoredState<Profile | null>('visitor_profile', null);
  const [soundOn, setSoundOn] = useStoredState<boolean>('pref_sound', true);

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [seenAt, setSeenAt] = useState(0);
  const [ownerTyping, setOwnerTyping] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const profileRef = useRef(profile);
  profileRef.current = profile;
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;

  const hello = useCallback(
    async (s: Socket, p: Profile) => {
      const res = await request<HelloResponse>(s, 'visitor:hello', { visitorId, name: p.name, email: p.email });
      if (!res.ok) throw new Error(res.error || 'Could not start the chat.');
      setMessages(res.messages);
      setSeenAt(res.ownerLastReadAt);
      setSettings(res.settings);
    },
    [visitorId],
  );

  useEffect(() => {
    const s = createSocket();
    setSocket(s);

    s.on('connect', () => {
      setConnected(true);
      // Re-attach to the conversation after every (re)connect.
      if (profileRef.current) hello(s, profileRef.current).catch(() => {});
    });
    s.on('disconnect', () => setConnected(false));
    s.on('settings', (st: Settings) => setSettings(st));
    s.on('owner:status', ({ online }: { online: boolean }) => setSettings((prev) => (prev ? { ...prev, ownerOnline: online } : prev)));
    s.on('visitor:seen', ({ at }: { at: number }) => setSeenAt(at));
    s.on('typing', ({ from, isTyping }: { from: string; isTyping: boolean }) => {
      if (from === 'owner') setOwnerTyping(isTyping);
    });
    s.on('message:new', (msg: Message) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (msg.from === 'owner') {
        setOwnerTyping(false);
        if (soundRef.current) playChime();
        showDesktopNotification('New reply', previewText(msg));
      }
    });

    return () => {
      s.disconnect();
    };
  }, [hello]);

  const handleJoin = async (p: Profile) => {
    if (!socket) return;
    setJoining(true);
    setJoinError(null);
    try {
      await hello(socket, p);
      setProfile(p);
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    } catch (err) {
      setJoinError((err as Error).message);
    } finally {
      setJoining(false);
    }
  };

  const handleSend = async (body: { text?: string; image?: string; audio?: string }) => {
    if (!socket) return false;
    try {
      const res = await request<Ack & { message?: Message }>(socket, 'message:send', body);
      if (res.ok && res.message) {
        const msg = res.message;
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      return res.ok;
    } catch {
      return false;
    }
  };

  const leave = () => {
    // Start a fresh conversation next time (useful on shared devices).
    setProfile(null);
    setMessages([]);
    setSeenAt(0);
    setVisitorId(newVisitorId());
  };

  const ownerName = settings?.ownerName || '…';
  const ownerOnline = !!settings?.ownerOnline;

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-indigo-50 via-white to-sky-50 dark:from-zinc-950 dark:via-zinc-950 dark:to-indigo-950/40 text-zinc-900 dark:text-zinc-100 flex sm:items-center justify-center sm:p-6">
      <motion.main
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full sm:max-w-xl h-[100dvh] sm:h-[min(780px,92dvh)] flex flex-col bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl sm:rounded-3xl sm:border border-zinc-200/80 dark:border-zinc-800 sm:shadow-2xl sm:shadow-indigo-500/5 overflow-hidden"
      >
        {/* Header */}
        <header className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-zinc-200/80 dark:border-zinc-800">
          <Avatar name={ownerName} size="lg" online={ownerOnline} />
          <div className="flex-1 min-w-0">
            <h1 className="font-semibold text-base truncate">{ownerName}</h1>
            <p className="text-xs text-zinc-500 truncate">
              {!connected ? 'Connecting…' : ownerOnline ? 'Online now' : "Away · I'll reply soon"}
            </p>
          </div>
          {profile && (
            <button
              onClick={() => setSoundOn(!soundOn)}
              className="p-2 rounded-full text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              title={soundOn ? 'Mute sounds' : 'Turn sounds on'}
              aria-label="Toggle sounds"
            >
              {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
          )}
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
          {profile && (
            <button
              onClick={leave}
              className="p-2 rounded-full text-zinc-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
              title="Leave chat on this device"
              aria-label="Leave chat"
            >
              <LogOut size={18} />
            </button>
          )}
        </header>

        {profile ? (
          <>
            <MessageList
              messages={messages}
              me="visitor"
              seenAt={seenAt}
              typingLabel={ownerTyping ? `${ownerName} is typing…` : null}
              intro={
                settings?.welcomeMessage ? (
                  <div className="flex gap-2.5 items-end pb-2">
                    <Avatar name={ownerName} size="sm" />
                    <div className="max-w-[80%] bg-white dark:bg-zinc-800 border border-zinc-200/70 dark:border-zinc-700/60 rounded-2xl rounded-bl-md px-3.5 py-2 text-[15px] leading-relaxed shadow-sm">
                      {settings.welcomeMessage}
                    </div>
                  </div>
                ) : null
              }
            />
            <Composer onSend={handleSend} onTyping={(t) => socket?.emit('typing', { isTyping: t })} disabled={!connected} placeholder={`Message ${ownerName}…`} />
          </>
        ) : (
          <JoinForm ownerName={ownerName} welcome={settings?.welcomeMessage} onJoin={handleJoin} error={joinError} busy={joining || !connected} />
        )}
      </motion.main>
    </div>
  );
}

function JoinForm({
  ownerName,
  welcome,
  onJoin,
  error,
  busy,
}: {
  ownerName: string;
  welcome?: string;
  onJoin: (p: Profile) => void;
  error: string | null;
  busy: boolean;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onJoin({ name: name.trim(), email: email.trim() || undefined });
  };

  const field =
    'w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400 transition';

  return (
    <div className="flex-1 overflow-y-auto flex flex-col justify-center px-6 sm:px-10 py-8">
      <div className="w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mb-5">
        <MessageCircle size={28} />
      </div>
      <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Chat with {ownerName}</h2>
      <p className="text-zinc-500 mb-7 leading-relaxed">{welcome || 'Send a message and get a reply right here.'}</p>

      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Your name</span>
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Thabo" maxLength={40} autoFocus required />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">
            Email <span className="text-zinc-400 font-normal">(optional, so I can follow up)</span>
          </span>
          <input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" maxLength={120} />
        </label>
        {error && <p className="text-sm text-rose-500">{error}</p>}
        <button
          type="submit"
          disabled={!name.trim() || busy}
          className="w-full mt-2 rounded-2xl bg-accent hover:bg-accent-hover text-white font-medium py-3 transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {busy && name.trim() ? 'Connecting…' : 'Start chatting'}
        </button>
      </form>
      <p className="text-xs text-zinc-400 mt-6 text-center">Your conversation is saved on this device so you can come back to it.</p>
    </div>
  );
}
