import fs from "fs";
import path from "path";

/**
 * Where a small store keeps its data between restarts.
 *
 * - With MONGODB_URI set, the data lives in MongoDB (for example a free
 *   MongoDB Atlas cluster), so it survives restarts on hosts with a temporary
 *   disk such as Render's free plan.
 * - Otherwise it is a JSON file on the server's disk.
 */
export interface Persister<T> {
  readonly kind: "mongodb" | "file";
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

export async function makePersister<T>(docId: string, file: string): Promise<Persister<T>> {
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
