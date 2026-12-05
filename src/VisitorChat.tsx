import { useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { motion } from 'motion/react';
import { LogOut, Volume2, VolumeX } from 'lucide-react';
import { ChatHeader, ChatListItem, IconButton } from './components/ChatParts';
import { AppFrame } from './components/AppFrame';
import { createSocket, request } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { formatLastSeen, formatRelative, playChime, previewText, showDesktopNotification } from './lib/utils';
import { Ack, Message, Settings, UserProfile } from './types';
import { SignUp } from './SignUp';
import { Avatar } from './components/Avatar';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { ThemeToggle } from './components/ThemeToggle';

interface HelloResponse extends Ack {
  messages: Message[];
  ownerLastReadAt: number;
  settings: Settings;
  user: UserProfile;
  signedOut?: boolean;
  needsName?: boolean;
}

export default function VisitorChat() {
  const [theme, toggleTheme] = useTheme();
  const [token, setToken] = useStoredState<string | null>('session_token', null);
  const [user, setUser] = useStoredState<UserProfile | null>('session_user', null);
  const [soundOn, setSoundOn] = useStoredState<boolean>('pref_sound', true);

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [seenAt, setSeenAt] = useState(0);
  const [ownerTyping, setOwnerTyping] = useState(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const userRef = useRef(user);
  userRef.current = user;
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    setMessages([]);
    setSeenAt(0);
  }, [setToken, setUser]);

  const hello = useCallback(
    async (s: Socket, t: string) => {
      const res = await request<HelloResponse>(s, 'visitor:hello', { token: t });
      if (!res.ok) {
        if (res.signedOut) signOut();
        return;
      }
      setUser(res.user);
      setMessages(res.messages);
      setSeenAt(res.ownerLastReadAt);
      setSettings(res.settings);
      if (document.visibilityState === 'visible') s.emit('visitor:read');
    },
    [signOut, setUser],
  );

  useEffect(() => {
    const s = createSocket();
    setSocket(s);

    s.on('connect', () => {
      setConnected(true);
      // Re-attach to the conversation after every (re)connect.
      if (tokenRef.current && userRef.current?.name) hello(s, tokenRef.current).catch(() => {});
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
      if (document.visibilityState === 'visible' && userRef.current?.name) s.emit('visitor:read');
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      s.disconnect();
    };
  }, [hello]);

  const handleSignedIn = async (t: string, u: UserProfile, needsName: boolean) => {
    setToken(t);
    setUser(u);
    if (needsName || !socket) return;
    await hello(socket, t).catch(() => {});
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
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
    socket?.emit('auth:logout', { token });
    signOut();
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
      <IconButton onClick={leave} title="Sign out on this device" danger>
        <LogOut size={20} />
      </IconButton>
    </>
  );

  const signedUp = !!token && !!user?.name;
  if (!signedUp || !user) {
    return (
      <AppFrame>
        <div className="flex-1 flex flex-col bg-white dark:bg-zinc-900">
          <header className="h-16 shrink-0 flex items-center justify-between px-4 bg-panel border-b border-black/5 dark:border-white/5">
            <span className="font-semibold text-accent">{settings?.appName || 'Chat'}</span>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </header>
          <SignUp
            socket={socket}
            connected={connected}
            appName={settings?.appName || 'Chat'}
            pendingToken={token && user && !user.name ? token : null}
            onSignedIn={handleSignedIn}
          />
        </div>
      </AppFrame>
    );
  }

  return (
    <AppFrame>
      {/* Chat list (wide screens): there is just the one chat, with the owner. */}
      <aside className="hidden md:flex w-[340px] lg:w-[380px] shrink-0 flex-col bg-white dark:bg-zinc-900 border-r border-zinc-200 dark:border-zinc-800">
        <ChatHeader name={user.name} subtitle={user.phone || user.email || 'You'} actions={actions} />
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
          Signed in as {user.phone || user.email}. Sign in with it on any device to see your chat.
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
