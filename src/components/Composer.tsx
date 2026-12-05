import { ChangeEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Mic, Paperclip, Send, Smile, Square } from 'lucide-react';

const EMOJIS = '😀 😂 😊 😍 🥰 😘 😎 🤔 😅 😭 😢 😡 😴 🤗 🙄 😇 👍 👎 👏 🙏 💪 👋 🤝 ✌️ ❤️ 💜 💙 🔥 ✨ 🎉 🎂 🎁 ✅ ❌ ⭐ 💯 📷 📞 ☕ 🌹'.split(' ');
import { MAX_UPLOAD_BYTES, readFileAsDataUrl } from '../lib/utils';

export interface ComposerBody {
  text?: string;
  /** Data URL (support chat only). */
  image?: string;
  audio?: string;
  /** An uploaded file (direct chats). */
  fileId?: string;
}

interface ComposerProps {
  onSend: (body: ComposerBody) => Promise<boolean>;
  /**
   * When given, photos, voice notes and any document are uploaded first and
   * sent as a file id. Without it only photos (as data URLs) can be shared.
   */
  onUpload?: (file: Blob, name: string) => Promise<string>;
  onTyping?: (isTyping: boolean) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Changing this clears the draft, e.g. when switching conversations. */
  resetKey?: string;
}

export function Composer({ onSend, onUpload, onTyping, placeholder = 'Write a message…', disabled, resetKey }: ComposerProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const typingTimer = useRef<number | null>(null);
  const isTypingRef = useRef(false);

  useEffect(() => {
    setText('');
    setError(null);
    textRef.current?.focus();
  }, [resetKey]);

  // Grow the textarea with its content, up to a limit.
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const stopTyping = () => {
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTyping?.(false);
    }
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      onTyping?.(true);
    }
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(stopTyping, 2000);
  };

  const send = async (body: ComposerBody) => {
    setError(null);
    setSending(true);
    const ok = await onSend(body);
    setSending(false);
    if (!ok) setError('Message not sent. Check your connection and try again.');
    return ok;
  };

  const sendText = async () => {
    const value = text.trim();
    if (!value || sending) return;
    stopTyping();
    setText('');
    const ok = await send({ text: value });
    if (!ok) setText(value);
    textRef.current?.focus();
  };

  const insertEmoji = (emoji: string) => {
    const el = textRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendText();
    }
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onUpload) return sendUpload(file, file.name);
    if (!file.type.startsWith('image/')) return setError('Only images can be shared.');
    if (file.size > MAX_UPLOAD_BYTES) return setError('That image is larger than 3 MB.');
    send({ image: await readFileAsDataUrl(file) });
  };

  const sendUpload = async (file: Blob, name: string) => {
    if (!onUpload) return;
    setError(null);
    setSending(true);
    try {
      const fileId = await onUpload(file, name);
      setSending(false);
      await send({ fileId });
    } catch (err) {
      setSending(false);
      setError((err as Error).message);
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => chunks.push(ev.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (onUpload) return sendUpload(blob, `Voice note ${new Date().toLocaleString()}.webm`);
        if (blob.size > MAX_UPLOAD_BYTES) return setError('That voice note is too long.');
        send({ audio: await readFileAsDataUrl(blob) });
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setError(null);
    } catch {
      setError('Microphone access was blocked.');
    }
  };

  const iconBtn =
    'p-2 rounded-full text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-white transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer';
  const hasText = !!text.trim();

  return (
    <div className="relative shrink-0 bg-panel px-2 sm:px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      {error && <p className="text-xs text-rose-500 mb-1.5 px-2">{error}</p>}
      {sending && onUpload && <p className="text-xs text-zinc-500 mb-1.5 px-2">Sending…</p>}
      {emojiOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setEmojiOpen(false)} />
          <div className="absolute bottom-full left-2 sm:left-4 mb-2 z-20 w-[min(320px,calc(100vw-1rem))] bg-white dark:bg-zinc-800 rounded-2xl shadow-xl border border-zinc-200 dark:border-zinc-700 p-2 grid grid-cols-8 gap-0.5">
            {EMOJIS.map((e) => (
              <button key={e} type="button" onClick={() => insertEmoji(e)} className="text-2xl leading-none p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-700 cursor-pointer">
                {e}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="flex items-end gap-1 sm:gap-2">
        <input ref={fileRef} type="file" accept={onUpload ? undefined : 'image/*'} className="hidden" onChange={handleFile} />
        <button type="button" className={iconBtn} onClick={() => setEmojiOpen(!emojiOpen)} disabled={disabled || recording} title="Emoji" aria-label="Emoji">
          <Smile size={24} />
        </button>
        <button type="button" className={iconBtn} onClick={() => fileRef.current?.click()} disabled={disabled || recording} title={onUpload ? 'Send a photo, video or document' : 'Send a photo'} aria-label={onUpload ? 'Attach a file' : 'Send a photo'}>
          <Paperclip size={22} />
        </button>
        <div className="flex-1 min-w-0 rounded-3xl bg-white dark:bg-zinc-800 my-0.5">
          {recording ? (
            <div className="px-4 py-2.5 text-[15px] text-rose-500 font-medium flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" /> Recording… tap ■ to send
            </div>
          ) : (
            <textarea
              ref={textRef}
              rows={1}
              value={text}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onBlur={stopTyping}
              placeholder={placeholder}
              disabled={disabled}
              className="block w-full resize-none bg-transparent px-4 py-2.5 text-[15px] outline-none placeholder:text-zinc-400 disabled:opacity-50"
            />
          )}
        </div>
        {hasText || !('MediaRecorder' in window) ? (
          <button
            type="button"
            onClick={sendText}
            disabled={disabled || !hasText || sending}
            className="w-11 h-11 shrink-0 rounded-full bg-accent text-white hover:bg-accent-hover disabled:opacity-50 flex items-center justify-center transition active:scale-95 cursor-pointer"
            title="Send"
            aria-label="Send"
          >
            <Send size={19} className="-ml-0.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleRecording}
            disabled={disabled}
            className={`w-11 h-11 shrink-0 rounded-full text-white flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50 ${recording ? 'bg-rose-500' : 'bg-accent hover:bg-accent-hover'}`}
            title={recording ? 'Stop and send voice note' : 'Record a voice note'}
            aria-label={recording ? 'Stop and send voice note' : 'Record a voice note'}
          >
            {recording ? <Square size={18} fill="currentColor" /> : <Mic size={20} />}
          </button>
        )}
      </div>
    </div>
  );
}
