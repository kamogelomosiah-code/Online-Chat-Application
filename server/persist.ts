import fs from "fs";
import path from "path";
import { masterApi, masterApiConfig, MasterApiError } from "./masterapi";

/**
 * Where a small store keeps its data between restarts.
 *
 * - With MASTERAPI_URL + MASTERAPI_KEY set, the data lives in MasterAPI (the
 *   owner's own backend), as one key-value entry per store.
 * - Else with MONGODB_URI set, the data lives in MongoDB (for example a free
 *   MongoDB Atlas cluster), so it survives restarts on hosts with a temporary
 *   disk such as Render's free plan.
 * - Otherwise it is a JSON file on the server's disk.
 */
export interface Persister<T> {
  readonly kind: "masterapi" | "mongodb" | "file";
  load(): Promise<T | null>;
  save(data: T): Promise<void>;
}

export function filePersister<T>(file: string): Persister<T> {
  return {
    kind: "file",
    async load() {
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, "utf8")) as T;
    },
    async save(data) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    },
  };
}

/** Saves the whole store as one document in the `app_state` collection. */
export async function mongoPersister<T>(uri: string, docId: string): Promise<Persister<T>> {
  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "chat");
  const col = db.collection<{ _id: string; data: T; updatedAt: Date }>("app_state");
  return {
    kind: "mongodb",
    async load() {
      const doc = await col.findOne({ _id: docId });
      return doc ? doc.data : null;
    },
    async save(data) {
      await col.updateOne({ _id: docId }, { $set: { data, updatedAt: new Date() } }, { upsert: true });
    },
  };
}

/**
 * Saves the store as one MasterAPI key-value entry ("chat.<docId>").
 * Writes are spaced out (at most one every few seconds, latest data wins) to
 * stay well inside MasterAPI's per-app rate limit.
 */
export function masterApiPersister<T>(docId: string): Persister<T> {
  const key = `chat.${docId}`;
  const MIN_GAP_MS = Number(process.env.MASTERAPI_SAVE_EVERY_MS) || 3000;
  let lastSave = 0;
  let pending: { data: T; resolve: () => void; reject: (e: unknown) => void }[] = [];
  let timer: NodeJS.Timeout | null = null;

  const flush = async () => {
    timer = null;
    const batch = pending;
    pending = [];
    const latest = batch[batch.length - 1];
    if (!latest) return;
    lastSave = Date.now();
    try {
      const json = JSON.stringify(latest.data);
      if (json.length > 4_500_000) console.warn(`[store] ${key} is ${(json.length / 1e6).toFixed(1)} MB; MasterAPI accepts up to 5 MB per save.`);
      await masterApi("PUT", `/kv/${key}`, { body: { value: latest.data } });
      batch.forEach((b) => b.resolve());
    } catch (err) {
      batch.forEach((b) => b.reject(err));
    }
  };

  return {
    kind: "masterapi",
    async load() {
      try {
        const res = await masterApi<{ value: T }>("GET", `/kv/${key}`);
        return res?.value ?? null;
      } catch (err) {
        if (err instanceof MasterApiError && err.status === 404) return null;
        throw err;
      }
    },
    save(data) {
      return new Promise<void>((resolve, reject) => {
        pending.push({ data, resolve, reject });
        if (timer) return;
        const wait = Math.max(0, lastSave + MIN_GAP_MS - Date.now());
        timer = setTimeout(flush, wait);
      });
    },
  };
}

/**
 * Loads a store, retrying while the backend is unreachable. Returns
 * { data, canSave }: canSave is false if loading never worked, so an empty
 * store never overwrites data that is really there.
 */
export async function loadSafely<T>(persister: Persister<T>, name: string): Promise<{ data: T | null; canSave: boolean }> {
  const tries = persister.kind === "file" ? 1 : 5;
  for (let i = 1; i <= tries; i++) {
    try {
      return { data: await persister.load(), canSave: true };
    } catch (err) {
      console.error(`[store] Could not load ${name} (try ${i} of ${tries}):`, (err as Error).message);
      if (i < tries) await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  if (persister.kind === "file") return { data: null, canSave: true };
  console.error(`[store] ${name}: running without saving until the server restarts, so nothing stored is overwritten.`);
  return { data: null, canSave: false };
}

export async function makePersister<T>(docId: string, file: string): Promise<Persister<T>> {
  if (masterApiConfig()) {
    console.log(`[store] ${docId}: saved in MasterAPI.`);
    return masterApiPersister<T>(docId);
  }
  const uri = process.env.MONGODB_URI;
  if (uri) {
    try {
      const p = await mongoPersister<T>(uri, docId);
      console.log(`[store] ${docId}: saved in MongoDB.`);
      return p;
    } catch (err) {
      console.error(`[store] Could not connect to MongoDB (check MONGODB_URI). Falling back to ${file}.`, err);
    }
  }
  return filePersister<T>(file);
}
