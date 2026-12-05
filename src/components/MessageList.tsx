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
    <div className="chat-wallpaper flex-1 overflow-y-auto px-3 sm:px-[6%] py-3">
      {intro}
      {messages.map((msg, i) => {
        const prev = messages[i - 1];
        const mine = msg.from === me;
        const newDay = !prev || new Date(prev.timestamp).toDateString() !== new Date(msg.timestamp).toDateString();
        const firstOfGroup = !prev || newDay || prev.from !== msg.from;
        const a = msg.attachment;
        const image = msg.image || (a?.kind === 'image' ? fileUrl(a.url) : undefined);
        const audio = msg.audio || (a?.kind === 'audio' ? fileUrl(a.url) : undefined);
        const video = a?.kind === 'video' ? fileUrl(a.url) : undefined;
        const mediaOnly = !msg.text && (!!image || !!video);
        return (
          <Fragment key={msg.id}>
            {newDay && (
              <div className="flex justify-center py-2 sticky top-0 z-10">
                <span className="text-[12px] text-zinc-600 dark:text-zinc-300 bg-white/90 dark:bg-zinc-800/90 shadow-sm px-3 py-1 rounded-lg backdrop-blur">
                  {formatDay(msg.timestamp)}
                </span>
              </div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.12 }}
              className={`flex ${mine ? 'justify-end' : 'justify-start'} ${firstOfGroup ? 'mt-2.5' : 'mt-0.5'}`}
            >
              <div
                className={`bubble relative max-w-[85%] sm:max-w-[65%] rounded-lg shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] ${
                  mine ? 'bubble-out bg-bubble-out text-zinc-900 dark:text-zinc-50' : 'bubble-in bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                } ${firstOfGroup ? (mine ? 'rounded-tr-none has-tail' : 'rounded-tl-none has-tail') : ''} ${mediaOnly ? 'p-1' : 'px-2.5 pt-1.5 pb-1'}`}
              >
                {image && (
                  <a href={image} target="_blank" rel="noreferrer" className="block">
                    <img src={image} alt={a?.name || 'Shared photo'} className="rounded-md max-h-72 max-w-full object-cover" />
                  </a>
                )}
                {video && <video src={video} controls playsInline className="rounded-md max-h-72 max-w-full" />}
                {audio && <audio src={audio} controls className="my-1 h-10 w-60 max-w-full" />}
                {a?.kind === 'file' && (
                  <a
                    href={fileUrl(a.url)}
                    download={a.name}
                    className="flex items-center gap-3 my-1 p-2.5 pr-3 rounded-md bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 min-w-[220px] max-w-full"
                  >
                    <span className="w-10 h-10 shrink-0 rounded-lg bg-accent/15 text-accent flex items-center justify-center">
                      <FileText size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{a.name}</span>
                      <span className="block text-[11px] text-zinc-500">
                        {formatBytes(a.size)} · {(a.name.split('.').pop() || 'file').toUpperCase()}
                      </span>
                    </span>
                    <Download size={18} className="shrink-0 text-zinc-500" />
                  </a>
                )}
                {msg.text && (
                  <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.4]">
                    {msg.text}
                    {/* Spacer so the time never overlaps the last line of text. */}
                    <span className={`inline-block ${mine ? "w-[84px]" : "w-[64px]"}`} aria-hidden />
                  </p>
                )}
                <span
                  className={`flex items-center gap-1 text-[11px] leading-none ${
                    mediaOnly
                      ? 'absolute bottom-2 right-2.5 text-white drop-shadow'
                      : msg.text
                        ? 'absolute bottom-1.5 right-2 text-zinc-500 dark:text-zinc-400'
                        : 'justify-end text-zinc-500 dark:text-zinc-400 pt-0.5'
                  }`}
                >
                  {formatTime(msg.timestamp)}
                  {mine && <Ticks read={otherReadAt >= msg.timestamp} />}
                </span>
              </div>
            </motion.div>
          </Fragment>
        );
      })}
      {typing && (
        <div className="flex justify-start mt-2.5">
          <div className="bubble bubble-in has-tail rounded-lg rounded-tl-none bg-white dark:bg-zinc-800 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)] px-3.5 py-3 flex gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:-0.3s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:-0.15s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" />
          </div>
        </div>
      )}
      <div ref={endRef} className="h-1" />
    </div>
  );
}
