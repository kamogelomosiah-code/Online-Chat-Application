import { getServerUrl } from './socket';

export const MAX_FILE_MB = 16;

/** Full address of a shared file (the server may live on another origin). */
export function fileUrl(url: string) {
  if (/^(https?:|data:|blob:)/.test(url)) return url;
  const base = getServerUrl().replace(/\/+$/, '');
  return base === window.location.origin ? url : base + url;
}

/** Sends a file to the server and returns its id, to attach to a message or post. */
export async function uploadFile(token: string, file: Blob, name: string): Promise<string> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`Files can be up to ${MAX_FILE_MB} MB.`);
  let res: Response;
  try {
    res = await fetch(`${getServerUrl().replace(/\/+$/, '')}/api/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(name),
      },
      body: file,
    });
  } catch {
    throw new Error('Upload failed. Check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || 'Upload failed.');
  return data.id as string;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Makes a square-ish JPEG no wider than 512px, so profile photos stay small. */
export async function shrinkImage(file: File, max = 512): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    return blob || file;
  } catch {
    return file;
  }
}
