import { Fragment, ReactNode, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { FileText, Download } from 'lucide-react';
import { Message } from '../types';
import { formatDay, formatTime } from '../lib/utils';
import { fileUrl, formatBytes } from '../lib/upload';
import { Ticks } from './Ticks';

interface MessageListProps {
  messages: Message[];
  /** Which side is "me": my bubbles go on the right. */
  me: string;
  /** Shown above the first message, e.g. the owner's welcome note. */
  intro?: ReactNode;
  typing?: boolean;
  /** When the other person last read the chat: my messages up to then get blue ticks. */
  otherReadAt?: number;
}

export function MessageList({ messages, me, intro, typing, otherReadAt = 0 }: MessageListProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, typing]);

  return (
    <div className="chat-wallpaper flex-1 overflow-y-auto px-3 sm:px-[6%] py-3 rounded-t-[24px] md:rounded-none">
      {intro}
      {messages.map((msg, i) => {
        const prev = messages[i - 1];
        const mine = msg.from === me;
        const newDay = !prev || new Date(prev.timestamp).toDateString() !== new Date(msg.timestamp).toDateString();
        const next = messages[i + 1];
        const firstOfGroup = !prev || newDay || prev.from !== msg.from;
        const lastOfGroup = !next || next.from !== msg.from || new Date(next.timestamp).toDateString() !== new Date(msg.timestamp).toDateString();
        // Material-style grouping: corners on the sender's side tighten where bubbles meet,
        // and the last bubble of a group keeps a small corner pointing at the sender.
        const shape = mine
          ? `rounded-[20px] ${firstOfGroup ? '' : 'rounded-tr-md'} ${lastOfGroup ? 'rounded-br-[6px]' : 'rounded-br-md'}`
          : `rounded-[20px] ${firstOfGroup ? '' : 'rounded-tl-md'} ${lastOfGroup ? 'rounded-bl-[6px]' : 'rounded-bl-md'}`;
        const a = msg.attachment;
        const image = msg.image || (a?.kind === 'image' ? fileUrl(a.url) : undefined);
        const audio = msg.audio || (a?.kind === 'audio' ? fileUrl(a.url) : undefined);
        const video = a?.kind === 'video' ? fileUrl(a.url) : undefined;
        const mediaOnly = !msg.text && (!!image || !!video);
        return (
          <Fragment key={msg.id}>
            {newDay && (
              <div className="flex justify-center py-2 sticky top-0 z-10">
                <span className="text-[12px] font-medium text-soft bg-surface-2/90 px-3 py-1 rounded-full backdrop-blur">
                  {formatDay(msg.timestamp)}
                </span>
              </div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
              style={{ transformOrigin: mine ? 'bottom right' : 'bottom left' }}
              className={`flex ${mine ? 'justify-end' : 'justify-start'} ${firstOfGroup ? 'mt-3' : 'mt-[3px]'}`}
            >
              <div
                className={`relative max-w-[85%] sm:max-w-[68%] ${shape} ${
                  mine ? 'bg-bubble-out text-white' : 'bg-bubble-in text-zinc-900 dark:text-zinc-100'
                } ${mediaOnly ? 'p-1' : 'px-3.5 pt-2 pb-1.5'}`}
              >
                {image && (
                  <a href={image} target="_blank" rel="noreferrer" className="block">
                    <img src={image} alt={a?.name || 'Shared photo'} className="rounded-2xl max-h-72 max-w-full object-cover" />
                  </a>
                )}
                {video && <video src={video} controls playsInline className="rounded-2xl max-h-72 max-w-full" />}
                {audio && <audio src={audio} controls className="my-1 h-10 w-60 max-w-full" />}
                {a?.kind === 'file' && (
                  <a
                    href={fileUrl(a.url)}
                    download={a.name}
                    className="flex items-center gap-3 my-1 p-2.5 pr-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 min-w-[220px] max-w-full"
                  >
                    <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${mine ? 'bg-white/20 text-white' : 'bg-accent/15 text-accent'}`}>
                      <FileText size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{a.name}</span>
                      <span className={`block text-[11px] ${mine ? 'text-white/75' : 'text-soft'}`}>
                        {formatBytes(a.size)} · {(a.name.split('.').pop() || 'file').toUpperCase()}
                      </span>
                    </span>
                    <Download size={18} className={`shrink-0 ${mine ? 'text-white/80' : 'text-soft'}`} />
                  </a>
                )}
                {msg.text && (
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">
                    {msg.text}
                    {/* Spacer so the time never overlaps the last line of text. */}
                    <span className={`inline-block ${mine ? "w-[84px]" : "w-[64px]"}`} aria-hidden />
                  </p>
                )}
                <span
                  className={`flex items-center gap-1 text-[11px] leading-none ${
                    mediaOnly
                      ? 'absolute bottom-2 right-2.5 text-white drop-shadow bg-black/30 rounded-full px-1.5 py-0.5'
                      : msg.text
                        ? `absolute bottom-1.5 right-3 ${mine ? 'text-white/75' : 'text-soft'}`
                        : `justify-end pt-0.5 ${mine ? 'text-white/75' : 'text-soft'}`
                  }`}
                >
                  {formatTime(msg.timestamp)}
                  {mine && <Ticks read={otherReadAt >= msg.timestamp} onAccent />}
                </span>
              </div>
            </motion.div>
          </Fragment>
        );
      })}
      {typing && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex justify-start mt-3">
          <div className="rounded-[20px] rounded-bl-md bg-bubble-in px-4 py-3.5 flex gap-1 text-soft typing-dots" aria-label="typing">
            <span className="!w-2 !h-2" />
            <span className="!w-2 !h-2" />
            <span className="!w-2 !h-2" />
          </div>
        </motion.div>
      )}
      <div ref={endRef} className="h-1" />
    </div>
  );
}
