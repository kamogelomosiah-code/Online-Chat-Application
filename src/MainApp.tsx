import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { Headset, KeyRound, LogOut, Moon, MoreVertical, Palette, MessageCircle, Newspaper, PenSquare, Search, Sun, UserRound, Users, Volume2, VolumeX } from 'lucide-react';
import { AppFrame } from './components/AppFrame';
import { Avatar } from './components/Avatar';
import { Activity, ChatHeader, ChatListItem, EmptyPane, IconButton } from './components/ChatParts';
import { Composer, ComposerBody } from './components/Composer';
import { MessageList } from './components/MessageList';
import { FeedPanel, PeoplePanel, ProfileView } from './app/panels';
import { SectionNote } from './app/parts';
import { ArticleView, ContactsView } from './app/more';
import { AppearanceView } from './app/appearance';
import { SecurityView } from './app/security';
import { request } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { uploadFile } from './lib/upload';
import { formatLastSeen, formatRelative, playChime, previewText, showDesktopNotification } from './lib/utils';
import { Ack, DirectChatSummary, FeedMode, Me, Message, Post, PublicProfile, Settings, Topic, UserProfile } from './types';

type Tab = 'chats' | 'updates' | 'people';
type View =
  | { kind: 'dm'; userId: string }
  | { kind: 'support' }
  | { kind: 'profile'; userId: string }
  | { kind: 'post'; post: Post }
  | { kind: 'contacts' }
  | { kind: 'appearance' }
  | { kind: 'security' };

interface HelloResponse extends Ack {
  me: Me;
  followingIds: string[];
  chats: DirectChatSummary[];
  settings: Settings;
  signedOut?: boolean;
}

interface SupportHello extends Ack {
  messages: Message[];
  ownerLastReadAt: number;
  settings: Settings;
}

/**
 * The app for signed-up users: chats with other people (and with the site
 * owner for support), status updates, and finding people to follow.
 */
