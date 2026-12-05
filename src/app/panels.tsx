import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { ArrowLeft, Image as ImageIcon, MessageCircle, Pencil, Search, X } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Ack, Me, Post, PublicProfile } from '../types';
import { request } from '../lib/socket';
import { uploadFile } from '../lib/upload';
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
  loading,
  onPosted,
  onDelete,
  onOpenProfile,
  onFindPeople,
}: {
  socket: Socket;
  token: string;
  me: Me;
  posts: Post[];
  loading: boolean;
  onPosted: (p: Post) => void;
  onDelete: (p: Post) => void;
  onOpenProfile: (userId: string) => void;
  onFindPeople: () => void;
}) {
  const [text, setText] = useState('');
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
    if (!/^(image|video)\//.test(f.type)) return setError('Add a photo or a video.');
    setError(null);
    setFile(f);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setError(null);
    try {
      const fileId = file ? await uploadFile(token, file, file.name) : undefined;
      const res = await request<Ack & { post: Post }>(socket, 'post:create', { text: text.trim(), fileId });
      if (!res.ok) throw new Error(res.error || 'Could not post.');
      onPosted(res.post);
      setText('');
      setFile(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950/40">
      <form onSubmit={submit} className="bg-white dark:bg-zinc-900 px-4 py-3 border-b border-zinc-100 dark:border-zinc-800">
        <div className="flex gap-3">
          <Avatar name={me.name} size="md" />
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share a status update…"
            rows={2}
            maxLength={1000}
            className="flex-1 resize-none bg-transparent outline-none text-[15px] py-2 placeholder:text-zinc-400"
          />
        </div>
        {preview && (
          <div className="relative mt-2 ml-[52px]">
            {file?.type.startsWith('video/') ? (
              <video src={preview} className="rounded-xl max-h-60" muted />
            ) : (
              <img src={preview} alt="" className="rounded-xl max-h-60 object-cover" />
            )}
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
        {error && <p className="text-xs text-rose-500 mt-2 ml-[52px]">{error}</p>}
        <div className="flex items-center justify-between mt-2 ml-[52px]">
          <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden" onChange={pick} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-accent cursor-pointer"
          >
            <ImageIcon size={18} /> Photo or video
          </button>
          <button
            type="submit"
            disabled={busy || (!text.trim() && !file)}
            className="rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium px-5 py-1.5 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Posting…' : 'Post'}
          </button>
        </div>
      </form>

      {posts.map((p) => (
        <PostCard key={p.id} post={p} mine={p.userId === me.id} onOpenAuthor={() => onOpenProfile(p.userId)} onDelete={() => onDelete(p)} />
      ))}
      {!loading && posts.length === 0 && (
        <SectionNote>
          Status updates from you and the people you follow show up here.
          <button onClick={onFindPeople} className="block mx-auto mt-3 text-accent font-medium hover:underline cursor-pointer">
            Find people to follow
          </button>
        </SectionNote>
      )}
    </div>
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

  const shown = isMe && user ? { ...user, name: me.name, about: me.about } : user;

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
                <Avatar name={shown.name} size="xl" className="scale-125 mb-4" />
                {editing && isMe ? (
                  <EditProfile socket={socket} me={me} onDone={(m) => (m && onMeUpdated(m), setEditing(false))} />
                ) : (
                  <>
                    <h1 className="text-2xl font-semibold tracking-tight">{shown.name}</h1>
                    {isMe && <p className="text-sm text-zinc-500 mt-0.5">{me.phone || me.email}</p>}
                    {!isMe && <p className="text-xs text-zinc-500 mt-0.5">{shown.online ? 'online' : formatLastSeen(shown.lastSeenAt)}</p>}
                    {shown.about && <p className="mt-2 text-zinc-600 dark:text-zinc-300 max-w-sm">{shown.about}</p>}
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

function EditProfile({ socket, me, onDone }: { socket: Socket; me: Me; onDone: (m: Me | null) => void }) {
  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Please enter your name.');
    setBusy(true);
    const res = await request<Ack & { me: Me }>(socket, 'me:update', { name: name.trim(), about: about.trim() }).catch((err) => ({
      ok: false,
      error: err.message,
      me: me,
    }));
    setBusy(false);
    if (!res.ok) return setError(res.error || 'Could not save.');
    onDone(res.me);
  };
  return (
    <form onSubmit={save} className="w-full max-w-sm space-y-2 text-left">
      <label className="block text-sm text-zinc-500">
        Name
        <input className={`${inputClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
      </label>
      <label className="block text-sm text-zinc-500">
        About
        <input className={`${inputClass} mt-1`} value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} placeholder="Hey there! I'm on Chat." />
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
