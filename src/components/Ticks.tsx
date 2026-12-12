import { Check, CheckCheck } from 'lucide-react';

/** One tick = sent, two coloured ticks = read. `onAccent` for ticks inside my coloured bubbles. */
export function Ticks({ read, className = '', onAccent }: { read: boolean; className?: string; onAccent?: boolean }) {
  return read ? (
    <CheckCheck size={15} className={`${onAccent ? 'text-cyan-200' : 'text-sky-500'} shrink-0 ${className}`} aria-label="Read" />
  ) : (
    <Check size={15} className={`opacity-75 shrink-0 ${className}`} aria-label="Sent" />
  );
}
