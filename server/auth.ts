import crypto from "crypto";
import { Persister, loadSafely } from "./persist";
import { Channel } from "./notify";

export interface User {
  id: string;
  email?: string;
  phone?: string;
  /** Empty until the user picks a profile name right after verifying. */
  name: string;
  /** Short line under the name, like "Hey there! I'm using Chat." */
  about?: string;
  /** File id of the profile photo. */
  photo?: string;
  /** Where they are, like "Soweto, Johannesburg". */
  location?: string;
  /** "scrypt$salt$hash". Missing for accounts made before passwords existed. */
  passwordHash?: string;
  createdAt: number;
  lastSignInAt: number;
  lastSeenAt?: number;
}

interface AuthShape {
  users: Record<string, User>;
  /** sha256(token) -> session */
  sessions: Record<string, { userId: string; createdAt: number }>;
}

interface PendingCode {
  hash: string;
  expires: number;
  attempts: number;
  lastSentAt: number;
  sends: number[];
  /** The code was sent and is checked by MasterAPI's one-time codes service. */
  external?: boolean;
}

export const CODE_TTL_MS = 10 * 60_000;
export const RESEND_AFTER_MS = 30_000;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;
const MAX_SESSIONS_PER_USER = 10;

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export const MIN_PASSWORD = 8;

