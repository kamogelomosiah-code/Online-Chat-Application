import { Fragment, ReactNode, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { CheckCheck } from 'lucide-react';
import { Message, Sender } from '../types';
import { formatDay, formatTime } from '../lib/utils';

interface MessageListProps {
  messages: Message[];
  /** Which side is "me": my bubbles go on the right. */
  me: Sender;
  /** Shown above the first message, e.g. the owner's welcome note. */
  intro?: ReactNode;
  typingLabel?: string | null;
  /** For the visitor: when the owner last read the conversation. */
  seenAt?: number;
  empty?: ReactNode;
}

export function MessageList({ messages, me, intro, typingLabel, seenAt, empty }: MessageListProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, typingLabel]);

  const lastMine = [...messages].reverse().find((m) => m.from === me);

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-1.5">
      {intro}
      {messages.length === 0 && empty}
      {messages.map((msg, i) => {
        const prev = messages[i - 1];
        const mine = msg.from === me;
        const newDay = !prev || new Date(prev.timestamp).toDateString() !== new Date(msg.timestamp).toDateString();
        const grouped = prev && !newDay && prev.from === msg.from && msg.timestamp - prev.timestamp < 120_000;
        return (
          <Fragment key={msg.id}>
            {newDay && (
              <div className="flex justify-center py-3">
                <span className="text-[11px] font-medium text-zinc-500 bg-zinc-100 dark:bg-zinc-800/80 px-3 py-1 rounded-full">
                  {formatDay(msg.timestamp)}
                </span>
              </div>
            )}
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.15 }}
              className={`flex ${mine ? 'justify-end' : 'justify-start'} ${grouped ? '' : 'pt-2'}`}
            >
              <div className={`max-w-[85%] sm:max-w-[70%] flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                <div
                  className={`px-3.5 py-2 rounded-2xl text-[15px] leading-relaxed shadow-sm ${
                    mine
                      ? 'bg-accent text-white rounded-br-md'
                      : 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 border border-zinc-200/70 dark:border-zinc-700/60 rounded-bl-md'
                  }`}
                >
                  {msg.image && (
                    <a href={msg.image} target="_blank" rel="noreferrer">
                      <img src={msg.image} alt="Shared photo" className="rounded-xl max-h-64 max-w-full object-cover my-1" />
                    </a>
                  )}
                  {msg.audio && <audio src={msg.audio} controls className="my-1 h-10 w-56 max-w-full" />}
                  {msg.text && <p className="whitespace-pre-wrap break-words">{msg.text}</p>}
                </div>
                <span className="text-[11px] text-zinc-400 mt-0.5 px-1 flex items-center gap-1">
                  {formatTime(msg.timestamp)}
                  {seenAt !== undefined && msg === lastMine && seenAt >= msg.timestamp && (
                    <>
                      <CheckCheck size={12} className="text-accent" /> Seen
                    </>
                  )}
                </span>
              </div>
            </motion.div>
          </Fragment>
        );
      })}
      {typingLabel && (
        <div className="flex items-center gap-2 pt-2 text-xs text-zinc-500">
          <span className="flex gap-1 bg-white dark:bg-zinc-800 border border-zinc-200/70 dark:border-zinc-700/60 rounded-2xl px-3 py-2.5">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:-0.3s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:-0.15s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" />
          </span>
          {typingLabel}
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}