export default function MainApp({
  socket,
  connected,
  token,
  onSignOut,
  onSessionExpired,
}: {
  socket: Socket;
  connected: boolean;
  token: string;
  user: UserProfile;
  onSignOut: () => void;
  onSessionExpired: () => void;
}) {
  const [theme, toggleTheme] = useTheme();
  const [soundOn, setSoundOn] = useStoredState<boolean>('pref_sound', true);
  const [tab, setTab] = useState<Tab>('chats');
  const [view, setView] = useState<View | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  // Direct chats, keyed by the other person's user id.
  const [chats, setChats] = useState<Record<string, DirectChatSummary>>({});
  const [threads, setThreads] = useState<Record<string, Message[]>>({});
  const [dmUser, setDmUser] = useState<PublicProfile | null>(null);
  // What each person is doing in their chat with me right now: typing or recording.
  const [typing, setTyping] = useState<Record<string, Activity>>({});
  const typingTimers = useRef<Record<string, number>>({});
  const [chatFilter, setChatFilter] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  // Profile changes seen live (follow, presence), merged into lists.
  const [updated, setUpdated] = useState<Record<string, Partial<PublicProfile>>>({});

  // Support chat with the site owner.
  const [support, setSupport] = useState<Message[]>([]);
  const [supportSeenAt, setSupportSeenAt] = useState(0);
  const [supportReadAt, setSupportReadAt] = useState(() => Number(localStorage.getItem('support_read_at') || 0));
  const [ownerTyping, setOwnerTyping] = useState(false);

  // Who I follow (to place live posts in the Following feed) and who follows me.
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [followers, setFollowers] = useState<PublicProfile[]>([]);

  // Updates: posts, the feed being shown, topics.
  const [feed, setFeed] = useStoredState<FeedMode>('pref_feed', { mode: 'following' });
  const [topics, setTopics] = useState<Topic[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedVersion, setFeedVersion] = useState(0);
  const [newPosts, setNewPosts] = useState(0);

  const viewRef = useRef(view);
  viewRef.current = view;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const meRef = useRef(me);
  meRef.current = me;
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const followingRef = useRef(new Set<string>());
  followingRef.current = new Set(followingIds);
  const topicsRef = useRef(topics);
  topicsRef.current = topics;

  const visible = () => document.visibilityState === 'visible';

  const markSupportRead = useCallback(() => {
    socket.emit('visitor:read');
    const now = Date.now();
    setSupportReadAt(now);
    localStorage.setItem('support_read_at', String(now));
  }, [socket]);

  const loadFeed = useCallback(async () => {
    setFeedLoading(true);
    const f = feedRef.current;
    try {
      const [res, t] = await Promise.all([
        request<Ack & { posts: Post[] }>(socket, 'feed:get', f),
        request<Ack & { topics: Topic[] }>(socket, 'topics:list', {}),
      ]);
      if (res.ok && feedRef.current === f) setPosts(res.posts);
      if (t.ok) setTopics(t.topics);
    } catch {
      /* shown as an empty feed; reloads on reconnect */
    } finally {
      setFeedLoading(false);
      setNewPosts(0);
    }
  }, [socket]);

  const loadFollowers = useCallback(
    async (myId: string) => {
      const res = await request<Ack & { users: PublicProfile[] }>(socket, 'user:connections', { userId: myId, which: 'followers' }).catch(() => null);
      if (res?.ok) setFollowers(res.users);
    },
    [socket],
  );

  const openDm = useCallback(
    async (userId: string) => {
      setView({ kind: 'dm', userId });
      const res = await request<Ack & { user: PublicProfile; messages: Message[]; otherReadAt: number }>(socket, 'dm:open', { userId });
      if (!res.ok) return;
      setDmUser(res.user);
      setThreads((t) => ({ ...t, [userId]: res.messages }));
      setChats((c) => (c[userId] ? { ...c, [userId]: { ...c[userId], unread: 0, otherReadAt: res.otherReadAt, user: res.user } } : c));
    },
    [socket],
  );

  /** Show "typing…" / "recording audio…" for someone; it fades by itself if no update arrives. */
  const setActivity = useCallback((userId: string, activity: Activity) => {
    window.clearTimeout(typingTimers.current[userId]);
    setTyping((t) => (t[userId] === activity ? t : { ...t, [userId]: activity }));
    if (activity) {
      const ttl = activity === 'recording' ? 120_000 : 8_000;
      typingTimers.current[userId] = window.setTimeout(() => setTyping((t) => ({ ...t, [userId]: null })), ttl);
    }
  }, []);

  // ---- Connect and listen ---------------------------------------------

  useEffect(() => {
    const hello = async () => {
      const res = await request<HelloResponse>(socket, 'user:hello', { token, active: visible() }).catch(() => null);
      if (!res) return;
      if (!res.ok) {
        if (res.signedOut) onSessionExpired();
        return;
      }
      setMe(res.me);
      setFollowingIds(res.followingIds || []);
      loadFollowers(res.me.id);
      setSettings(res.settings);
      setChats(Object.fromEntries(res.chats.map((c) => [c.user.id, c])));
      const sup = await request<SupportHello>(socket, 'visitor:hello', { token }).catch(() => null);
      if (sup?.ok) {
        setSupport(sup.messages);
        setSupportSeenAt(sup.ownerLastReadAt);
      }
      const v = viewRef.current;
      if (v?.kind === 'dm') openDm(v.userId);
      if (tabRef.current === 'updates') loadFeed();
    };
    if (socket.connected) hello();
    socket.on('connect', hello);

    const onDmNew = ({ message, chat }: { message: Message; chat: DirectChatSummary }) => {
      const otherId = chat.user.id;
      const v = viewRef.current;
      const open = v?.kind === 'dm' && v.userId === otherId;
      const fromOther = message.from !== meRef.current?.id;
      if (threadsRef.current[otherId] || open) {
        setThreads((t) => {
          const list = t[otherId] || [];
          return list.some((m) => m.id === message.id) ? t : { ...t, [otherId]: [...list, message] };
        });
      }
      if (open && fromOther && visible()) {
        socket.emit('dm:read', { userId: otherId });
        chat = { ...chat, unread: 0 };
      }
      setChats((c) => ({ ...c, [otherId]: chat }));
      if (fromOther) {
        setActivity(otherId, null);
        if (soundRef.current && (!open || !document.hasFocus())) playChime();
        showDesktopNotification(chat.user.name, previewText(message) || 'New message', () => openDm(otherId));
      }
    };
    const onDmRead = ({ userId, at }: { userId: string; at: number }) =>
      setChats((c) => (c[userId] ? { ...c, [userId]: { ...c[userId], otherReadAt: at } } : c));
    const onDmTyping = ({ userId, isTyping, kind }: { userId: string; isTyping: boolean; kind?: 'typing' | 'recording' }) =>
      setActivity(userId, isTyping ? (kind === 'recording' ? 'recording' : 'typing') : null);
    const onPresence = ({ userId, online, lastSeenAt }: { userId: string; online: boolean; lastSeenAt: number }) => {
      if (!online) setActivity(userId, null);
      setUpdated((u) => ({ ...u, [userId]: { ...u[userId], online, lastSeenAt } }));
      setChats((c) => (c[userId] ? { ...c, [userId]: { ...c[userId], user: { ...c[userId].user, online, lastSeenAt } } } : c));
      setDmUser((d) => (d && d.id === userId ? { ...d, online, lastSeenAt } : d));
    };
    const onPostNew = (post: Post) => {
      const f = feedRef.current;
      const mine = post.userId === meRef.current?.id;
      const followedTopic = !!post.topic && topicsRef.current.some((t) => t.slug === post.topic && t.isFollowing);
      const inFollowing = mine || followingRef.current.has(post.userId) || followedTopic;
      const fits = f.mode === 'all' || (f.mode === 'topic' ? post.topic === f.topic : inFollowing);
      if (fits) setPosts((list) => (list.some((p) => p.id === post.id) ? list : [post, ...list]));
      if (!mine && inFollowing && tabRef.current !== 'updates') setNewPosts((n) => n + 1);
    };
    const onTopicsChanged = () => {
      if (tabRef.current === 'updates') request<Ack & { topics: Topic[] }>(socket, 'topics:list', {}).then((t) => t.ok && setTopics(t.topics)).catch(() => {});
    };
    const onPostDeleted = ({ postId }: { postId: string }) => setPosts((list) => list.filter((p) => p.id !== postId));
    const onCounts = (counts: { followers: number; following: number }) => {
      setMe((m) => (m ? { ...m, ...counts } : m));
      if (meRef.current) loadFollowers(meRef.current.id);
    };
    const onFollowNew = ({ user }: { user: PublicProfile }) => {
      setUpdated((u) => ({ ...u, [user.id]: { ...u[user.id], followsYou: true } }));
      showDesktopNotification('New follower', `${user.name} started following you`);
    };

    // Support chat events.
    const onSettings = (st: Settings) => setSettings(st);
    const onOwnerStatus = ({ online, lastSeenAt }: { online: boolean; lastSeenAt: number }) =>
      setSettings((prev) => (prev ? { ...prev, ownerOnline: online, ownerLastSeenAt: lastSeenAt } : prev));
    const onSeen = ({ at }: { at: number }) => setSupportSeenAt(at);
    const onTyping = ({ from, isTyping }: { from: string; isTyping: boolean }) => from === 'owner' && setOwnerTyping(isTyping);
    const onSupportMessage = (msg: Message) => {
      setSupport((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (msg.from === 'owner') {
        setOwnerTyping(false);
        if (viewRef.current?.kind === 'support' && visible()) markSupportRead();
        if (soundRef.current && !document.hasFocus()) playChime();
        showDesktopNotification('Support', previewText(msg));
      }
    };

    socket.on('dm:new', onDmNew);
    socket.on('dm:read', onDmRead);
    socket.on('dm:typing', onDmTyping);
    socket.on('presence', onPresence);
    socket.on('post:new', onPostNew);
    socket.on('post:deleted', onPostDeleted);
    socket.on('topics:changed', onTopicsChanged);
    socket.on('me:counts', onCounts);
    socket.on('follow:new', onFollowNew);
    socket.on('settings', onSettings);
    socket.on('owner:status', onOwnerStatus);
    socket.on('visitor:seen', onSeen);
    socket.on('typing', onTyping);
    socket.on('message:new', onSupportMessage);

    // Online means "has the app open in front". After 15s in the background
    // (another tab, phone locked) others see us as offline; back in front, online again.
    let awayTimer: number | null = null;
    const onVisible = () => {
      if (awayTimer) window.clearTimeout(awayTimer);
      if (!visible()) {
        awayTimer = window.setTimeout(() => socket.emit('presence:active', { active: false }), 15_000);
        return;
      }
      socket.emit('presence:active', { active: true });
      const v = viewRef.current;
      if (v?.kind === 'dm') {
        socket.emit('dm:read', { userId: v.userId });
        setChats((c) => (c[v.userId] ? { ...c, [v.userId]: { ...c[v.userId], unread: 0 } } : c));
      }
      if (v?.kind === 'support') markSupportRead();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      socket.off('connect', hello);
      socket.off('dm:new', onDmNew);
      socket.off('dm:read', onDmRead);
      socket.off('dm:typing', onDmTyping);
      socket.off('presence', onPresence);
      socket.off('post:new', onPostNew);
      socket.off('post:deleted', onPostDeleted);
      socket.off('topics:changed', onTopicsChanged);
      socket.off('me:counts', onCounts);
      socket.off('follow:new', onFollowNew);
      socket.off('settings', onSettings);
      socket.off('owner:status', onOwnerStatus);
      socket.off('visitor:seen', onSeen);
      socket.off('typing', onTyping);
      socket.off('message:new', onSupportMessage);
      document.removeEventListener('visibilitychange', onVisible);
      if (awayTimer) window.clearTimeout(awayTimer);
    };
  }, [socket, token, openDm, loadFeed, loadFollowers, markSupportRead, onSessionExpired, setActivity]);

  useEffect(() => {
    if (tab === 'updates') loadFeed();
  }, [tab, feed, loadFeed]);

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }, []);

  // ---- Actions ----------------------------------------------------------

  const toggleFollow = async (u: PublicProfile) => {
    const res = await request<Ack & { user: PublicProfile; me: { followers: number; following: number } }>(socket, 'follow:set', {
      userId: u.id,
      follow: !u.isFollowing,
    }).catch(() => null);
    if (!res?.ok) return null;
    setMe((m) => (m ? { ...m, ...res.me } : m));
    setFollowingIds((ids) => (res.user.isFollowing ? [...new Set([...ids, u.id])] : ids.filter((x) => x !== u.id)));
    setUpdated((x) => ({ ...x, [u.id]: { ...x[u.id], isFollowing: res.user.isFollowing, followers: res.user.followers } }));
    setChats((c) => (c[u.id] ? { ...c, [u.id]: { ...c[u.id], user: res.user } } : c));
    setDmUser((d) => (d && d.id === u.id ? res.user : d));
    setFeedVersion((v) => v + 1);
    return res.user;
  };

  const sendDm = async (userId: string, body: ComposerBody) => {
    try {
      const res = await request<Ack & { message: Message; chat: DirectChatSummary }>(socket, 'dm:send', {
        userId,
        text: body.text,
        fileId: body.fileId,
      });
      if (!res.ok) return false;
      setThreads((t) => {
        const list = t[userId] || [];
        return list.some((m) => m.id === res.message.id) ? t : { ...t, [userId]: [...list, res.message] };
      });
      setChats((c) => ({ ...c, [userId]: res.chat }));
      return true;
    } catch {
      return false;
    }
  };

  const sendSupport = async (body: ComposerBody) => {
    try {
      const res = await request<Ack & { message?: Message }>(socket, 'message:send', body);
      if (res.ok && res.message) {
        const msg = res.message;
        setSupport((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      return res.ok;
    } catch {
      return false;
    }
  };

  const deletePost = async (p: Post) => {
    await request(socket, 'post:delete', { postId: p.id }).catch(() => null);
    setPosts((list) => list.filter((x) => x.id !== p.id));
  };

  const upload = useCallback((file: Blob, name: string) => uploadFile(token, file, name), [token]);
  const openProfile = (userId: string) => setView({ kind: 'profile', userId });
  const openSupport = () => {
    setView({ kind: 'support' });
    markSupportRead();
  };

  // ---- Derived ------------------------------------------------------------

  const chatList = useMemo(() => {
    const q = chatFilter.trim().toLowerCase();
    return Object.values(chats)
      .filter((c) => !q || c.user.name.toLowerCase().includes(q))
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [chats, chatFilter]);
  const supportLast = support[support.length - 1];
  const supportUnread = support.filter((m) => m.from === 'owner' && m.timestamp > supportReadAt).length;
  const unreadTotal = Object.values(chats).reduce((n, c) => n + c.unread, 0) + supportUnread;
  const ownerName = settings?.ownerName || 'Support';
  const supportLabel = ownerName.toLowerCase() === 'support' ? 'Support' : `${ownerName} · Support`;
  const appName = settings?.appName || 'Chat';

  if (!me) {
    return (
      <AppFrame>
        <div className="flex-1 flex items-center justify-center text-zinc-500">{connected ? 'Loading your chats…' : 'Connecting…'}</div>
      </AppFrame>
    );
  }

  const activeDm = view?.kind === 'dm' ? view.userId : null;
  const dmProfile = activeDm ? (dmUser?.id === activeDm ? dmUser : chats[activeDm]?.user) : null;
  const dmChat = activeDm ? chats[activeDm] : null;

  const onlineFollowers = followers
    .map((f) => ({ ...f, online: updated[f.id]?.online ?? f.online }))
    .sort((a, b) => Number(b.online) - Number(a.online));
  const onlineCount = onlineFollowers.filter((f) => f.online).length;

  const navItem = (t: Tab, label: string, Icon: typeof MessageCircle, badge?: number) => (
    <button
      key={t}
      role="tab"
      aria-selected={tab === t}
      onClick={() => setTab(t)}
      className="flex-1 flex flex-col items-center gap-1 pt-3 pb-2 cursor-pointer group"
    >
      <span
        className={`relative w-16 h-8 rounded-full flex items-center justify-center transition-all duration-300 ease-emphasized ${
          tab === t ? 'bg-accent-container text-on-accent-container' : 'text-soft group-hover:bg-surface-3'
        }`}
      >
        <Icon size={22} strokeWidth={tab === t ? 2.3 : 1.9} />
        {!!badge && (
          <span className="absolute -top-1 right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-surface-1">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      <span className={`text-[12px] tracking-wide ${tab === t ? 'font-semibold text-zinc-900 dark:text-zinc-100' : 'font-medium text-soft'}`}>{label}</span>
    </button>
  );

  const tabTitle = tab === 'chats' ? 'Chats' : tab === 'updates' ? 'Updates' : 'People';

  return (
    <AppFrame>
      {/* ---------------- Left: tabs ---------------- */}
      <aside className={`${view ? 'hidden md:flex' : 'flex'} relative w-full md:w-[380px] lg:w-[420px] shrink-0 flex-col bg-surface-1`}>
        <header className="shrink-0 flex items-center gap-2 pl-5 pr-2 pt-4 pb-2">
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-accent truncate">{appName}</div>
            <h1 className="text-[28px] leading-tight font-normal tracking-tight">{tabTitle}</h1>
          </div>
          <button onClick={() => openProfile(me.id)} title="My profile" aria-label="My profile" className="cursor-pointer rounded-full ring-2 ring-transparent hover:ring-accent/40 transition">
            <Avatar name={me.name} photo={me.photo} size="md" online={connected} />
          </button>
          <div className="relative text-soft">
            <IconButton onClick={() => setMenuOpen(!menuOpen)} title="Menu">
              <MoreVertical size={22} />
            </IconButton>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-full mt-1 z-30 w-60 py-2 rounded-2xl bg-surface-2 shadow-xl ring-1 ring-black/5 dark:ring-white/5 text-zinc-800 dark:text-zinc-100" role="menu">
                  {[
                    { icon: soundOn ? VolumeX : Volume2, label: soundOn ? 'Mute sounds' : 'Turn sounds on', run: () => setSoundOn(!soundOn) },
                    { icon: theme === 'dark' ? Sun : Moon, label: theme === 'dark' ? 'Light mode' : 'Dark mode', run: toggleTheme },
                    { icon: Palette, label: 'Appearance', run: () => setView({ kind: 'appearance' }) },
                    { icon: KeyRound, label: 'Passkeys and sign-in', run: () => setView({ kind: 'security' }) },
                    { icon: LogOut, label: 'Sign out', run: onSignOut, danger: true },
                  ].map(({ icon: Icon, label, run, danger }) => (
                    <button
                      key={label}
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        run();
                      }}
                      className={`state-layer w-full flex items-center gap-3.5 px-4 h-12 text-[15px] text-left cursor-pointer ${danger ? 'text-rose-600 dark:text-rose-400' : ''}`}
                    >
                      <Icon size={20} className={danger ? '' : 'text-soft'} />
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </header>

        {tab === 'chats' && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-4 pt-1 pb-2">
              <label className="flex items-center gap-3 rounded-full bg-surface-3 px-4 h-12 focus-within:ring-2 focus-within:ring-accent/25 transition">
                <Search size={20} className="text-soft shrink-0" />
                <input
                  value={chatFilter}
                  onChange={(e) => setChatFilter(e.target.value)}
                  placeholder="Search chats"
                  className="flex-1 min-w-0 bg-transparent text-[15px] outline-none placeholder:text-soft"
                  aria-label="Search chats"
                />
              </label>
            </div>
            <div className="flex-1 overflow-y-auto pb-24">
              {onlineFollowers.length > 0 && !chatFilter && (
                <div className="pt-1 pb-3">
                  <div className="px-5 pb-2 flex items-center gap-2 text-[13px] font-medium text-soft">
                    {onlineCount > 0 ? (
                      <>
                        <span className="relative w-2 h-2 rounded-full bg-emerald-500 presence-ping" />
                        <span>Active now · {onlineCount}</span>
                      </>
                    ) : (
                      <span>Your followers · {onlineFollowers.length}</span>
                    )}
                  </div>
                  <div className="flex gap-2 overflow-x-auto px-3 [scrollbar-width:none]">
                    {onlineFollowers.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => openDm(f.id)}
                        className="state-layer w-[72px] shrink-0 flex flex-col items-center gap-1.5 py-1.5 rounded-2xl cursor-pointer"
                        title={`Chat with ${f.name}`}
                      >
                        <Avatar name={f.name} photo={f.photo} size="lg" online={f.online} className={f.online ? '' : 'opacity-70'} />
                        <span className="text-xs text-zinc-700 dark:text-zinc-300 truncate w-full text-center px-1">{f.name.split(' ')[0]}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {chatList.map((c) => (
                <ChatListItem
                  key={c.id}
                  name={c.user.name}
                  photo={c.user.photo}
                  online={c.user.online}
                  active={activeDm === c.user.id}
                  activity={typing[c.user.id]}
                  unread={c.unread}
                  mine={c.lastMessage?.from === me.id}
                  read={!!c.lastMessage && c.otherReadAt >= c.lastMessage.timestamp}
                  preview={c.lastMessage?.text}
                  time={c.lastMessage ? formatRelative(c.lastMessage.timestamp) : ''}
                  onClick={() => openDm(c.user.id)}
                />
              ))}
              {(!chatFilter || ownerName.toLowerCase().includes(chatFilter.toLowerCase())) && (
                <ChatListItem
                  name={supportLabel}
                  online={!!settings?.ownerOnline}
                  active={view?.kind === 'support'}
                  activity={ownerTyping ? 'typing' : null}
                  unread={supportUnread}
                  mine={supportLast?.from === 'visitor'}
                  read={!!supportLast && supportSeenAt >= supportLast.timestamp}
                  preview={supportLast ? previewText(supportLast) : 'Questions? Message the team here.'}
                  time={supportLast ? formatRelative(supportLast.timestamp) : ''}
                  onClick={openSupport}
                  icon={
                    <span className="relative w-12 h-12 shrink-0 rounded-full bg-accent-container text-on-accent-container flex items-center justify-center">
                      <Headset size={22} />
                      <span
                        className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full ring-[2.5px] ring-surface ${settings?.ownerOnline ? 'bg-emerald-500 presence-ping' : 'bg-zinc-300 dark:bg-zinc-600'}`}
                      />
                    </span>
                  }
                />
              )}
              {chatList.length === 0 && !chatFilter && (
                <SectionNote>
                  {followers.length > 0 ? 'Tap one of your followers above to start chatting, or find more people.' : 'Find friends by name, number or email and start chatting.'}
                  <button onClick={() => setTab('people')} className="block mx-auto mt-3 text-accent font-medium hover:underline cursor-pointer">
                    Find people
                  </button>
                </SectionNote>
              )}
            </div>
            <button
              onClick={() => setView({ kind: 'contacts' })}
              className="absolute right-4 bottom-[92px] z-10 h-14 pl-4 pr-5 rounded-2xl bg-accent-container text-on-accent-container shadow-lg shadow-black/10 flex items-center gap-2.5 font-medium text-[15px] hover:shadow-xl transition-all duration-200 active:scale-95 cursor-pointer"
              title="New chat"
              aria-label="New chat"
            >
              <PenSquare size={20} />
              New chat
            </button>
          </div>
        )}

        {tab === 'updates' && (
          <FeedPanel
            socket={socket}
            token={token}
            me={me}
            posts={posts}
            loading={feedLoading}
            onPosted={(p) => {
              setPosts((list) => (list.some((x) => x.id === p.id) ? list : [p, ...list]));
              setFeedVersion((v) => v + 1);
            }}
            topics={topics}
            feed={feed}
            onFeedChange={(f) => {
              setPosts([]);
              setFeed(f);
            }}
            onTopicsChange={setTopics}
            onDelete={deletePost}
            onOpenProfile={openProfile}
            onOpenPost={(p) => setView({ kind: 'post', post: p })}
          />
        )}

        {tab === 'people' && <PeoplePanel socket={socket} onOpenProfile={openProfile} onToggleFollow={toggleFollow} updated={updated} />}

        {/* Material navigation bar */}
        <nav className="shrink-0 flex bg-surface-2 pb-[env(safe-area-inset-bottom)]" role="tablist">
          {navItem('chats', 'Chats', MessageCircle, unreadTotal)}
          {navItem('updates', 'Updates', Newspaper, newPosts)}
          {navItem('people', 'People', Users)}
        </nav>
      </aside>

      {/* ---------------- Right: open chat or profile ---------------- */}
      <section className={`${view ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col bg-surface`}>
        {!view && (
          <EmptyPane title={`Welcome, ${me.name.split(' ')[0]}`}>
            Pick a chat, or tap New chat to message one of your followers. Share what's happening in Updates, and follow people and topics.
          </EmptyPane>
        )}

        {view?.kind === 'dm' && dmProfile && (
          <>
            <ChatHeader
              name={dmProfile.name}
              photo={dmProfile.photo}
              online={dmProfile.online}
              onBack={() => setView(null)}
              onTitleClick={() => openProfile(dmProfile.id)}
              activity={typing[dmProfile.id]}
              subtitle={dmProfile.online ? 'online' : formatLastSeen(dmProfile.lastSeenAt)}
              actions={
                <IconButton onClick={() => openProfile(dmProfile.id)} title="View profile">
                  <UserRound size={20} />
                </IconButton>
              }
            />
            <MessageList
              messages={threads[dmProfile.id] || []}
              me={me.id}
              typing={typing[dmProfile.id] === 'typing'}
              otherReadAt={dmChat?.otherReadAt || 0}
              intro={
                <div className="flex justify-center mb-2">
                  <span className="text-[12.5px] text-on-accent-container bg-accent-container/70 px-4 py-2 rounded-2xl text-center max-w-sm">
                    {dmProfile.isFollowing ? `You follow ${dmProfile.name}.` : `Say hi to ${dmProfile.name}!`} Share text, photos, videos, voice notes and documents.
                  </span>
                </div>
              }
            />
            <Composer
              resetKey={dmProfile.id}
              onSend={(body) => sendDm(dmProfile.id, body)}
              onUpload={upload}
              onTyping={(t) => socket.emit('dm:typing', { userId: dmProfile.id, isTyping: t, kind: 'typing' })}
              onRecording={(r) => socket.emit('dm:typing', { userId: dmProfile.id, isTyping: r, kind: 'recording' })}
              disabled={!connected}
              placeholder="Type a message"
            />
          </>
        )}

        {view?.kind === 'support' && (
          <>
            <ChatHeader
              name={supportLabel}
              online={!!settings?.ownerOnline}
              onBack={() => setView(null)}
              activity={ownerTyping ? 'typing' : null}
              subtitle={
                settings?.ownerOnline
                    ? 'online'
                    : settings?.ownerLastSeenAt
                      ? formatLastSeen(settings.ownerLastSeenAt)
                      : "away · we'll reply soon"
              }
              actions={<Headset size={20} className="mx-2" />}
            />
            <MessageList
              messages={support}
              me="visitor"
              otherReadAt={supportSeenAt}
              typing={ownerTyping}
              intro={
                settings?.welcomeMessage ? (
                  <div className="flex justify-start mt-2.5">
                    <div className="relative max-w-[85%] sm:max-w-[68%] rounded-[20px] rounded-bl-[6px] bg-bubble-in px-3.5 py-2 text-[15px] leading-[1.45]">
                      {settings.welcomeMessage}
                    </div>
                  </div>
                ) : null
              }
            />
            <Composer resetKey="support" onSend={sendSupport} onUpload={upload} onTyping={(t) => socket.emit('typing', { isTyping: t })} disabled={!connected} placeholder="Type a message" />
          </>
        )}

        {view?.kind === 'post' && (
          <ArticleView
            post={view.post}
            me={me}
            onBack={() => setView(null)}
            onOpenProfile={openProfile}
            onMessage={(id) => openDm(id)}
            onOpenTopic={(slug) => {
              setTab('updates');
              setPosts([]);
              setFeed({ mode: 'topic', topic: slug });
              setView(null);
            }}
          />
        )}

        {view?.kind === 'appearance' && <AppearanceView onBack={() => setView(null)} />}

        {view?.kind === 'security' && <SecurityView socket={socket} token={token} onBack={() => setView(null)} />}

        {view?.kind === 'contacts' && (
          <ContactsView
            socket={socket}
            me={me}
            onBack={() => setView(null)}
            onMessage={(id) => openDm(id)}
            onFindPeople={() => {
              setTab('people');
              setView(null);
            }}
          />
        )}

        {view?.kind === 'profile' && (
          <ProfileView
            key={view.userId}
            socket={socket}
            token={token}
            userId={view.userId}
            me={me}
            onBack={() => setView(null)}
            onMessage={(u) => openDm(u.id)}
            onToggleFollow={toggleFollow}
            onMeUpdated={setMe}
            onDeletePost={deletePost}
            onOpenProfile={openProfile}
            feedVersion={feedVersion}
          />
        )}
      </section>
    </AppFrame>
  );
}
