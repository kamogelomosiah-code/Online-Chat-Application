export function randomId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    try {
      return crypto.randomUUID();
    } catch {
      /* not a secure context, fall through */
    }
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function formatTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDay(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/** Short relative label for inbox rows: "now", "5m", "3h", "Mon", "12 Mar". */
export function formatRelative(ts: number) {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (new Date(ts).toDateString() === new Date().toDateString()) return formatTime(ts);
  if (diff < 6 * 86_400_000) return new Date(ts).toLocaleDateString([], { weekday: 'short' });
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function playChime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [
      { f: 659.25, at: 0, peak: 0.12, end: 0.35 },
      { f: 880, at: 0.08, peak: 0.08, end: 0.45 },
    ].forEach(({ f, at, peak, end }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + at);
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(peak, now + at + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + end + 0.05);
    });
    setTimeout(() => ctx.close(), 800);
  } catch {
    /* audio not available */
  }
}

export function showDesktopNotification(title: string, body: string, onClick?: () => void) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const n = new Notification(title, { body, tag: title });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    /* some embedded browsers refuse */
  }
}

export function previewText(m: { text: string; image?: string; audio?: string; attachment?: { kind: string; name: string } }) {
  const a = m.attachment;
  const fromAttachment = a ? (a.kind === 'image' ? '📷 Photo' : a.kind === 'audio' ? '🎙️ Voice note' : a.kind === 'video' ? '🎬 Video' : `📄 ${a.name}`) : '';
  return m.text || (m.image ? '📷 Photo' : m.audio ? '🎙️ Voice note' : fromAttachment);
}

export function formatLastSeen(ts: number) {
  if (!ts) return 'offline';
  const d = new Date(ts);
  const day = formatDay(ts);
  const time = formatTime(ts);
  if (day === 'Today') return `last seen today at ${time}`;
  if (day === 'Yesterday') return `last seen yesterday at ${time}`;
  return `last seen ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}
