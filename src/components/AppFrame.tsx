import { ReactNode } from 'react';

/**
 * Full-screen on phones; on big screens a rounded app window floating on a
 * soft tinted background.
 */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-[100dvh] bg-surface-2 text-zinc-900 dark:text-zinc-100 overflow-hidden">
      <div className="relative h-full xl:h-[calc(100%-32px)] xl:top-4 w-full max-w-[1500px] mx-auto flex bg-surface xl:rounded-[28px] xl:shadow-[0_8px_40px_-12px_rgba(0,0,0,0.18)] xl:ring-1 xl:ring-black/5 dark:xl:ring-white/5 overflow-hidden">
        {children}
      </div>
    </div>
  );
}
