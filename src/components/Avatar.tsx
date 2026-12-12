import { hashCode } from '../lib/utils';
import { fileUrl } from '../lib/upload';

const PALETTE = [
  'bg-indigo-500', 'bg-sky-500', 'bg-emerald-500', 'bg-amber-500',
  'bg-rose-500', 'bg-violet-500', 'bg-teal-500', 'bg-orange-500',
];

interface AvatarProps {
  name: string;
  /** Profile photo: a file id, or a full/blob URL. */
  photo?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  className?: string;
}

const DOT = { sm: 'w-2.5 h-2.5', md: 'w-3 h-3', lg: 'w-3.5 h-3.5', xl: 'w-4 h-4' };

const SIZES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-16 h-16 text-xl',
};

export function Avatar({ name, photo, size = 'md', online, className = '' }: AvatarProps) {
  const clean = (name || '?').trim();
  const parts = clean.split(/\s+/);
  const initials = (parts.length > 1 ? parts[0][0] + parts[1][0] : clean.slice(0, 2)).toUpperCase();
  const color = PALETTE[hashCode(clean) % PALETTE.length];
  return (
    <div className={`relative shrink-0 ${className}`}>
      {photo ? (
        <img
          src={/^(blob:|data:|https?:|\/)/.test(photo) ? fileUrl(photo) : fileUrl(`/files/${photo}`)}
          alt=""
          className={`${SIZES[size]} rounded-full object-cover bg-zinc-200 dark:bg-zinc-700`}
          draggable={false}
        />
      ) : (
        <div className={`${SIZES[size]} ${color} rounded-full flex items-center justify-center font-semibold text-white select-none`}>
          {initials}
        </div>
      )}
      {online !== undefined && (
        <span
          className={`absolute bottom-0 right-0 ${DOT[size]} rounded-full ring-[2.5px] ring-surface transition-colors duration-500 ${
            online ? 'bg-emerald-500 presence-ping' : 'bg-zinc-300 dark:bg-zinc-600'
          }`}
          title={online ? 'Online' : 'Offline'}
          aria-label={online ? 'Online' : 'Offline'}
        />
      )}
    </div>
  );
}
