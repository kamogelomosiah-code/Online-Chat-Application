import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Readable } from "stream";
import { masterApi, masterApiConfig, MasterApiError } from "./masterapi";

export interface FileMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  ownerId: string;
  createdAt: number;
}

/**
 * Where shared photos, voice notes, videos and documents are kept.
 *
 * - With MASTERAPI_URL + MASTERAPI_KEY set they go to MasterAPI's Files service
 *   (folder chat-uploads/), with a small in-memory cache for quick viewing.
 * - Else with MONGODB_URI set they go into MongoDB (GridFS), so they survive
 *   restarts on hosts with a temporary disk. A free Atlas cluster holds 512 MB.
 * - Otherwise they are files under data/uploads (or UPLOADS_DIR).
 */
export interface FileStore {
  readonly kind: "masterapi" | "mongodb" | "disk";
  save(meta: Omit<FileMeta, "id" | "createdAt">, data: Buffer): Promise<FileMeta>;
  meta(id: string): Promise<FileMeta | null>;
  open(id: string): Promise<{ meta: FileMeta; stream: Readable } | null>;
}

export const isFileId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{20,40}$/.test(id);
const newId = () => crypto.randomBytes(18).toString("base64url");

export function diskFileStore(dir: string): FileStore {
  fs.mkdirSync(dir, { recursive: true });
  const metaPath = (id: string) => path.join(dir, `${id}.json`);
  const dataPath = (id: string) => path.join(dir, `${id}.bin`);
  const readMeta = (id: string): FileMeta | null => {
    if (!isFileId(id) || !fs.existsSync(metaPath(id))) return null;
    try {
      return JSON.parse(fs.readFileSync(metaPath(id), "utf8"));
    } catch {
      return null;
    }
  };
  return {
    kind: "disk",
    async save(m, data) {
      const meta: FileMeta = { ...m, id: newId(), createdAt: Date.now() };
      fs.writeFileSync(dataPath(meta.id), data);
      fs.writeFileSync(metaPath(meta.id), JSON.stringify(meta));
      return meta;
    },
    async meta(id) {
      return readMeta(id);
    },
    async open(id) {
      const meta = readMeta(id);
      if (!meta || !fs.existsSync(dataPath(id))) return null;
      return { meta, stream: fs.createReadStream(dataPath(id)) };
    },
  };
}

export async function mongoFileStore(uri: string): Promise<FileStore> {
  const { MongoClient, GridFSBucket } = await import("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "chat");
  const bucket = new GridFSBucket(db, { bucketName: "uploads" });
  const files = db.collection("uploads.files");
  const toMeta = (doc: any): FileMeta => ({ ...(doc.metadata as FileMeta), size: doc.length });
  return {
    kind: "mongodb",
    async save(m, data) {
      const meta: FileMeta = { ...m, id: newId(), createdAt: Date.now() };
      await new Promise<void>((resolve, reject) => {
        const up = bucket.openUploadStream(meta.id, { metadata: meta });
        up.on("finish", () => resolve());
        up.on("error", reject);
        up.end(data);
      });
      return meta;
    },
    async meta(id) {
      if (!isFileId(id)) return null;
      const doc = await files.findOne({ filename: id });
      return doc ? toMeta(doc) : null;
    },
    async open(id) {
      if (!isFileId(id)) return null;
      const doc = await files.findOne({ filename: id });
      if (!doc) return null;
      return { meta: toMeta(doc), stream: bucket.openDownloadStream(doc._id) };
    },
  };
}

interface MasterFile {
  id: string;
  path: string;
  name: string;
  size: number;
  type: string;
  createdAt: string;
}

export function masterApiFileStore(): FileStore {
  const CACHE_BYTES = (Number(process.env.FILE_CACHE_MB) || 64) * 1024 * 1024;
  const metaCache = new Map<string, FileMeta>();
  // Insertion-ordered map used as a small LRU of file contents.
  const dataCache = new Map<string, Buffer>();
  let cached = 0;
  const remember = (id: string, buf: Buffer) => {
    if (buf.length > CACHE_BYTES / 4) return;
    dataCache.delete(id);
    dataCache.set(id, buf);
    cached += buf.length;
    for (const [k, v] of dataCache) {
      if (cached <= CACHE_BYTES) break;
      dataCache.delete(k);
      cached -= v.length;
    }
  };
  const toMeta = (f: MasterFile): FileMeta => ({
    id: f.id,
    name: f.name,
    type: f.type,
    size: f.size,
    ownerId: "",
    createdAt: Date.parse(f.createdAt) || Date.now(),
  });
  const cleanName = (name: string) => name.replace(/[\u0000-\u001f<>:"|?*\\/]/g, "_").replace(/^\.+/, "_").slice(0, 100) || "file";

  return {
    kind: "masterapi",
    async save(m, data) {
      const path = `chat-uploads/${crypto.randomBytes(9).toString("base64url")}/${cleanName(m.name)}`;
      const res = await masterApi<{ data: MasterFile }>("POST", `/files?path=${encodeURIComponent(path)}`, { raw: data, type: m.type });
      const meta = { ...toMeta(res.data), ownerId: m.ownerId };
      metaCache.set(meta.id, meta);
      remember(meta.id, data);
      return meta;
    },
    async meta(id) {
      if (!isFileId(id)) return null;
      const hit = metaCache.get(id);
      if (hit) return hit;
      try {
        const res = await masterApi<{ data: MasterFile }>("GET", `/files/${encodeURIComponent(id)}`);
        const meta = toMeta(res.data);
        metaCache.set(id, meta);
        return meta;
      } catch (err) {
        if (err instanceof MasterApiError && (err.status === 404 || err.status === 400)) return null;
        throw err;
      }
    },
    async open(id) {
      const meta = await this.meta(id);
      if (!meta) return null;
      let buf = dataCache.get(id);
      if (!buf) {
        buf = await masterApi<Buffer>("GET", `/files/${encodeURIComponent(id)}/content`, { as: "buffer" });
        remember(id, buf);
      }
      return { meta: { ...meta, size: buf.length }, stream: Readable.from(buf) };
    },
  };
}

export async function makeFileStore(dir: string): Promise<FileStore> {
  if (masterApiConfig()) {
    console.log("[files] Shared files are saved in MasterAPI (Files, folder chat-uploads/).");
    return masterApiFileStore();
  }
  const uri = process.env.MONGODB_URI;
  if (uri) {
    try {
      const s = await mongoFileStore(uri);
      console.log("[files] Shared files are saved in MongoDB.");
      return s;
    } catch (err) {
      console.error(`[files] Could not connect to MongoDB. Saving shared files in ${dir} instead.`, err);
    }
  }
  return diskFileStore(dir);
}

/** Types that are safe to show inside the page; everything else downloads. */
export function isInlineType(type: string) {
  return /^(image\/(png|jpe?g|gif|webp)|audio\/[\w.+-]+|video\/(mp4|webm|ogg|quicktime))$/i.test(type);
}

export function attachmentKind(type: string): "image" | "audio" | "video" | "file" {
  if (/^image\/(png|jpe?g|gif|webp)$/i.test(type)) return "image";
  if (/^audio\//i.test(type)) return "audio";
  if (/^video\/(mp4|webm|ogg|quicktime)$/i.test(type)) return "video";
  return "file";
}