function scrypt(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password.normalize("NFKC"), salt, 32, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

async function hashPassword(password: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt$${salt}$${(await scrypt(password, salt)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string | undefined) {
  if (!stored) return false;
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = await scrypt(password, salt);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** Why a password can't be used, or null when it's fine. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters for your password.`;
  if (password.length > 200) return "That password is too long.";
  return null;
}

export interface Contact {
  channel: Channel;
  /** Lower-case email, or phone in international format (+27821234567). */
  value: string;
}

/**
 * Reads what the person typed as an email address or a phone number.
 * Local South African numbers (082 123 4567) become +27821234567; the country
 * code can be changed with DEFAULT_COUNTRY_CODE.
 */
export function parseContact(input: unknown): Contact | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw || raw.length > 120) return null;

  if (raw.includes("@")) {
    const email = raw.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? { channel: "email", value: email } : null;
  }

  const country = (process.env.DEFAULT_COUNTRY_CODE || "27").replace(/\D/g, "");
  let digits = raw.replace(/[\s().-]/g, "");
  if (digits.startsWith("00")) digits = "+" + digits.slice(2);
  if (!/^\+?\d+$/.test(digits)) return null;
  if (digits.startsWith("+")) {
    // +27 0821234567 -> +27821234567
    if (digits.startsWith(`+${country}0`)) digits = `+${country}` + digits.slice(country.length + 2);
  } else if (digits.startsWith("0")) {
    digits = `+${country}${digits.slice(1)}`;
  } else if (digits.startsWith(country)) {
    digits = "+" + digits;
  } else {
    return null;
  }
  return /^\+[1-9]\d{7,14}$/.test(digits) ? { channel: "sms", value: digits } : null;
}

export class AuthStore {
  private data: AuthShape = { users: {}, sessions: {} };
  private byContact = new Map<string, string>();
  private pending = new Map<string, PendingCode>();
  private saving: Promise<void> | null = null;
  private dirty = false;
  private canSave = true;

  constructor(private persister: Persister<AuthShape>) {}

  async init() {
    const { data: raw, canSave } = await loadSafely(this.persister, "accounts");
    this.canSave = canSave;
    if (raw) this.data = { users: raw.users || {}, sessions: raw.sessions || {} };
    for (const u of Object.values(this.data.users)) {
      if (u.email) this.byContact.set(u.email, u.id);
      if (u.phone) this.byContact.set(u.phone, u.id);
    }
    return this;
  }

  get storage() {
    return this.persister.kind;
  }

  get userCount() {
    return Object.keys(this.data.users).length;
  }

  /** Coalesces writes: at most one save in flight, plus one queued. */
  private save() {
    if (!this.canSave) return;
    this.dirty = true;
    if (this.saving) return;
    this.saving = (async () => {
      while (this.dirty) {
        this.dirty = false;
        try {
          await this.persister.save(this.data);
        } catch (err) {
          console.error("[auth] Failed to save accounts:", err);
        }
      }
      this.saving = null;
    })();
  }

  // ---- One-time codes ----------------------------------------------

  /** Makes a new code for this contact, or explains why it can't yet. */
  issueCode(contact: Contact): { ok: true; code: string } | { ok: false; error: string; retryInMs?: number } {
    const now = Date.now();
    const prev = this.pending.get(contact.value);
    const sends = (prev?.sends || []).filter((t) => now - t < 3_600_000);
    if (prev && now - prev.lastSentAt < RESEND_AFTER_MS) {
      const wait = RESEND_AFTER_MS - (now - prev.lastSentAt);
      return { ok: false, error: `Please wait ${Math.ceil(wait / 1000)} seconds before asking for a new code.`, retryInMs: wait };
    }
    if (sends.length >= MAX_SENDS_PER_HOUR) {
      return { ok: false, error: "Too many codes asked for this number or email. Try again in an hour." };
    }
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    this.pending.set(contact.value, {
      hash: sha(`${contact.value}:${code}`),
      expires: now + CODE_TTL_MS,
      attempts: 0,
      lastSentAt: now,
      sends: [...sends, now],
    });
    return { ok: true, code };
  }

  /** Forget a code that could not be delivered, so the person can retry at once. */
  cancelCode(contact: Contact) {
    const p = this.pending.get(contact.value);
    if (p) {
      p.lastSentAt = 0;
      p.expires = 0;
    }
  }

  /** The code for this contact is MasterAPI's (sent and checked there). */
  markExternal(contact: Contact) {
    const p = this.pending.get(contact.value);
    if (p) p.external = true;
  }

  isExternal(contact: Contact) {
    const p = this.pending.get(contact.value);
    return !!p && !!p.external && p.expires > Date.now();
  }

  /** Counts a try on an external code; false once the tries are used up. */
  noteExternalTry(contact: Contact) {
    const p = this.pending.get(contact.value);
    if (!p) return false;
    p.attempts += 1;
    return p.attempts <= MAX_VERIFY_ATTEMPTS;
  }

  verifyCode(contact: Contact, code: unknown): { ok: true; user: User; token: string; isNew: boolean } | { ok: false; error: string } {
    const p = this.pending.get(contact.value);
    const typed = typeof code === "string" ? code.replace(/\D/g, "") : "";
    if (!p || p.expires < Date.now()) return { ok: false, error: "This code has expired. Ask for a new one." };
    if (p.attempts >= MAX_VERIFY_ATTEMPTS) return { ok: false, error: "Too many wrong tries. Ask for a new code." };
    p.attempts += 1;
    const expected = Buffer.from(p.hash, "hex");
    const actual = Buffer.from(sha(`${contact.value}:${typed}`), "hex");
    if (typed.length !== 6 || !crypto.timingSafeEqual(expected, actual)) {
      const left = MAX_VERIFY_ATTEMPTS - p.attempts;
      return { ok: false, error: left > 0 ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Ask for a new code." };
    }
    return this.completeVerification(contact);
  }

  /** The person proved they own this email/number: find or create the account and sign in. */
  completeVerification(contact: Contact) {
    const p = this.pending.get(contact.value);
    if (p) {
      // Keep the send history (for the hourly limit) but make the code unusable,
      // and let the person ask for a fresh one right away next time.
      p.expires = 0;
      p.lastSentAt = 0;
    }
    const now = Date.now();
    let user = this.findByContact(contact.value);
    const isNew = !user || !user.name;
    if (!user) {
      user = {
        id: crypto.randomBytes(12).toString("base64url"),
        name: "",
        createdAt: now,
        lastSignInAt: now,
        ...(contact.channel === "email" ? { email: contact.value } : { phone: contact.value }),
      };
      this.data.users[user.id] = user;
      this.byContact.set(contact.value, user.id);
    }
    user.lastSignInAt = now;
    const token = this.createSession(user.id);
    return { ok: true as const, user, token, isNew };
  }

  // ---- Users and sessions --------------------------------------------

  findByContact(value: string) {
    const id = this.byContact.get(value);
    return id ? this.data.users[id] : undefined;
  }

  getUser(id: string) {
    return this.data.users[id];
  }

  setName(userId: string, name: string) {
    return this.updateProfile(userId, { name });
  }

  updateProfile(userId: string, patch: { name?: string; about?: string; location?: string; photo?: string | null }) {
    const user = this.data.users[userId];
    if (!user) return null;
    if (patch.name) user.name = patch.name;
    if (patch.about !== undefined) user.about = patch.about;
    if (patch.location !== undefined) user.location = patch.location;
    if (patch.photo === null) delete user.photo;
    else if (patch.photo !== undefined) user.photo = patch.photo;
    this.save();
    return user;
  }

  // ---- Passwords ----------------------------------------------------

  hasPassword(userId: string) {
    return !!this.data.users[userId]?.passwordHash;
  }

  /** Sets a new password. With keepToken, every other device is signed out. */
  async setPassword(userId: string, password: string, keepToken?: string) {
    const user = this.data.users[userId];
    if (!user) return false;
    user.passwordHash = await hashPassword(password);
    if (keepToken) {
      const keep = sha(keepToken);
      for (const [hash, s] of Object.entries(this.data.sessions)) if (s.userId === userId && hash !== keep) delete this.data.sessions[hash];
    }
    this.save();
    return true;
  }

  /** Email + password sign-in. Returns a new session, or null if they don't match. */
  async logIn(email: string, password: string): Promise<{ user: User; token: string } | null> {
    const user = this.findByContact(email);
    // Hash anyway when there's no account, so the answer takes the same time.
    const ok = await passwordMatches(password, user?.passwordHash || "scrypt$00$00");
    if (!user || !ok) return null;
    user.lastSignInAt = Date.now();
    return { user, token: this.createSession(user.id) };
  }

  touchLastSeen(userId: string) {
    const user = this.data.users[userId];
    if (!user) return;
    user.lastSeenAt = Date.now();
    this.save();
  }

  /**
   * Find people on the platform. A full phone number or email finds that exact
   * account; anything else matches names. With no query, the newest members.
   */
  search(query: string, excludeId: string, limit = 30): User[] {
    const q = query.trim().toLowerCase();
    const all = Object.values(this.data.users).filter((u) => u.name && u.id !== excludeId);
    if (!q) return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
    const contact = parseContact(query);
    if (contact) {
      const exact = this.findByContact(contact.value);
      if (exact && exact.name && exact.id !== excludeId) return [exact];
      if (contact.channel === "email") return [];
    }
    return all
      .filter((u) => u.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  private createSession(userId: string) {
    const token = crypto.randomBytes(32).toString("hex");
    this.data.sessions[sha(token)] = { userId, createdAt: Date.now() };
    // Keep only the newest sessions per user.
    const mine = Object.entries(this.data.sessions)
      .filter(([, s]) => s.userId === userId)
      .sort((a, b) => b[1].createdAt - a[1].createdAt);
    for (const [hash] of mine.slice(MAX_SESSIONS_PER_USER)) delete this.data.sessions[hash];
    this.save();
    return token;
  }

  userForToken(token: unknown): User | null {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    const s = this.data.sessions[sha(token)];
    return s ? this.data.users[s.userId] || null : null;
  }

  revokeToken(token: unknown) {
    if (typeof token !== "string") return;
    delete this.data.sessions[sha(token)];
    this.save();
  }
}
