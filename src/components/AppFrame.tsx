import { ReactNode } from 'react';

/**
 * Full-screen on phones; on big screens a centred app window on top of a
 * coloured band, like a desktop messenger.
 */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-[100dvh] bg-zinc-200 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 overflow-hidden">
      <div className="hidden xl:block absolute inset-x-0 top-0 h-32 bg-accent" />
      <div className="relative h-full xl:h-[calc(100%-38px)] xl:top-[19px] w-full max-w-[1600px] mx-auto flex bg-white dark:bg-zinc-900 xl:shadow-2xl overflow-hidden">
        {children}
      </div>
    </div>
  );
}
