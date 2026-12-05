/**
 * A small server-side client for MasterAPI (the owner's own backend).
 *
 * Set on the host:
 *   MASTERAPI_URL  e.g. https://masterapi-main-h89a.onrender.com
 *   MASTERAPI_KEY  the app key from the MasterAPI console (mk_live_…)
 *
 * The key stays on this server; the browser never sees it.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class MasterApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function masterApiConfig() {
  const url = (process.env.MASTERAPI_URL || "").trim().replace(/\/+$/, "").replace(/\/api(\/v1)?$/, "");
  const key = (process.env.MASTERAPI_KEY || "").trim();
  return url && key ? { url, key } : null;
}

interface RequestOptions {
  body?: unknown;
  raw?: Buffer;
  type?: string;
  as?: "json" | "buffer";
  timeoutMs?: number;
}

/** One call to /api/v1 on MasterAPI. Waits for a sleeping free Render server and retries once. */
export async function masterApi<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const cfg = masterApiConfig();
  if (!cfg) throw new MasterApiError("MasterAPI is not set up (MASTERAPI_URL and MASTERAPI_KEY).", 0);
  const headers: Record<string, string> = { "X-API-Key": cfg.key };
  let body: BodyInit | undefined;
  if (opts.raw) {
    body = new Uint8Array(opts.raw);
    headers["Content-Type"] = opts.type || "application/octet-stream";
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["Content-Type"] = "application/json";
  }

  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 90_000);
    let res: Response;
    try {
      res = await fetch(`${cfg.url}/api/v1${path}`, { method, headers, body, signal: ctrl.signal });
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) {
        await sleep(3000);
        continue;
      }
      throw new MasterApiError(`Could not reach MasterAPI at ${cfg.url}: ${(err as Error).message}`, 0);
    } finally {
      clearTimeout(timer);
    }
    // Waking up (Render free plan) or busy: wait and try once more.
    if ((res.status === 502 || res.status === 503 || res.status === 429) && attempt === 0) {
      const wait = Math.min(30, Number(res.headers.get("Retry-After")) || 5) * 1000;
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let message = `MasterAPI answered ${res.status}`;
      try {
        message = JSON.parse(text).error || message;
      } catch {
        /* not JSON */
      }
      throw new MasterApiError(message, res.status);
    }
    if (opts.as === "buffer") return Buffer.from(await res.arrayBuffer()) as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }
}
