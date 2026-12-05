import fs from "fs";
import path from "path";
import crypto from "crypto";

export type Sender = "visitor" | "owner";

export interface ChatMessage {
  id: string;
  conversationId: string;
  from: Sender;
  text: string;
  image?: string;
  audio?: string;
  timestamp: number;
}

export interface Conversation {
  id: string;
  visitorName: string;
  visitorEmail?: string;
  visitorPhone?: string;
  createdAt: number;
  lastMessageAt: number;
  unreadForOwner: number;
  ownerLastReadAt: number;
  visitorLastReadAt?: number;
  visitorLastSeenAt?: number;
  messages: ChatMessage[];
}

export interface Settings {
  ownerName: string;
  welcomeMessage: string;
}

interface StoreShape {
  settings: Settings;
  conversations: Record<string, Conversation>;
  ownerTokenHashes: string[];
  ownerLastSeenAt?: number;
  ownerPasswordHash?: string;
}

const MAX_MESSAGES_PER_CONVERSATION = 500;
const MAX_OWNER_SESSIONS = 20;

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * A small JSON-file store. Everything lives in memory and is written to disk
 * shortly after each change, so conversations survive a server restart.
 */
export class ChatStore {
  private data: StoreShape;
  private writeTimer: NodeJS.Timeout | null = null;

  constructor(private file: string, defaults: Settings) {
    this.data = {
      settings: { ...defaults },
      conversations: {},
      ownerTokenHashes: [],
    };
    try {
      if (fs.existsSync(file)) {
        const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoreShape>;
        this.data = {
          settings: { ...defaults, ...(raw.settings || {}) },
          conversations: raw.conversations || {},
          ownerTokenHashes: raw.ownerTokenHashes || [],
          ownerLastSeenAt: raw.ownerLastSeenAt,
          ownerPasswordHash: raw.ownerPasswordHash,
        };
      }
    } catch (err) {
      console.error(`Could not read ${file}, starting with an empty store:`, err);
    }
  }

  private save() {
    if (this.writeTimer) return;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.data));
        fs.renameSync(tmp, this.file);
      } catch (err) {
        console.error("Failed to save chat store:", err);
      }
    }, 300);
  }

  get settings(): Settings {
    return this.data.settings;
  }

  updateSettings(patch: Partial<Settings>) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }

  get ownerLastSeenAt() {
    return this.data.ownerLastSeenAt || 0;
  }

  touchOwnerLastSeen() {
    this.data.ownerLastSeenAt = Date.now();
    this.save();
  }

  // ---- Owner password (used when OWNER_PASSWORD is not set) ----------

  hasOwnerPassword() {
    return !!this.data.ownerPasswordHash;
  }

  setOwnerPassword(password: string) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    this.data.ownerPasswordHash = `scrypt:${salt}:${hash}`;
    // A new password signs out every other device.
    this.data.ownerTokenHashes = [];
    this.save();
  }

  verifyOwnerPassword(password: string) {
    const stored = this.data.ownerPasswordHash;
    if (!stored) return false;
    const [, salt, hash] = stored.split(":");
    const expected = Buffer.from(hash, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length);
    return crypto.timingSafeEqual(expected, actual);
  }

  // ---- Owner sessions -------------------------------------------------

  createOwnerToken() {
    const token = crypto.randomBytes(32).toString("hex");
    this.data.ownerTokenHashes = [hashToken(token), ...this.data.ownerTokenHashes].slice(0, MAX_OWNER_SESSIONS);
    this.save();
    return token;
  }

  isOwnerToken(token: unknown) {
    if (typeof token !== "string" || !token) return false;
    return this.data.ownerTokenHashes.includes(hashToken(token));
  }

  revokeOwnerToken(token: string) {
    const h = hashToken(token);
    this.data.ownerTokenHashes = this.data.ownerTokenHashes.filter((t) => t !== h);
    this.save();
  }

  // ---- Conversations --------------------------------------------------

  getConversation(id: string): Conversation | undefined {
    return this.data.conversations[id];
  }

  upsertConversation(id: string, visitorName: string, visitorEmail?: string, visitorPhone?: string) {
    const now = Date.now();
    let convo = this.data.conversations[id];
    if (!convo) {
      convo = {
        id,
        visitorName,
        visitorEmail,
        visitorPhone,
        createdAt: now,
        lastMessageAt: now,
        unreadForOwner: 0,
        ownerLastReadAt: 0,
        messages: [],
      };
      this.data.conversations[id] = convo;
    } else {
      convo.visitorName = visitorName;
      if (visitorEmail !== undefined) convo.visitorEmail = visitorEmail;
      if (visitorPhone !== undefined) convo.visitorPhone = visitorPhone;
    }
    this.save();
    return convo;
  }

  addMessage(conversationId: string, from: Sender, body: { text: string; image?: string; audio?: string }) {
    const convo = this.data.conversations[conversationId];
    if (!convo) return null;
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId,
      from,
      text: body.text,
      image: body.image,
      audio: body.audio,
      timestamp: Date.now(),
    };
    convo.messages.push(msg);
    if (convo.messages.length > MAX_MESSAGES_PER_CONVERSATION) {
      convo.messages.splice(0, convo.messages.length - MAX_MESSAGES_PER_CONVERSATION);
    }
    convo.lastMessageAt = msg.timestamp;
    if (from === "visitor") convo.unreadForOwner += 1;
    this.save();
    return msg;
  }

  markReadByOwner(conversationId: string) {
    const convo = this.data.conversations[conversationId];
    if (!convo) return null;
    convo.unreadForOwner = 0;
    convo.ownerLastReadAt = Date.now();
    this.save();
    return convo;
  }

  markReadByVisitor(conversationId: string) {
    const convo = this.data.conversations[conversationId];
    if (!convo) return null;
    convo.visitorLastReadAt = Date.now();
    this.save();
    return convo;
  }

  touchVisitorLastSeen(conversationId: string) {
    const convo = this.data.conversations[conversationId];
    if (!convo) return;
    convo.visitorLastSeenAt = Date.now();
    this.save();
  }

  deleteConversation(conversationId: string) {
    delete this.data.conversations[conversationId];
    this.save();
  }

  listConversations() {
    return Object.values(this.data.conversations).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }
}
