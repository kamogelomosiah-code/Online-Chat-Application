import { Check, CheckCheck } from 'lucide-react';

/** One grey tick = sent, two coloured ticks = read. */
export function Ticks({ read, className = '' }: { read: boolean; className?: string }) {
  return read ? (
    <CheckCheck size={15} className={`text-sky-500 shrink-0 ${className}`} aria-label="Read" />
  ) : (
    <Check size={15} className={`opacity-70 shrink-0 ${className}`} aria-label="Sent" />
  );
}
