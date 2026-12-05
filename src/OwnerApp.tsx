import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft, Bell, BellOff, Check, Inbox, Link as LinkIcon, Lock, LogOut, Mail, Phone, Search, Settings as SettingsIcon, Trash2, Volume2, VolumeX, X,
} from 'lucide-react';
import { createSocket, request } from './lib/socket';
import { uploadFile } from './lib/upload';
import { useStoredState, useTheme } from './lib/prefs';
import { formatLastSeen, formatRelative, playChime, previewText, showDesktopNotification } from './lib/utils';
import { Ack, ConversationSummary, Message, Settings } from './types';
import { Avatar } from './components/Avatar';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { ThemeToggle } from './components/ThemeToggle';
import { ChatHeader, ChatListItem, EmptyPane, IconButton } from './components/ChatParts';
import { AppFrame } from './components/AppFrame';

interface AuthResponse extends Ack {
  token: string;
  settings: Settings;
  conversations: ConversationSummary[];
}

export default function OwnerApp() {
  const [theme, toggleTheme] = useTheme();
  const [token, setToken] = useStoredState<string | null>('owner_token', null);
  const [soundOn, setSoundOn] = useStoredState<boolean>('pref_sound', true);

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(!!token);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [conversations, setConversations] = useState<Record<string, ConversationSummary>>({});
  const [threads, setThreads] = useState<Record<string, Message[]>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [typing, setTyping] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    'Notification' in window ? Notification.permission : 'denied',
  );

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;

  const applyAuth = useCallback((res: AuthResponse) => {
    setToken(res.token);
    setSettings(res.settings);
    setConversations(Object.fromEntries(res.conversations.map((c) => [c.id, c])));
    setAuthed(true);
  }, [setToken]);

  const openConversation = useCallback(async (s: Socket, id: string) => {
    const res = await request<Ack & { messages: Message[] }>(s, 'owner:open', { conversationId: id });
    if (res.ok) setThreads((prev) => ({ ...prev, [id]: res.messages }));
  }, []);

  useEffect(() => {
    const s = createSocket();
    setSocket(s);

    s.on('connect', async () => {
      setConnected(true);
      if (!tokenRef.current) return setChecking(false);
      try {
        const res = await request<AuthResponse>(s, 'owner:resume', { token: tokenRef.current });
        if (res.ok) {
          applyAuth(res);
          if (selectedRef.current) openConversation(s, selectedRef.current).catch(() => {});
        } else {
          setToken(null);
          setAuthed(false);
        }
      } catch {
        /* will retry on reconnect */
      } finally {
        setChecking(false);
      }
    });
    s.on('disconnect', () => setConnected(false));
    s.on('settings', (st: Settings) => setSettings(st));
    s.on('owner:conversation', (c: ConversationSummary) => setConversations((prev) => ({ ...prev, [c.id]: c })));
    s.on('owner:deleted', ({ conversationId }: { conversationId: string }) => {
      setConversations(({ [conversationId]: _, ...rest }) => rest);
      setSelectedId((cur) => (cur === conversationId ? null : cur));
    });
    s.on('typing', ({ conversationId, from, isTyping }: { conversationId: string; from: string; isTyping: boolean }) => {
      if (from === 'visitor') setTyping((prev) => ({ ...prev, [conversationId]: isTyping }));
    });
    s.on('message:new', (msg: Message) => {
      setThreads((prev) => {
        const list = prev[msg.conversationId];
        if (!list || list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [msg.conversationId]: [...list, msg] };
      });
      if (msg.from !== 'visitor') return;
      setTyping((prev) => ({ ...prev, [msg.conversationId]: false }));
      const viewing = selectedRef.current === msg.conversationId && document.visibilityState === 'visible';
      if (viewing) {
        // Mark it read straight away.
        s.emit('owner:open', { conversationId: msg.conversationId }, () => {});
      }
      if (!viewing || !document.hasFocus()) {
        if (soundRef.current) playChime();
        const name = conversationsRef.current[msg.conversationId]?.visitorName || 'Visitor';
        showDesktopNotification(`New message from ${name}`, previewText(msg), () => setSelectedId(msg.conversationId));
      }
    });

    return () => {
      s.disconnect();
    };
  }, [applyAuth, openConversation, setToken]);

  // Load and mark read whenever a conversation is opened.
  useEffect(() => {
    if (socket && authed && selectedId) openConversation(socket, selectedId).catch(() => {});
  }, [socket, authed, selectedId, openConversation]);

  // Coming back to the tab marks the open chat as read.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && socket && authed && selectedRef.current) {
        openConversation(socket, selectedRef.current).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [socket, authed, openConversation]);

  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(conversations)
      .filter((c) => c.lastMessage) // only conversations where someone actually wrote
      .filter((c) => !q || c.visitorName.toLowerCase().includes(q) || c.visitorEmail?.toLowerCase().includes(q) || c.visitorPhone?.includes(q) || c.lastMessage?.text.toLowerCase().includes(q))
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [conversations, query]);

  const totalUnread = useMemo(() => Object.values(conversations).reduce((n, c) => n + c.unreadForOwner, 0), [conversations]);

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Inbox` : 'Inbox';
  }, [totalUnread]);

  const login = async (password: string, create: boolean) => {
    if (!socket) throw new Error('Not connected yet.');
    const res = await request<AuthResponse>(socket, create ? 'owner:setup' : 'owner:login', { password });
    if (!res.ok) throw new Error(res.error || 'Sign in failed.');
    applyAuth(res);
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then(setNotifPermission).catch(() => {});
    }
  };

  const logout = () => {
    socket?.emit('owner:logout');
    setToken(null);
    setAuthed(false);
    setSelectedId(null);
    setThreads({});
    setConversations({});
  };

  const send = async (body: { text?: string; image?: string; audio?: string; fileId?: string }) => {
    if (!socket || !selectedId) return false;
    try {
      const res = await request<Ack & { message?: Message }>(socket, 'message:send', { ...body, conversationId: selectedId });
      if (res.ok && res.message) {
        const msg = res.message;
        setThreads((prev) => {
          const list = prev[msg.conversationId] || [];
          return list.some((m) => m.id === msg.id) ? prev : { ...prev, [msg.conversationId]: [...list, msg] };
        });
      }
      return res.ok;
    } catch {
      return false;
    }
  };

  const remove = (id: string) => {
    if (!window.confirm('Delete this conversation for good? The visitor will start a new one if they write again.')) return;
    socket?.emit('owner:delete', { conversationId: id });
  };

  if (!authed) {
    return (
      <LoginScreen
        onLogin={login}
        checking={checking || !connected || !settings}
        needsSetup={!!settings?.needsSetup}
        theme={theme}
        toggleTheme={toggleTheme}
      />
    );
  }

  const selected = selectedId ? conversations[selectedId] : null;

  const ownerName = settings?.ownerName || 'Me';

  return (
    <AppFrame>
      {/* Chat list */}
      <aside className={`${selected ? 'hidden md:flex' : 'flex'} w-full md:w-[340px] lg:w-[400px] shrink-0 flex-col bg-white dark:bg-zinc-900 border-r border-zinc-200 dark:border-zinc-800`}>
        <ChatHeader
          name={ownerName}
          online={connected}
          subtitle={connected ? 'online · your inbox' : 'reconnecting…'}
          actions={
            <>
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <IconButton onClick={() => setShowSettings(true)} title="Settings">
                <SettingsIcon size={20} />
              </IconButton>
            </>
          }
        />
        <div className="px-3 py-2">
          <div className="relative">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search or find a chat"
              className="w-full rounded-lg bg-panel pl-10 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent/30 placeholder:text-zinc-400"
            />
          </div>
        </div>
        {totalUnread > 0 && !query && (
          <div className="px-4 pb-1 text-xs font-medium text-accent">
            {totalUnread} unread message{totalUnread > 1 ? 's' : ''}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {sorted.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-8 text-zinc-500">
              <Inbox size={36} className="mb-3 text-zinc-300 dark:text-zinc-700" />
              <p className="font-medium text-zinc-700 dark:text-zinc-300">{query ? 'No chats found' : 'No chats yet'}</p>
              {!query && <p className="text-sm mt-1">Share your chat link. When someone writes to you, their chat appears here straight away.</p>}
              {!query && <CopyLinkButton className="mt-4" />}
            </div>
          ) : (
            sorted.map((c) => (
              <ChatListItem
                key={c.id}
                name={c.visitorName}
                online={c.online}
                active={c.id === selectedId}
                typing={typing[c.id]}
                unread={c.unreadForOwner}
                mine={c.lastMessage?.from === 'owner'}
                read={!!c.lastMessage && c.visitorLastReadAt >= c.lastMessage.timestamp}
                preview={c.lastMessage?.text}
                time={c.lastMessage ? formatRelative(c.lastMessage.timestamp) : ''}
                onClick={() => setSelectedId(c.id)}
              />
            ))
          )}
        </div>
      </aside>

      {/* Conversation */}
      <section className={`${selected ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0`}>
        {selected ? (
          <>
            <ChatHeader
              name={selected.visitorName}
              online={selected.online}
              onBack={() => setSelectedId(null)}
              highlight={!!typing[selected.id]}
              subtitle={typing[selected.id] ? 'typing…' : selected.online ? 'online' : formatLastSeen(selected.lastSeenAt)}
              actions={
                <>
                  {selected.visitorEmail && (
                    <a
                      href={`mailto:${selected.visitorEmail}`}
                      className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors"
                      title={`Email ${selected.visitorEmail}`}
                      aria-label={`Email ${selected.visitorEmail}`}
                    >
                      <Mail size={20} />
                    </a>
                  )}
                  {selected.visitorPhone && (
                    <a
                      href={`tel:${selected.visitorPhone}`}
                      className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors"
                      title={`Call ${selected.visitorPhone}`}
                      aria-label={`Call ${selected.visitorPhone}`}
                    >
                      <Phone size={20} />
                    </a>
                  )}
                  <IconButton onClick={() => remove(selected.id)} title="Delete chat" danger>
                    <Trash2 size={20} />
                  </IconButton>
                </>
              }
            />
            <MessageList
              messages={threads[selected.id] || []}
              me="owner"
              typing={!!typing[selected.id]}
              otherReadAt={selected.visitorLastReadAt}
              intro={
                selected.visitorEmail || selected.visitorPhone ? (
                  <div className="flex justify-center mb-2">
                    <span className="text-[12px] text-zinc-600 dark:text-zinc-300 bg-amber-50 dark:bg-zinc-800 px-3 py-1.5 rounded-lg shadow-sm">
                      {selected.visitorName} signed up with {selected.visitorEmail || selected.visitorPhone}
                    </span>
                  </div>
                ) : null
              }
            />
            <Composer
              resetKey={selected.id}
              onSend={send}
              onUpload={token ? (file, name) => uploadFile(token, file, name) : undefined}
              onTyping={(t) => socket?.emit('typing', { conversationId: selected.id, isTyping: t })}
              disabled={!connected}
              placeholder="Type a message"
            />
          </>
        ) : (
          <EmptyPane title="Your inbox">
            {totalUnread > 0
              ? `You have ${totalUnread} unread message${totalUnread > 1 ? 's' : ''}. Pick a chat on the left to reply.`
              : 'Pick a chat on the left to reply. New messages from visitors appear in real time.'}
          </EmptyPane>
        )}
      </section>

      <AnimatePresence>
        {showSettings && settings && socket && (
          <SettingsDialog
            settings={settings}
            onClose={() => setShowSettings(false)}
            onSave={async (patch) => {
              const res = await request<Ack & { settings: Settings }>(socket, 'owner:settings', patch);
              if (res.ok) setSettings(res.settings);
            }}
            soundOn={soundOn}
            onToggleSound={() => {
              if (!soundOn) playChime();
              setSoundOn(!soundOn);
            }}
            notifPermission={notifPermission}
            onEnableNotifications={() => {
              if ('Notification' in window) Notification.requestPermission().then(setNotifPermission).catch(() => {});
            }}
            onLogout={logout}
            onChangePassword={async (current, next) => {
              const res = await request<AuthResponse>(socket, 'owner:change-password', { current, next });
              if (!res.ok) throw new Error(res.error || 'Could not change the password.');
              applyAuth(res);
            }}
          />
        )}
      </AnimatePresence>
    </AppFrame>
  );
}

function CopyLinkButton({ className = '' }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(window.location.origin).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
      className={`inline-flex items-center gap-2 rounded-full border border-zinc-200 dark:border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer ${className}`}
    >
      {copied ? <Check size={16} className="text-emerald-500" /> : <LinkIcon size={16} />}
      {copied ? 'Link copied' : 'Copy chat link'}
    </button>
  );
}

function LoginScreen({
  onLogin,
  checking,
  needsSetup,
  theme,
  toggleTheme,
}: {
  onLogin: (password: string, create: boolean) => Promise<void>;
  checking: boolean;
  needsSetup: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = needsSetup ? 'Create your password · Inbox' : 'Sign in · Inbox';
  }, [needsSetup]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (needsSetup) {
      if (password.length < 8) return setError('Use at least 8 characters.');
      if (password !== confirm) return setError("The two passwords don't match.");
    }
    setBusy(true);
    try {
      await onLogin(password, needsSetup);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400';

  return (
    <div className="min-h-[100dvh] flex items-center justify-center p-6 bg-gradient-to-br from-indigo-50 via-white to-sky-50 dark:from-zinc-950 dark:via-zinc-950 dark:to-indigo-950/40 text-zinc-900 dark:text-zinc-100">
      <div className="absolute top-4 right-4">
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </div>
      <motion.form
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        onSubmit={submit}
        className="w-full max-w-sm bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-zinc-200/80 dark:border-zinc-800 rounded-3xl shadow-xl p-8"
      >
        <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mb-5">
          <Lock size={22} />
        </div>
        <h1 className="text-xl font-semibold tracking-tight mb-1">{needsSetup ? 'Create your password' : 'Owner sign in'}</h1>
        <p className="text-sm text-zinc-500 mb-6">
          {needsSetup
            ? "Welcome! Choose the password you'll use to open your inbox. You only do this once."
            : 'Sign in to see and answer messages from your visitors.'}
        </p>
        <div className="space-y-3">
          <div className="relative">
            <input
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? 'New password (8+ characters)' : 'Password'}
              autoFocus
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              className={`${field} pr-16`}
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-zinc-500 hover:text-accent px-2 py-1 cursor-pointer"
            >
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
          {needsSetup && (
            <input
              type={show ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Type it again"
              autoComplete="new-password"
              className={field}
            />
          )}
        </div>
        {error && <p className="text-sm text-rose-500 mt-2">{error}</p>}
        <button
          type="submit"
          disabled={!password || busy || checking}
          className="w-full mt-4 rounded-2xl bg-accent hover:bg-accent-hover text-white font-medium py-3 transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {checking ? 'Connecting…' : busy ? 'One moment…' : needsSetup ? 'Create password and open inbox' : 'Sign in'}
        </button>
        <a href="/" className="block text-center text-sm text-zinc-500 hover:text-accent mt-5">
          ← Back to the chat page
        </a>
      </motion.form>
    </div>
  );
}

function SettingsDialog({
  settings,
  onClose,
  onSave,
  soundOn,
  onToggleSound,
  notifPermission,
  onEnableNotifications,
  onLogout,
  onChangePassword,
}: {
  settings: Settings;
  onClose: () => void;
  onSave: (patch: { ownerName: string; welcomeMessage: string }) => Promise<void>;
  soundOn: boolean;
  onToggleSound: () => void;
  notifPermission: NotificationPermission;
  onEnableNotifications: () => void;
  onLogout: () => void;
  onChangePassword: (current: string, next: string) => Promise<void>;
}) {
  const [ownerName, setOwnerName] = useState(settings.ownerName);
  const [welcome, setWelcome] = useState(settings.welcomeMessage);
  const [saved, setSaved] = useState(false);

  const field =
    'w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2.5 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20';
  const row = 'w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        className="relative w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl shadow-2xl p-6 max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold">Settings</h2>
          <button onClick={onClose} className="p-1.5 rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            await onSave({ ownerName, welcomeMessage: welcome });
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
          }}
        >
          <label className="block">
            <span className="text-xs font-medium text-zinc-500 mb-1 block">Name visitors see</span>
            <input className={field} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} maxLength={40} />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-zinc-500 mb-1 block">Welcome message</span>
            <textarea className={`${field} resize-none`} rows={3} value={welcome} onChange={(e) => setWelcome(e.target.value)} maxLength={500} />
          </label>
          <button type="submit" className="rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium px-4 py-2 transition cursor-pointer">
            {saved ? 'Saved' : 'Save'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-1">
          <button className={row} onClick={onToggleSound}>
            <span className="flex items-center gap-2.5">{soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />} Sound for new messages</span>
            <span className={soundOn ? 'text-accent font-medium' : 'text-zinc-400'}>{soundOn ? 'On' : 'Off'}</span>
          </button>
          <button className={row} onClick={onEnableNotifications} disabled={notifPermission !== 'default'}>
            <span className="flex items-center gap-2.5">{notifPermission === 'granted' ? <Bell size={16} /> : <BellOff size={16} />} Desktop notifications</span>
            <span className={notifPermission === 'granted' ? 'text-accent font-medium' : 'text-zinc-400'}>
              {notifPermission === 'granted' ? 'On' : notifPermission === 'denied' ? 'Blocked in browser' : 'Turn on'}
            </span>
          </button>
          <div className="px-3 py-2.5">
            <CopyLinkButton />
          </div>
        </div>

        {!settings.passwordFromHost && <ChangePassword onChange={onChangePassword} fieldClass={field} />}

        <div className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800">
          <button onClick={onLogout} className="w-full flex items-center justify-center gap-2 rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 py-2.5 text-sm font-medium transition-colors cursor-pointer">
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function ChangePassword({ onChange, fieldClass }: { onChange: (current: string, next: string) => Promise<void>; fieldClass: string }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800">
      {!open ? (
        <button onClick={() => setOpen(true)} className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer">
          <Lock size={16} /> Change password
        </button>
      ) : (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setMsg(null);
            try {
              await onChange(current, next);
              setMsg({ ok: true, text: 'Password changed. Other devices are signed out.' });
              setCurrent('');
              setNext('');
            } catch (err) {
              setMsg({ ok: false, text: (err as Error).message });
            }
          }}
        >
          <input className={fieldClass} type="password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          <input className={fieldClass} type="password" placeholder="New password (8+ characters)" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-600' : 'text-rose-500'}`}>{msg.text}</p>}
          <button type="submit" disabled={!current || next.length < 8} className="rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium px-4 py-2 transition disabled:opacity-50 cursor-pointer">
            Change password
          </button>
        </form>
      )}
    </div>
  );
}
