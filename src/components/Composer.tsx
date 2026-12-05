import { ChangeEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { ImagePlus, Mic, Send, Square } from 'lucide-react';
import { MAX_UPLOAD_BYTES, readFileAsDataUrl } from '../lib/utils';

interface ComposerProps {
  onSend: (body: { text?: string; image?: string; audio?: string }) => Promise<boolean>;
  onTyping?: (isTyping: boolean) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Changing this clears the draft, e.g. when switching conversations. */
  resetKey?: string;
}

export function Composer({ onSend, onTyping, placeholder = 'Write a message…', disabled, resetKey }: ComposerProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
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

  const send = async (body: { text?: string; image?: string; audio?: string }) => {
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
    if (!file.type.startsWith('image/')) return setError('Only images can be shared.');
    if (file.size > MAX_UPLOAD_BYTES) return setError('That image is larger than 3 MB.');
    send({ image: await readFileAsDataUrl(file) });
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
    'p-2 rounded-full text-zinc-500 hover:text-accent hover:bg-accent/10 transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer';

  return (
    <div className="border-t border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur px-3 sm:px-4 py-3">
      {error && <p className="text-xs text-rose-500 mb-2 px-2">{error}</p>}
      <div className="flex items-end gap-1.5">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
        <button type="button" className={iconBtn} onClick={() => fileRef.current?.click()} disabled={disabled || recording} title="Share a photo" aria-label="Share a photo">
          <ImagePlus size={20} />
        </button>
        {'MediaRecorder' in window && (
          <button
            type="button"
            className={recording ? 'p-2 rounded-full bg-rose-500 text-white animate-pulse cursor-pointer' : iconBtn}
            onClick={toggleRecording}
            disabled={disabled}
            title={recording ? 'Stop and send voice note' : 'Record a voice note'}
            aria-label={recording ? 'Stop and send voice note' : 'Record a voice note'}
          >
            {recording ? <Square size={20} /> : <Mic size={20} />}
          </button>
        )}
        <div className="flex-1 min-w-0 rounded-3xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20 transition">
          {recording ? (
            <div className="px-4 py-2.5 text-sm text-rose-500 font-medium flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-rose-500" /> Recording… tap the square to send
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
        <button
          type="button"
          onClick={sendText}
          disabled={disabled || !text.trim() || sending || recording}
          className="p-2.5 rounded-full bg-accent text-white hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed transition active:scale-95 cursor-pointer"
          title="Send"
          aria-label="Send"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
}
