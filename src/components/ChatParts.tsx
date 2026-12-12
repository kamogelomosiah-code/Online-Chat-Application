import { ReactNode } from 'react';
import { ArrowLeft, Mic } from 'lucide-react';
import { Avatar } from './Avatar';
import { Ticks } from './Ticks';

/** What someone is doing right now, shown under their name. */
export type Activity = 'typing' | 'recording' | null;

/** "typing…" / "recording audio…" with a little animation. */
export function ActivityLabel({ activity }: { activity: Exclude<Activity, null> }) {
  return activity === 'recording' ? (
    <span className="inline-flex items-center gap-1 text-accent font-medium">
      <Mic size={13} className="animate-pulse" /> recording audio…
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-accent font-medium">
      <span className="typing-dots" aria-hidden>
        <span />
        <span />
        <span />
      </span>
      typing…
    </span>
  );
}

/** The top bar of a conversation. */
export function ChatHeader({
  name,
  photo,
  subtitle,
  online,
  onBack,
  onTitleClick,
  actions,
  activity,
}: {
  name: string;
  photo?: string;
  subtitle?: ReactNode;
  online?: boolean;
  onBack?: () => void;
  onTitleClick?: () => void;
  actions?: ReactNode;
  activity?: Activity;
}) {
  const Title = onTitleClick ? 'button' : 'div';
  return (
    <header className="h-16 shrink-0 flex items-center gap-2 px-2 sm:px-4 bg-surface-1 z-10">
      {onBack && (
        <button onClick={onBack} className="md:hidden state-layer p-2.5 rounded-full cursor-pointer" aria-label="Back to chats">
          <ArrowLeft size={22} />
        </button>
      )}
      <Title
        onClick={onTitleClick}
        className={`flex-1 min-w-0 flex items-center gap-3 text-left rounded-full py-1 pr-3 ${onTitleClick ? 'state-layer cursor-pointer pl-1 -ml-1' : ''}`}
      >
        <Avatar name={name} photo={photo} size="md" online={online} />
        <span className="flex-1 min-w-0">
          <span className="block font-medium text-[16px] leading-tight truncate">{name}</span>
          <span className="block text-[13px] leading-tight mt-0.5 truncate h-4">
            {activity ? (
              <ActivityLabel activity={activity} />
            ) : (
              <span className={online ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-soft'}>{subtitle}</span>
            )}
          </span>
        </span>
      </Title>
      <div className="flex items-center gap-0.5 text-soft">{actions}</div>
    </header>
  );
}

export function IconButton({ onClick, title, children, danger }: { onClick: () => void; title: string; children: ReactNode; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`state-layer p-2.5 rounded-full transition-colors cursor-pointer ${danger ? 'hover:text-rose-500' : 'hover:text-zinc-900 dark:hover:text-white'}`}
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
  activity,
  active,
  onClick,
  icon,
}: {
  name: string;
  photo?: string;
  online?: boolean;
  preview?: string;
  time?: string;
  unread?: number;
  mine?: boolean;
  read?: boolean;
  activity?: Activity;
  active?: boolean;
  onClick: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`state-layer w-[calc(100%-16px)] mx-2 my-0.5 flex items-center gap-3 px-3 py-2.5 rounded-[20px] text-left transition-colors duration-200 cursor-pointer ${
        active ? 'bg-accent-container text-on-accent-container' : ''
      }`}
    >
      {icon || <Avatar name={name} photo={photo} size="lg" online={online} />}
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span className={`truncate text-[16px] ${unread ? 'font-semibold' : 'font-medium'}`}>{name}</span>
          <span className={`ml-auto text-xs shrink-0 ${unread ? 'text-accent font-semibold' : 'text-soft'}`}>{time}</span>
        </div>
        <div className="flex items-center gap-1 mt-0.5 min-h-5 text-sm">
          {activity ? (
            <ActivityLabel activity={activity} />
          ) : (
            <>
              {mine && <Ticks read={!!read} className="text-soft" />}
              <span className={`truncate ${unread ? 'text-zinc-800 dark:text-zinc-200 font-medium' : 'text-soft'}`}>{preview}</span>
            </>
          )}
          {unread > 0 && (
            <span className="ml-auto shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-accent text-white text-[11px] font-semibold flex items-center justify-center">
              {unread > 99 ? '99+' : unread}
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
    <div className="flex-1 flex flex-col items-center justify-center text-center px-10 bg-surface">
      <div className="w-24 h-24 rounded-[32px] bg-accent-container text-on-accent-container flex items-center justify-center mb-6 rotate-[-6deg]">
        <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z" />
          <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" strokeWidth="2.4" />
        </svg>
      </div>
      <h2 className="text-[28px] font-normal tracking-tight text-zinc-800 dark:text-zinc-100 mb-2">{title}</h2>
      <div className="text-[15px] text-soft max-w-sm leading-relaxed">{children}</div>
    </div>
  );
}
