import { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Avatar } from './Avatar';
import { Ticks } from './Ticks';

/** The coloured bar at the top of the chat list and of a conversation. */
export function ChatHeader({
  name,
  photo,
  subtitle,
  online,
  onBack,
  actions,
  highlight,
}: {
  name: string;
  photo?: string;
  subtitle?: ReactNode;
  online?: boolean;
  onBack?: () => void;
  actions?: ReactNode;
  highlight?: boolean;
}) {
  return (
    <header className="h-16 shrink-0 flex items-center gap-3 px-3 sm:px-4 bg-panel border-b border-black/5 dark:border-white/5">
      {onBack && (
        <button onClick={onBack} className="md:hidden p-2 -ml-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" aria-label="Back to chats">
          <ArrowLeft size={20} />
        </button>
      )}
      <Avatar name={name} photo={photo} size="md" online={online} />
      <div className="flex-1 min-w-0">
        <h2 className="font-medium leading-tight truncate">{name}</h2>
        {subtitle && <p className={`text-xs truncate ${highlight ? 'text-accent font-medium' : 'text-zinc-500 dark:text-zinc-400'}`}>{subtitle}</p>}
      </div>
      <div className="flex items-center gap-0.5 text-zinc-500 dark:text-zinc-400">{actions}</div>
    </header>
  );
}

export function IconButton({ onClick, title, children, danger }: { onClick: () => void; title: string; children: ReactNode; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`p-2 rounded-full transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/10 ${danger ? 'hover:text-rose-500' : 'hover:text-zinc-900 dark:hover:text-white'}`}
    >
      {children}
    </button>
  );
}

/** One row in the chat list. */
export function ChatListItem({
  name,
  photo,
  online,
  preview,
  time,
  unread = 0,
  mine,
  read,
  typing,
  active,
  onClick,
}: {
  name: string;
  photo?: string;
  online?: boolean;
  preview?: string;
  time?: string;
  unread?: number;
  mine?: boolean;
  read?: boolean;
  typing?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 pl-3 pr-4 text-left transition-colors cursor-pointer ${
        active ? 'bg-zinc-100 dark:bg-zinc-800' : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
      }`}
    >
      <Avatar name={name} photo={photo} size="lg" online={online} />
      <div className="flex-1 min-w-0 py-3 border-b border-zinc-100 dark:border-zinc-800">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[16px] text-zinc-900 dark:text-zinc-100">{name}</span>
          <span className={`ml-auto text-xs shrink-0 ${unread ? 'text-accent font-medium' : 'text-zinc-500'}`}>{time}</span>
        </div>
        <div className="flex items-center gap-1 mt-0.5 min-h-5">
          {typing ? (
            <span className="text-sm text-accent font-medium">typing…</span>
          ) : (
            <>
              {mine && <Ticks read={!!read} className="text-zinc-500" />}
              <span className="text-sm text-zinc-500 dark:text-zinc-400 truncate">{preview}</span>
            </>
          )}
          {unread > 0 && (
            <span className="ml-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-accent text-white text-[11px] font-semibold flex items-center justify-center">
              {unread}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

/** Shown in the right pane on wide screens when no chat is open. */
export function EmptyPane({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center px-10 bg-panel-soft border-b-[6px] border-accent">
      <div className="w-20 h-20 rounded-full bg-accent/10 text-accent flex items-center justify-center mb-6">
        <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z" />
          <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" strokeWidth="2.4" />
        </svg>
      </div>
      <h2 className="text-2xl font-light text-zinc-700 dark:text-zinc-200 mb-2">{title}</h2>
      <div className="text-sm text-zinc-500 max-w-sm leading-relaxed">{children}</div>
    </div>
  );
}
