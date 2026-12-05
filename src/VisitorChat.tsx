import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { motion } from 'motion/react';
import { LogOut, MessageCircle, Volume2, VolumeX } from 'lucide-react';
import { ChatHeader, ChatListItem, IconButton } from './components/ChatParts';
import { AppFrame } from './components/AppFrame';
import { createSocket, request } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { formatLastSeen, formatRelative, playChime, previewText, randomId, showDesktopNotification } from './lib/utils';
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
      if (document.visibilityState === 'visible') s.emit('visitor:read');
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
    s.on('owner:status', ({ online, lastSeenAt }: { online: boolean; lastSeenAt: number }) =>
      setSettings((prev) => (prev ? { ...prev, ownerOnline: online, ownerLastSeenAt: lastSeenAt } : prev)),
    );
    s.on('visitor:seen', ({ at }: { at: number }) => setSeenAt(at));
    s.on('typing', ({ from, isTyping }: { from: string; isTyping: boolean }) => {
      if (from === 'owner') setOwnerTyping(isTyping);
    });
    s.on('message:new', (msg: Message) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (msg.from === 'owner') {
        setOwnerTyping(false);
        if (document.visibilityState === 'visible') s.emit('visitor:read');
        if (soundRef.current && !document.hasFocus()) playChime();
        showDesktopNotification('New reply', previewText(msg));
      }
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible' && profileRef.current) s.emit('visitor:read');
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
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
  const status = !connected
    ? 'connecting…'
    : ownerTyping
      ? 'typing…'
      : ownerOnline
        ? 'online'
        : settings?.ownerLastSeenAt
          ? formatLastSeen(settings.ownerLastSeenAt)
          : "away · I'll reply soon";
  const last = messages[messages.length - 1];

  const actions = (
    <>
      <IconButton onClick={() => setSoundOn(!soundOn)} title={soundOn ? 'Mute sounds' : 'Turn sounds on'}>
        {soundOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
      </IconButton>
      <ThemeToggle theme={theme} onToggle={toggleTheme} />
      <IconButton onClick={leave} title="Leave chat on this device" danger>
        <LogOut size={20} />
      </IconButton>
    </>
  );

  if (!profile) {
    return (
      <AppFrame>
        <div className="flex-1 flex flex-col bg-white dark:bg-zinc-900">
          <ChatHeader name={ownerName} online={ownerOnline} subtitle={status} actions={<ThemeToggle theme={theme} onToggle={toggleTheme} />} />
          <JoinForm ownerName={ownerName} welcome={settings?.welcomeMessage} onJoin={handleJoin} error={joinError} busy={joining || !connected} />
        </div>
      </AppFrame>
    );
  }

  return (
    <AppFrame>
      {/* Chat list (wide screens): there is just the one chat, with the owner. */}
      <aside className="hidden md:flex w-[340px] lg:w-[380px] shrink-0 flex-col bg-white dark:bg-zinc-900 border-r border-zinc-200 dark:border-zinc-800">
        <ChatHeader name={profile.name} subtitle="You" actions={actions} />
        <div className="px-4 py-2.5 text-xs font-medium text-zinc-500 uppercase tracking-wide">Chats</div>
        <ChatListItem
          name={ownerName}
          online={ownerOnline}
          active
          typing={ownerTyping}
          mine={last?.from === 'visitor'}
          read={!!last && seenAt >= last.timestamp}
          preview={last ? previewText(last) : settings?.welcomeMessage}
          time={last ? formatRelative(last.timestamp) : ''}
          onClick={() => {}}
        />
        <p className="mt-auto p-4 text-xs text-zinc-400 text-center">
          Your chat is saved on this device so you can come back to it.
          <a href="/admin" className="block mt-2 hover:text-accent">Owner sign in</a>
        </p>
      </aside>

      <section className="flex-1 min-w-0 flex flex-col">
        <ChatHeader
          name={ownerName}
          online={ownerOnline}
          subtitle={status}
          highlight={ownerTyping}
          actions={<div className="flex md:hidden">{actions}</div>}
        />
        <MessageList
          messages={messages}
          me="visitor"
          otherReadAt={seenAt}
          typing={ownerTyping}
          intro={
            <>
              <div className="flex justify-center mb-2">
                <span className="text-[12px] text-zinc-600 dark:text-zinc-300 bg-amber-50 dark:bg-zinc-800 px-3 py-1.5 rounded-lg shadow-sm text-center max-w-sm">
                  Messages here go straight to {ownerName}.
                </span>
              </div>
              {settings?.welcomeMessage && (
                <div className="flex justify-start mt-2.5">
                  <div className="bubble bubble-in has-tail relative max-w-[85%] sm:max-w-[65%] rounded-lg rounded-tl-none bg-white dark:bg-zinc-800 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] px-2.5 py-1.5 text-[14.5px] leading-[1.4]">
                    {settings.welcomeMessage}
                  </div>
                </div>
              )}
            </>
          }
        />
        <Composer onSend={handleSend} onTyping={(t) => socket?.emit('typing', { isTyping: t })} disabled={!connected} placeholder="Type a message" />
      </section>
    </AppFrame>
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
    <div className="flex-1 overflow-y-auto flex flex-col justify-center px-6 sm:px-10 py-8 w-full max-w-md mx-auto">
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
      <a href="/admin" className="text-xs text-zinc-400 hover:text-accent mt-3 text-center">
        Are you the owner? Sign in to your inbox
      </a>
    </div>
  );
}
