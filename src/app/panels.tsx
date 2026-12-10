import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { ArrowLeft, Camera, Image as ImageIcon, MapPin, MessageCircle, Pencil, Plus, Search, X } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Ack, FeedMode, Me, Post, PublicProfile, Topic } from '../types';
import { request } from '../lib/socket';
import { shrinkImage, uploadFile } from '../lib/upload';
import { formatLastSeen } from '../lib/utils';
import { FollowButton, PersonRow, PostCard, SectionNote, inputClass } from './parts';

// ---------------------------------------------------------------------------
// Updates: post a status, see posts from people you follow
// ---------------------------------------------------------------------------

export function FeedPanel({
  socket,
  token,
  me,
  posts,
  topics,
  feed,
  loading,
  onFeedChange,
  onTopicsChange,
  onPosted,
  onDelete,
  onOpenProfile,
  onOpenPost,
}: {
  socket: Socket;
  token: string;
  me: Me;
  posts: Post[];
  topics: Topic[];
  feed: FeedMode;
  loading: boolean;
  onFeedChange: (f: FeedMode) => void;
  onTopicsChange: (t: Topic[]) => void;
  onPosted: (p: Post) => void;
  onDelete: (p: Post) => void;
  onOpenProfile: (userId: string) => void;
  onOpenPost: (p: Post) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [addingTopic, setAddingTopic] = useState(false);
  const current = feed.mode === 'topic' ? topics.find((t) => t.slug === feed.topic) : undefined;

  const followTopic = async (t: Topic) => {
    const res = await request<Ack & { topics: Topic[] }>(socket, 'topic:follow', { slug: t.slug, follow: !t.isFollowing }).catch(() => null);
    if (res?.ok) onTopicsChange(res.topics);
  };

  const chip = (active: boolean) =>
    `shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition cursor-pointer whitespace-nowrap ${
      active ? 'bg-accent text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
    }`;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-50 dark:bg-zinc-950/40">
      {/* Feeds: Following, All, and every topic */}
      <div className="bg-white dark:bg-zinc-900 border-b border-zinc-100 dark:border-zinc-800">
        <div className="flex gap-2 overflow-x-auto px-3 py-2.5 [scrollbar-width:none]" role="tablist" aria-label="Feeds">
          <button className={chip(feed.mode === 'following')} onClick={() => onFeedChange({ mode: 'following' })}>
            Following
          </button>
          <button className={chip(feed.mode === 'all')} onClick={() => onFeedChange({ mode: 'all' })}>
            All
          </button>
          {topics.map((t) => (
            <button key={t.slug} className={chip(feed.mode === 'topic' && feed.topic === t.slug)} onClick={() => onFeedChange({ mode: 'topic', topic: t.slug })}>
              # {t.name}
            </button>
          ))}
          <button className={`${chip(false)} flex items-center gap-1`} onClick={() => setAddingTopic(true)} aria-label="Create a topic">
            <Plus size={14} /> Topic
          </button>
        </div>
        {addingTopic && (
          <NewTopic
            socket={socket}
            onCancel={() => setAddingTopic(false)}
            onCreated={(slug, list) => {
              onTopicsChange(list);
              setAddingTopic(false);
              onFeedChange({ mode: 'topic', topic: slug });
            }}
          />
        )}
        {current && (
          <div className="flex items-center gap-3 px-4 pb-3">
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-lg truncate"># {current.name}</div>
              <div className="text-xs text-zinc-500">
                {current.posts} post{current.posts === 1 ? '' : 's'} · {current.followers} follower{current.followers === 1 ? '' : 's'}
              </div>
            </div>
            <button
              onClick={() => followTopic(current)}
              className={`rounded-full text-sm font-medium px-4 py-1.5 cursor-pointer ${
                current.isFollowing ? 'border border-zinc-300 dark:border-zinc-600' : 'bg-accent text-white hover:bg-accent-hover'
              }`}
            >
              {current.isFollowing ? 'Following' : 'Follow topic'}
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {writing ? (
          <PostComposer
            socket={socket}
            token={token}
            me={me}
            topics={topics}
            defaultTopic={feed.mode === 'topic' ? feed.topic : ''}
            onCancel={() => setWriting(false)}
            onPosted={(p) => {
              onPosted(p);
              setWriting(false);
            }}
          />
        ) : (
          <button
            onClick={() => setWriting(true)}
            className="w-full flex items-center gap-3 bg-white dark:bg-zinc-900 px-4 py-3 border-b border-zinc-100 dark:border-zinc-800 text-left cursor-pointer"
          >
            <Avatar name={me.name} photo={me.photo} size="md" />
            <span className="flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800 px-4 py-2.5 text-zinc-400 text-[15px]">
              Share what's happening{current ? ` in ${current.name}` : ''}…
            </span>
            <ImageIcon size={20} className="text-accent" />
          </button>
        )}

        {posts.map((p) => (
          <PostCard
            key={p.id}
            post={p}
            mine={p.userId === me.id}
            onOpenAuthor={() => onOpenProfile(p.userId)}
            onDelete={() => onDelete(p)}
            onOpen={() => onOpenPost(p)}
            onOpenTopic={p.topic ? () => onFeedChange({ mode: 'topic', topic: p.topic! }) : undefined}
          />
        ))}
        {!loading && posts.length === 0 && (
          <SectionNote>
            {feed.mode === 'following'
              ? 'Posts from people and topics you follow show up here. Try the All feed, or follow a topic.'
              : feed.mode === 'topic'
                ? 'No posts in this topic yet. Be the first to share something!'
                : 'No posts yet. Be the first to share something!'}
            {feed.mode === 'following' && (
              <button onClick={() => onFeedChange({ mode: 'all' })} className="block mx-auto mt-3 text-accent font-medium hover:underline cursor-pointer">
                See all posts
              </button>
            )}
          </SectionNote>
        )}
      </div>
    </div>
  );
}

function NewTopic({ socket, onCancel, onCreated }: { socket: Socket; onCancel: () => void; onCreated: (slug: string, topics: Topic[]) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await request<Ack & { topic: Topic; topics: Topic[] }>(socket, 'topic:create', { name }).catch((err) => ({ ok: false, error: err.message }) as any);
    if (!res.ok) return setError(res.error || 'Could not create the topic.');
    onCreated(res.topic.slug, res.topics);
  };
  return (
    <form onSubmit={submit} className="px-3 pb-3">
      <div className="flex gap-2">
        <input
          className={`${inputClass} py-2`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New topic, e.g. Joburg events"
          maxLength={30}
          autoFocus
          aria-label="Topic name"
        />
        <button type="submit" disabled={name.trim().length < 2} className="rounded-2xl bg-accent text-white px-4 text-sm font-medium disabled:opacity-50 cursor-pointer">
          Create
        </button>
        <button type="button" onClick={onCancel} className="p-2 text-zinc-400 hover:text-zinc-700 cursor-pointer" aria-label="Cancel">
          <X size={18} />
        </button>
      </div>
      {error && <p className="text-xs text-rose-500 mt-1.5">{error}</p>}
    </form>
  );
}

function PostComposer({
  socket,
  token,
  me,
  topics,
  defaultTopic,
  onCancel,
  onPosted,
}: {
  socket: Socket;
  token: string;
  me: Me;
  topics: Topic[];
  defaultTopic: string;
  onCancel: () => void;
  onPosted: (p: Post) => void;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [topic, setTopic] = useState(defaultTopic);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) return setError('Add a photo (JPG, PNG, GIF or WebP).');
    setError(null);
    setFile(f);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || (!text.trim() && !title.trim() && !file)) return;
    setBusy(true);
    setError(null);
    try {
      const fileId = file ? await uploadFile(token, file, file.name) : undefined;
      const res = await request<Ack & { post: Post }>(socket, 'post:create', { title: title.trim(), text: text.trim(), topic, fileId });
      if (!res.ok) throw new Error(res.error || 'Could not post.');
      onPosted(res.post);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="bg-white dark:bg-zinc-900 px-4 py-3 border-b border-zinc-100 dark:border-zinc-800 space-y-2.5">
      <div className="flex items-center gap-3">
        <Avatar name={me.name} photo={me.photo} size="md" />
        <span className="font-medium flex-1">New post</span>
        <button type="button" onClick={onCancel} className="p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer" aria-label="Cancel">
          <X size={18} />
        </button>
      </div>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Headline (optional)"
        maxLength={120}
        className="w-full bg-transparent outline-none text-lg font-semibold placeholder:text-zinc-400"
        aria-label="Headline"
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What's happening? Share news, an event, or a story…"
        rows={4}
        maxLength={5000}
        autoFocus
        className="w-full resize-y bg-transparent outline-none text-[15px] leading-relaxed placeholder:text-zinc-400"
        aria-label="Post text"
      />
      {preview && (
        <div className="relative">
          <img src={preview} alt="" className="rounded-xl max-h-64 object-cover" />
          <button
            type="button"
            onClick={() => setFile(null)}
            className="absolute top-2 left-2 p-1 rounded-full bg-black/60 text-white cursor-pointer"
            aria-label="Remove photo"
          >
            <X size={16} />
          </button>
        </div>
      )}
      {error && <p className="text-xs text-rose-500">{error}</p>}
      <div className="flex items-center gap-2 flex-wrap">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pick} />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-1.5 text-sm text-zinc-600 dark:text-zinc-300 hover:text-accent cursor-pointer rounded-full border border-zinc-200 dark:border-zinc-700 px-3 py-1.5"
        >
          <ImageIcon size={16} /> Photo
        </button>
        <select
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className="text-sm rounded-full border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-1.5 outline-none cursor-pointer"
          aria-label="Topic"
        >
          <option value="">No topic</option>
          {topics.map((t) => (
            <option key={t.slug} value={t.slug}>
              # {t.name}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={busy || (!text.trim() && !title.trim() && !file)}
          className="ml-auto rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium px-5 py-1.5 disabled:opacity-50 cursor-pointer"
        >
          {busy ? 'Posting…' : 'Post'}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// People: search everyone on the platform
// ---------------------------------------------------------------------------

export function PeoplePanel({
  socket,
  onOpenProfile,
  onToggleFollow,
  updated,
}: {
  socket: Socket;
  onOpenProfile: (userId: string) => void;
  onToggleFollow: (u: PublicProfile) => Promise<PublicProfile | null>;
  /** Latest version of profiles changed elsewhere (follow, presence). */
  updated: Record<string, Partial<PublicProfile>>;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await request<Ack & { users: PublicProfile[] }>(socket, 'users:search', { q });
        if (cancelled) return;
        if (!res.ok) setError(res.error || 'Search failed.');
        else {
          setError(null);
          setResults(res.users);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, socket]);

  const toggle = async (u: PublicProfile) => {
    const next = await onToggleFollow(u);
    if (next) setResults((list) => list.map((x) => (x.id === next.id ? next : x)));
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-3 py-2">
        <label className="flex items-center gap-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 px-3">
          <Search size={16} className="text-zinc-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, number or email"
            className="flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-zinc-400"
            aria-label="Search people"
          />
        </label>
      </div>
      <div className="flex-1 overflow-y-auto">
        {!q && results.length > 0 && <div className="px-4 py-2 text-xs font-medium text-zinc-500 uppercase tracking-wide">New on the platform</div>}
        {results.map((u) => (
          <PersonRow key={u.id} user={{ ...u, ...(updated[u.id] || {}) }} onOpen={() => onOpenProfile(u.id)} onToggleFollow={toggle} />
        ))}
        {error && <SectionNote>{error}</SectionNote>}
        {!loading && !error && results.length === 0 && (
          <SectionNote>{q ? `No one found for “${q}”. Try their full number or email.` : 'No one else has signed up yet. Share the link with friends!'}</SectionNote>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A person's profile (or mine, editable)
// ---------------------------------------------------------------------------

export function ProfileView({
  socket,
  token,
  userId,
  me,
  onBack,
  onMessage,
  onToggleFollow,
  onMeUpdated,
  onDeletePost,
  onOpenProfile,
  feedVersion,
}: {
  socket: Socket;
  token: string;
  onOpenProfile: (userId: string) => void;
  userId: string;
  me: Me;
  onBack: () => void;
  onMessage: (u: PublicProfile) => void;
  onToggleFollow: (u: PublicProfile) => Promise<PublicProfile | null>;
  onMeUpdated: (m: Me) => void;
  onDeletePost: (p: Post) => void;
  /** Changes when posts change, to reload the list. */
  feedVersion: number;
}) {
  const [user, setUser] = useState<PublicProfile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<{ which: 'followers' | 'following'; users: PublicProfile[] } | null>(null);
  const [editing, setEditing] = useState(false);
  const isMe = userId === me.id;

  useEffect(() => {
    let cancelled = false;
    request<Ack & { user: PublicProfile; posts: Post[] }>(socket, 'user:get', { userId })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) return setError(res.error || 'Could not load this profile.');
        setUser(res.user);
        setPosts(res.posts);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [socket, userId, feedVersion, me.followers, me.following]);

  useEffect(() => setList(null), [userId]);

  const openList = async (which: 'followers' | 'following') => {
    const res = await request<Ack & { users: PublicProfile[] }>(socket, 'user:connections', { userId, which });
    if (res.ok) setList({ which, users: res.users });
  };

  const toggle = async (u: PublicProfile) => {
    const next = await onToggleFollow(u);
    if (!next) return;
    if (next.id === user?.id) setUser(next);
    setList((l) => (l ? { ...l, users: l.users.map((x) => (x.id === next.id ? next : x)) } : l));
  };

  const shown = isMe && user ? { ...user, name: me.name, about: me.about, photo: me.photo, location: me.location } : user;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-zinc-900">
      <header className="h-16 shrink-0 flex items-center gap-3 px-3 sm:px-4 bg-panel border-b border-black/5 dark:border-white/5">
        <button onClick={list ? () => setList(null) : onBack} className="p-2 -ml-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <h2 className="font-medium">{list ? (list.which === 'followers' ? 'Followers' : 'Following') : isMe ? 'My profile' : 'Profile'}</h2>
      </header>
      <div className="flex-1 overflow-y-auto">
        {error && <SectionNote>{error}</SectionNote>}
        {list ? (
          <>
            {list.users.map((u) => (
              <PersonRow key={u.id} user={u} onOpen={() => onOpenProfile(u.id)} onToggleFollow={toggle} />
            ))}
            {list.users.length === 0 && <SectionNote>No one yet.</SectionNote>}
          </>
        ) : (
          shown && (
            <>
              <section className="flex flex-col items-center text-center px-6 pt-8 pb-5 border-b border-zinc-100 dark:border-zinc-800">
                <Avatar name={shown.name} photo={shown.photo} size="xl" className="scale-125 mb-4" />
                {editing && isMe ? (
                  <EditProfile socket={socket} token={token} me={me} onDone={(m) => (m && onMeUpdated(m), setEditing(false))} />
                ) : (
                  <>
                    <h1 className="text-2xl font-semibold tracking-tight">{shown.name}</h1>
                    {isMe && <p className="text-sm text-zinc-500 mt-0.5">{me.phone || me.email}</p>}
                    {!isMe && <p className="text-xs text-zinc-500 mt-0.5">{shown.online ? 'online' : formatLastSeen(shown.lastSeenAt)}</p>}
                    {shown.about && <p className="mt-2 text-zinc-600 dark:text-zinc-300 max-w-sm">{shown.about}</p>}
                    {shown.location && (
                      <p className="mt-1 text-sm text-zinc-500 flex items-center gap-1">
                        <MapPin size={14} /> {shown.location}
                      </p>
                    )}
                  </>
                )}
                <div className="flex gap-8 mt-5 text-sm">
                  <button onClick={() => openList('followers')} className="cursor-pointer hover:text-accent">
                    <span className="block text-lg font-semibold">{shown.followers}</span>
                    <span className="text-zinc-500">Followers</span>
                  </button>
                  <button onClick={() => openList('following')} className="cursor-pointer hover:text-accent">
                    <span className="block text-lg font-semibold">{shown.following}</span>
                    <span className="text-zinc-500">Following</span>
                  </button>
                  <div>
                    <span className="block text-lg font-semibold">{posts.length}</span>
                    <span className="text-zinc-500">Posts</span>
                  </div>
                </div>
                <div className="flex gap-2 mt-5">
                  {isMe ? (
                    !editing && (
                      <button
                        onClick={() => setEditing(true)}
                        className="flex items-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-600 px-5 py-2 text-sm font-medium hover:border-accent hover:text-accent cursor-pointer"
                      >
                        <Pencil size={15} /> Edit profile
                      </button>
                    )
                  ) : (
                    <>
                      <FollowButton user={shown} onToggle={toggle} />
                      <button
                        onClick={() => onMessage(shown)}
                        className="flex items-center gap-2 rounded-full border border-zinc-300 dark:border-zinc-600 px-5 py-2 text-sm font-medium hover:border-accent hover:text-accent cursor-pointer"
                      >
                        <MessageCircle size={15} /> Message
                      </button>
                    </>
                  )}
                </div>
              </section>
              {posts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  mine={p.userId === me.id}
                  onOpenAuthor={() => {}}
                  onDelete={() => {
                    onDeletePost(p);
                    setPosts((list) => list.filter((x) => x.id !== p.id));
                  }}
                />
              ))}
              {posts.length === 0 && <SectionNote>{isMe ? "You haven't posted a status yet." : 'No posts yet.'}</SectionNote>}
            </>
          )
        )}
      </div>
    </div>
  );
}

function EditProfile({ socket, token, me, onDone }: { socket: Socket; token: string; me: Me; onDone: (m: Me | null) => void }) {
  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about);
  const [location, setLocation] = useState(me.location || '');
  const [photo, setPhoto] = useState<{ id: string | null; preview?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError('Please choose a photo.');
    setBusy(true);
    setError(null);
    try {
      const small = await shrinkImage(file);
      const id = await uploadFile(token, small, 'profile.jpg');
      setPhoto({ id, preview: URL.createObjectURL(small) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Please enter your name.');
    setBusy(true);
    const res = await request<Ack & { me: Me }>(socket, 'me:update', {
      name: name.trim(),
      about: about.trim(),
      location: location.trim(),
      ...(photo ? { photoId: photo.id } : {}),
    }).catch((err) => ({ ok: false, error: err.message, me }));
    setBusy(false);
    if (!res.ok) return setError(res.error || 'Could not save.');
    onDone(res.me);
  };
  const shownPhoto = photo ? photo.preview : me.photo;
  return (
    <form onSubmit={save} className="w-full max-w-sm space-y-2 text-left">
      <div className="flex items-center justify-center gap-3 pb-2 text-sm">
        <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1.5 text-accent font-medium hover:underline cursor-pointer">
          <Camera size={15} /> {shownPhoto ? 'Change photo' : 'Add photo'}
        </button>
        {shownPhoto && (
          <button type="button" onClick={() => setPhoto({ id: null })} className="text-rose-500 hover:underline cursor-pointer">
            Remove
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
      </div>
      {photo?.preview && <p className="text-xs text-center text-zinc-500">New photo ready. Tap Save to use it.</p>}
      <label className="block text-sm text-zinc-500">
        Name
        <input className={`${inputClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
      </label>
      <label className="block text-sm text-zinc-500">
        About
        <input className={`${inputClass} mt-1`} value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} placeholder="Hey there! I'm on Chat." />
      </label>
      <label className="block text-sm text-zinc-500">
        Where are you?
        <input className={`${inputClass} mt-1`} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={60} placeholder="e.g. Soweto, Johannesburg" />
      </label>
      {error && <p className="text-xs text-rose-500">{error}</p>}
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={busy} className="flex-1 rounded-full bg-accent text-white py-2 text-sm font-medium cursor-pointer disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => onDone(null)} className="flex-1 rounded-full border border-zinc-300 dark:border-zinc-600 py-2 text-sm cursor-pointer">
          Cancel
        </button>
      </div>
    </form>
  );
}
