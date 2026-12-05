import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft, Bell, BellOff, Check, Inbox, Link as LinkIcon, Lock, LogOut, Mail, Search, Settings as SettingsIcon, Trash2, Volume2, VolumeX, X,
} from 'lucide-react';
import { createSocket, request } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { formatRelative, playChime, previewText, showDesktopNotification } from './lib/utils';
import { Ack, ConversationSummary, Message, Settings } from './types';
import { Avatar } from './components/Avatar';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { ThemeToggle } from './components/ThemeToggle';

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

  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(conversations)
      .filter((c) => c.lastMessage) // only conversations where someone actually wrote
      .filter((c) => !q || c.visitorName.toLowerCase().includes(q) || c.visitorEmail?.toLowerCase().includes(q) || c.lastMessage?.text.toLowerCase().includes(q))
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [conversations, query]);

  const totalUnread = useMemo(() => Object.values(conversations).reduce((n, c) => n + c.unreadForOwner, 0), [conversations]);

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Inbox` : 'Inbox';
  }, [totalUnread]);

  const login = async (password: string) => {
    if (!socket) throw new Error('Not connected yet.');
    const res = await request<AuthResponse>(socket, 'owner:login', { password });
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

  const send = async (body: { text?: string; image?: string; audio?: string }) => {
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
    return <LoginScreen onLogin={login} checking={checking || !connected} theme={theme} toggleTheme={toggleTheme} />;
  }

  const selected = selectedId ? conversations[selectedId] : null;

  return (
    <div className="h-[100dvh] flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {/* Conversation list */}
      <aside className={`${selected ? 'hidden md:flex' : 'flex'} w-full md:w-80 lg:w-96 flex-col border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900`}>
        <div className="px-4 pt-4 pb-3 space-y-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Avatar name={settings?.ownerName || 'Me'} size="md" online={connected} />
            <div className="flex-1 min-w-0">
              <h1 className="font-semibold leading-tight truncate">Inbox</h1>
              <p className="text-xs text-zinc-500 truncate">
                {connected ? `You're online as ${settings?.ownerName}` : 'Reconnecting…'}
              </p>
            </div>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <button
              onClick={() => setShowSettings(true)}
              className="p-2 rounded-full text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              title="Settings"
              aria-label="Settings"
            >
              <SettingsIcon size={18} />
            </button>
          </div>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations"
              className="w-full rounded-xl bg-zinc-100 dark:bg-zinc-800 pl-9 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent/30 placeholder:text-zinc-400"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {sorted.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-8 text-zinc-500">
              <Inbox size={36} className="mb-3 text-zinc-300 dark:text-zinc-700" />
              <p className="font-medium text-zinc-700 dark:text-zinc-300">{query ? 'No matches' : 'No conversations yet'}</p>
              {!query && <p className="text-sm mt-1">Share your chat link and messages from visitors will show up here in real time.</p>}
              {!query && <CopyLinkButton className="mt-4" />}
            </div>
          ) : (
            sorted.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors cursor-pointer border-l-2 ${
                  c.id === selectedId ? 'bg-accent/5 dark:bg-accent/10 border-accent' : 'border-transparent hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                }`}
              >
                <Avatar name={c.visitorName} online={c.online} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className={`truncate ${c.unreadForOwner ? 'font-semibold' : 'font-medium'}`}>{c.visitorName}</span>
                    <span className="ml-auto text-[11px] text-zinc-400 shrink-0">{c.lastMessage && formatRelative(c.lastMessage.timestamp)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-sm truncate ${c.unreadForOwner ? 'text-zinc-800 dark:text-zinc-200' : 'text-zinc-500'}`}>
                      {typing[c.id] ? <em className="text-accent not-italic">typing…</em> : (
                        <>
                          {c.lastMessage?.from === 'owner' && 'You: '}
                          {c.lastMessage?.text}
                        </>
                      )}
                    </span>
                    {c.unreadForOwner > 0 && (
                      <span className="ml-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-accent text-white text-[11px] font-semibold flex items-center justify-center">
                        {c.unreadForOwner}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Conversation */}
      <section className={`${selected ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0`}>
        {selected ? (
          <>
            <header className="flex items-center gap-3 px-3 sm:px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur">
              <button
                onClick={() => setSelectedId(null)}
                className="md:hidden p-2 -ml-1 rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Back to inbox"
              >
                <ArrowLeft size={20} />
              </button>
              <Avatar name={selected.visitorName} online={selected.online} />
              <div className="flex-1 min-w-0">
                <h2 className="font-semibold truncate">{selected.visitorName}</h2>
                <p className="text-xs text-zinc-500 truncate flex items-center gap-1.5">
                  <span>{typing[selected.id] ? 'typing…' : selected.online ? 'Online now' : 'Offline · they will see your reply when they come back'}</span>
                </p>
              </div>
              {selected.visitorEmail && (
                <a
                  href={`mailto:${selected.visitorEmail}`}
                  className="hidden sm:flex items-center gap-1.5 text-sm text-zinc-500 hover:text-accent px-3 py-1.5 rounded-full hover:bg-accent/10 transition-colors"
                  title={`Email ${selected.visitorEmail}`}
                >
                  <Mail size={16} />
                  <span className="max-w-[180px] truncate">{selected.visitorEmail}</span>
                </a>
              )}
              <button
                onClick={() => remove(selected.id)}
                className="p-2 rounded-full text-zinc-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
                title="Delete conversation"
                aria-label="Delete conversation"
              >
                <Trash2 size={18} />
              </button>
            </header>
            <MessageList
              messages={threads[selected.id] || []}
              me="owner"
              typingLabel={typing[selected.id] ? `${selected.visitorName} is typing…` : null}
            />
            <Composer
              resetKey={selected.id}
              onSend={send}
              onTyping={(t) => socket?.emit('typing', { conversationId: selected.id, isTyping: t })}
              disabled={!connected}
              placeholder={`Reply to ${selected.visitorName}…`}
            />
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8 text-zinc-500">
            <div className="w-16 h-16 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mb-4">
              <Inbox size={30} />
            </div>
            <p className="font-medium text-zinc-700 dark:text-zinc-300">Pick a conversation</p>
            <p className="text-sm mt-1 max-w-xs">
              {totalUnread > 0 ? `You have ${totalUnread} unread message${totalUnread > 1 ? 's' : ''}.` : "You're all caught up."}
            </p>
          </div>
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
          />
        )}
      </AnimatePresence>
    </div>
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
  theme,
  toggleTheme,
}: {
  onLogin: (password: string) => Promise<void>;
  checking: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Sign in · Inbox';
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onLogin(password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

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
        <h1 className="text-xl font-semibold tracking-tight mb-1">Owner inbox</h1>
        <p className="text-sm text-zinc-500 mb-6">Sign in to see and answer messages from your visitors.</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          autoComplete="current-password"
          className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400"
        />
        {error && <p className="text-sm text-rose-500 mt-2">{error}</p>}
        <button
          type="submit"
          disabled={!password || busy || checking}
          className="w-full mt-4 rounded-2xl bg-accent hover:bg-accent-hover text-white font-medium py-3 transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {checking ? 'Connecting…' : busy ? 'Signing in…' : 'Sign in'}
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
}: {
  settings: Settings;
  onClose: () => void;
  onSave: (patch: { ownerName: string; welcomeMessage: string }) => Promise<void>;
  soundOn: boolean;
  onToggleSound: () => void;
  notifPermission: NotificationPermission;
  onEnableNotifications: () => void;
  onLogout: () => void;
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

        <div className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800">
          <button onClick={onLogout} className="w-full flex items-center justify-center gap-2 rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 py-2.5 text-sm font-medium transition-colors cursor-pointer">
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </motion.div>
    </div>
  );
}
