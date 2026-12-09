import { useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import { ArrowLeft, MessageCircle } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Ack, Me, Post, PublicProfile } from '../types';
import { request } from '../lib/socket';
import { fileUrl } from '../lib/upload';
import { formatDay, formatTime } from '../lib/utils';
import { SectionNote } from './parts';

function Bar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="h-16 shrink-0 flex items-center gap-3 px-3 sm:px-4 bg-panel border-b border-black/5 dark:border-white/5">
      <button onClick={onBack} className="p-2 -ml-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2 className="font-medium truncate">{title}</h2>
    </header>
  );
}

/** One post, shown in full like an article. */
export function ArticleView({
  post,
  me,
  onBack,
  onOpenProfile,
  onMessage,
  onOpenTopic,
}: {
  post: Post;
  me: Me;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onMessage: (userId: string) => void;
  onOpenTopic: (slug: string) => void;
}) {
  const a = post.attachment;
  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-zinc-900">
      <Bar title={post.topicName ? `# ${post.topicName}` : 'Post'} onBack={onBack} />
      <div className="flex-1 overflow-y-auto">
        <article className="max-w-2xl mx-auto px-5 sm:px-8 py-6">
          {post.topicName && (
            <button onClick={() => onOpenTopic(post.topic!)} className="text-xs font-semibold uppercase tracking-wide text-accent mb-2 cursor-pointer hover:underline">
              {post.topicName}
            </button>
          )}
          {post.title && <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight leading-tight mb-4">{post.title}</h1>}
          <div className="flex items-center gap-3 mb-5">
            <button onClick={() => onOpenProfile(post.userId)} className="cursor-pointer" aria-label={`Open ${post.authorName}'s profile`}>
              <Avatar name={post.authorName} photo={post.authorPhoto} size="md" />
            </button>
            <div className="flex-1 min-w-0">
              <button onClick={() => onOpenProfile(post.userId)} className="font-medium hover:underline cursor-pointer">
                {post.authorName}
              </button>
              <div className="text-xs text-zinc-500">
                {formatDay(post.createdAt)} at {formatTime(post.createdAt)}
              </div>
            </div>
            {post.userId !== me.id && (
              <button
                onClick={() => onMessage(post.userId)}
                className="flex items-center gap-1.5 rounded-full border border-zinc-300 dark:border-zinc-600 px-3.5 py-1.5 text-sm font-medium hover:border-accent hover:text-accent cursor-pointer"
              >
                <MessageCircle size={15} /> Message
              </button>
            )}
          </div>
          {a?.kind === 'image' && <img src={fileUrl(a.url)} alt={a.name} className="rounded-2xl w-full mb-5" />}
          {a?.kind === 'video' && <video src={fileUrl(a.url)} controls playsInline className="rounded-2xl w-full mb-5 bg-black" />}
          <div className="whitespace-pre-wrap break-words text-[16px] leading-[1.75] text-zinc-800 dark:text-zinc-200">{post.text}</div>
        </article>
      </div>
    </div>
  );
}

/** "New chat": your followers and the people you follow, one tap to message. */
export function ContactsView({
  socket,
  me,
  onBack,
  onMessage,
  onFindPeople,
}: {
  socket: Socket;
  me: Me;
  onBack: () => void;
  onMessage: (userId: string) => void;
  onFindPeople: () => void;
}) {
  const [followers, setFollowers] = useState<PublicProfile[] | null>(null);
  const [following, setFollowing] = useState<PublicProfile[]>([]);

  useEffect(() => {
    Promise.all([
      request<Ack & { users: PublicProfile[] }>(socket, 'user:connections', { userId: me.id, which: 'followers' }),
      request<Ack & { users: PublicProfile[] }>(socket, 'user:connections', { userId: me.id, which: 'following' }),
    ])
      .then(([a, b]) => {
        setFollowers(a.ok ? a.users : []);
        // People you follow who don't already follow you back.
        const seen = new Set((a.ok ? a.users : []).map((u) => u.id));
        setFollowing(b.ok ? b.users.filter((u) => !seen.has(u.id)) : []);
      })
      .catch(() => setFollowers([]));
  }, [socket, me.id, me.followers, me.following]);

  const row = (u: PublicProfile) => (
    <button
      key={u.id}
      onClick={() => onMessage(u.id)}
      className="w-full flex items-center gap-3 pl-4 pr-4 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer"
    >
      <Avatar name={u.name} photo={u.photo} size="lg" online={u.online} />
      <div className="flex-1 min-w-0 py-3 border-b border-zinc-100 dark:border-zinc-800">
        <div className="truncate text-[16px]">{u.name}</div>
        <div className="text-sm text-zinc-500 truncate">{u.about || (u.online ? 'online' : 'Tap to chat')}</div>
      </div>
      <MessageCircle size={20} className="text-accent shrink-0" />
    </button>
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-zinc-900">
      <Bar title="New chat" onBack={onBack} />
      <div className="flex-1 overflow-y-auto">
        {followers === null ? (
          <SectionNote>Loading…</SectionNote>
        ) : (
          <>
            <div className="px-4 pt-4 pb-1 text-xs font-medium text-zinc-500 uppercase tracking-wide">Your followers ({followers.length})</div>
            {followers.map(row)}
            {followers.length === 0 && <p className="px-4 py-3 text-sm text-zinc-500">No followers yet. Share a post so people can find you.</p>}
            {following.length > 0 && (
              <>
                <div className="px-4 pt-5 pb-1 text-xs font-medium text-zinc-500 uppercase tracking-wide">People you follow</div>
                {following.map(row)}
              </>
            )}
            <button onClick={onFindPeople} className="block mx-auto my-6 text-accent font-medium hover:underline cursor-pointer">
              Find someone else
            </button>
          </>
        )}
      </div>
    </div>
  );
}
