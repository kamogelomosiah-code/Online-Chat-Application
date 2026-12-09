import { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Post, PublicProfile } from '../types';
import { formatRelative } from '../lib/utils';
import { fileUrl } from '../lib/upload';

export const inputClass =
  'w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-2.5 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400 transition';

export function FollowButton({ user, onToggle, small }: { user: PublicProfile; onToggle: (u: PublicProfile) => void; small?: boolean }) {
  if (user.isMe) return null;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle(user);
      }}
      className={`shrink-0 rounded-full font-medium transition cursor-pointer active:scale-95 ${small ? 'text-xs px-3 py-1.5' : 'text-sm px-5 py-2'} ${
        user.isFollowing
          ? 'border border-zinc-300 dark:border-zinc-600 text-zinc-700 dark:text-zinc-200 hover:border-rose-400 hover:text-rose-500'
          : 'bg-accent text-white hover:bg-accent-hover'
      }`}
    >
      {user.isFollowing ? 'Following' : user.followsYou ? 'Follow back' : 'Follow'}
    </button>
  );
}

export function PersonRow({
  user,
  onOpen,
  onToggleFollow,
  extra,
}: {
  user: PublicProfile;
  onOpen: (u: PublicProfile) => void;
  onToggleFollow: (u: PublicProfile) => void;
  extra?: ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(user)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(user)}
      className="w-full flex items-center gap-3 pl-3 pr-4 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer"
    >
      <Avatar name={user.name} photo={user.photo} size="lg" online={user.online} />
      <div className="flex-1 min-w-0 py-3 border-b border-zinc-100 dark:border-zinc-800 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="truncate text-[16px]">{user.name}</div>
          <div className="text-sm text-zinc-500 truncate">
            {user.about || `${user.followers} follower${user.followers === 1 ? '' : 's'}`}
            {user.followsYou && !user.isFollowing && <span className="ml-1.5 text-accent">· Follows you</span>}
          </div>
        </div>
        {extra}
        <FollowButton user={user} onToggle={onToggleFollow} small />
      </div>
    </div>
  );
}

export function PostCard({
  post,
  mine,
  onOpenAuthor,
  onDelete,
  onOpen,
  onOpenTopic,
}: {
  post: Post;
  mine: boolean;
  onOpenAuthor: () => void;
  onDelete?: () => void;
  /** Open the full post (article view). */
  onOpen?: () => void;
  onOpenTopic?: () => void;
}) {
  const a = post.attachment;
  const long = post.text.length > 280 || post.text.split('\n').length > 5;
  return (
    <article className="max-w-2xl mx-auto w-full bg-white dark:bg-zinc-900 border-b border-zinc-100 dark:border-zinc-800 px-4 py-3">
      <header className="flex items-center gap-3 mb-2">
        <button onClick={onOpenAuthor} className="cursor-pointer" aria-label={`Open ${post.authorName}'s profile`}>
          <Avatar name={post.authorName} photo={post.authorPhoto} size="md" />
        </button>
        <div className="flex-1 min-w-0">
          <button onClick={onOpenAuthor} className="font-medium hover:underline cursor-pointer truncate block max-w-full text-left">
            {post.authorName}
          </button>
          <div className="text-xs text-zinc-500 flex items-center gap-1.5">
            {formatRelative(post.createdAt)}
            {post.topicName && (
              <>
                <span>·</span>
                <button onClick={onOpenTopic} className="text-accent font-medium hover:underline cursor-pointer">
                  # {post.topicName}
                </button>
              </>
            )}
          </div>
        </div>
        {mine && onDelete && (
          <button
            onClick={onDelete}
            className="p-2 rounded-full text-zinc-400 hover:text-rose-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            title="Delete post"
            aria-label="Delete post"
          >
            <Trash2 size={16} />
          </button>
        )}
      </header>
      <div role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} onClick={onOpen} className={onOpen ? 'cursor-pointer' : ''}>
        {post.title && <h3 className="text-[17px] font-semibold leading-snug mb-1">{post.title}</h3>}
        {a?.kind === 'image' && <img src={fileUrl(a.url)} alt={a.name} className="my-2 rounded-xl max-h-[420px] w-full object-cover" />}
        {a?.kind === 'video' && <video src={fileUrl(a.url)} controls playsInline className="my-2 rounded-xl max-h-[420px] w-full bg-black" onClick={(e) => e.stopPropagation()} />}
        {post.text && <p className={`whitespace-pre-wrap break-words text-[15px] leading-relaxed ${onOpen && long ? 'line-clamp-5' : ''}`}>{post.text}</p>}
        {onOpen && long && <span className="text-sm text-accent font-medium">Read more</span>}
      </div>
    </article>
  );
}

export function SectionNote({ children }: { children: ReactNode }) {
  return <div className="px-8 py-10 text-center text-sm text-zinc-500 leading-relaxed">{children}</div>;
}
