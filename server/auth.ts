import crypto from "crypto";
import { Persister, loadSafely } from "./persist";
import { Channel } from "./notify";

export interface User {
  id: string;
  email?: string;
  phone?: string;
  passwordHash?: string;
  /** A reminder the person wrote for themselves, shown when they tap "Forgot password". */
  passwordHint?: string;
  /** Passkeys (WebAuthn) this person can sign in with, one per device or password manager. */
  passkeys?: StoredPasskey[];
  createdIp?: string;
  lastSignInIp?: string;
  /** Empty until the user picks a profile name during account setup. */
  name: string;
  /** Short line under the name, like "Hey there! I'm using Chat." */
  about?: string;
  /** File id of the profile photo. */
  photo?: string;
  /** Where they are, like "Soweto, Johannesburg". */
  location?: string;
  createdAt: number;
  lastSignInAt: number;
  lastSeenAt?: number;
}

export interface StoredPasskey {
  /** Credential id, base64url. */
  id: string;
  /** COSE public key, base64url. */
  publicKey: string;
  counter: number;
  transports?: string[];
  /** e.g. "iPhone" or "Chrome on Windows", from the device that made it. */
  label?: string;
  createdAt: number;
  lastUsedAt?: number;
}

interface AuthShape {
  users: Record<string, User>;
  /** sha256(token) -> session */
  sessions: Record<string, { userId: string; createdAt: number }>;
  /** sha256(token) -> password reset request */
  resetTokens?: Record<string, { userId: string; expires: number }>;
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
const PASSWORD_RESET_TTL_MS = 30 * 60_000;
export const MIN_PASSWORD_LENGTH = 8;
/** Passwords are numbers only, like a PIN. */
export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 12;
export const MAX_HINT_LENGTH = 100;

/** Returns an error message, or null when the number password is fine. */
export function checkPin(password: string): string | null {
  if (!/^\d+$/.test(password)) return "Your password can only have numbers (0-9).";
  if (password.length < MIN_PIN_LENGTH || password.length > MAX_PIN_LENGTH)
    return `Use ${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} numbers for your password.`;
  return null;
}

/** Returns the cleaned hint, or an error message. */
export function checkHint(hint: unknown, password: string): { hint: string } | { error: string } {
  const clean = typeof hint === "string" ? hint.replace(/\s+/g, " ").trim() : "";
  if (clean.length < 2) return { error: "Add a hint to help you remember your password." };
  if (clean.length > MAX_HINT_LENGTH) return { error: `Keep your hint under ${MAX_HINT_LENGTH} characters.` };
  if (clean.replace(/\D/g, "").includes(password)) return { error: "Your hint can't contain your password." };
  return { hint: clean };
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

function hashPassword(password: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt:${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

function passwordMatches(password: string, stored?: string) {
  if (!stored) return false;
  const [algorithm, salt, hash] = stored.split(":");
  if (algorithm !== "scrypt" || !/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(hash)) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  return crypto.timingSafeEqual(expected, actual);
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
  private data: AuthShape = { users: {}, sessions: {}, resetTokens: {} };
  private byContact = new Map<string, string>();
  /** passkey credential id -> user id */
  private byPasskey = new Map<string, string>();
  private pending = new Map<string, PendingCode>();
  private saving: Promise<void> | null = null;
  private dirty = false;
  private canSave = true;

  constructor(private persister: Persister<AuthShape>) {}

  async init() {
    const { data: raw, canSave } = await loadSafely(this.persister, "accounts");
    this.canSave = canSave;
    if (raw) this.data = { users: raw.users || {}, sessions: raw.sessions || {}, resetTokens: raw.resetTokens || {} };
    for (const u of Object.values(this.data.users)) {
      if (u.email) this.byContact.set(u.email, u.id);
      if (u.phone) this.byContact.set(u.phone, u.id);
      for (const k of u.passkeys || []) this.byPasskey.set(k.id, u.id);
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

  verifyCode(contact: Contact, code: unknown, ip: string): { ok: true; user: User; token: string; isNew: boolean } | { ok: false; error: string } {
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
    return this.completeVerification(contact, ip);
  }

  /** The person proved they own this email/number: find or create the account and start setup. */
  completeVerification(contact: Contact, ip: string) {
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
        createdIp: ip,
        lastSignInIp: ip,
        ...(contact.channel === "email" ? { email: contact.value } : { phone: contact.value }),
      };
      this.data.users[user.id] = user;
      this.byContact.set(contact.value, user.id);
    }
    user.lastSignInAt = now;
    user.lastSignInIp = ip;
    const token = this.createSession(user.id);
    return { ok: true as const, user, token, isNew };
  }

  // ---- Users and sessions --------------------------------------------

  login(email: string, password: string, ip: string) {
    const user = this.findByContact(email);
    if (!user || !passwordMatches(password, user.passwordHash)) return null;
    user.lastSignInAt = Date.now();
    user.lastSignInIp = ip;
    const token = this.createSession(user.id);
    this.save();
    return { user, token };
  }

  /** Creates an account straight away (no email code). Null if the email is taken. */
  register(email: string, password: string, hint: string, ip: string) {
    if (this.byContact.has(email)) return null;
    const now = Date.now();
    const user: User = {
      id: crypto.randomBytes(12).toString("base64url"),
      email,
      name: "",
      passwordHash: hashPassword(password),
      passwordHint: hint,
      createdAt: now,
      lastSignInAt: now,
      createdIp: ip,
      lastSignInIp: ip,
    };
    this.data.users[user.id] = user;
    this.byContact.set(email, user.id);
    const token = this.createSession(user.id);
    return { user, token };
  }

  /** Creates an account whose only way in is the passkey just made. Null if the email is taken. */
  registerWithPasskey(email: string, passkey: StoredPasskey, ip: string) {
    if (this.byContact.has(email) || this.byPasskey.has(passkey.id)) return null;
    const now = Date.now();
    const user: User = {
      id: crypto.randomBytes(12).toString("base64url"),
      email,
      name: "",
      passkeys: [passkey],
      createdAt: now,
      lastSignInAt: now,
      createdIp: ip,
      lastSignInIp: ip,
    };
    this.data.users[user.id] = user;
    this.byContact.set(email, user.id);
    this.byPasskey.set(passkey.id, user.id);
    const token = this.createSession(user.id);
    return { user, token };
  }

  /** Adds another passkey to an account (for example a second phone). */
  addPasskey(userId: string, passkey: StoredPasskey) {
    const user = this.data.users[userId];
    if (!user || this.byPasskey.has(passkey.id)) return null;
    user.passkeys = [...(user.passkeys || []), passkey].slice(-20);
    this.byPasskey.set(passkey.id, user.id);
    this.save();
    return user;
  }

  removePasskey(userId: string, passkeyId: string) {
    const user = this.data.users[userId];
    if (!user?.passkeys?.some((k) => k.id === passkeyId)) return null;
    // Never lock someone out: keep at least one way to sign in.
    if (user.passkeys.length === 1 && !user.passwordHash) return null;
    user.passkeys = user.passkeys.filter((k) => k.id !== passkeyId);
    this.byPasskey.delete(passkeyId);
    this.save();
    return user;
  }

  findByPasskey(credentialId: string) {
    const userId = this.byPasskey.get(credentialId);
    const user = userId ? this.data.users[userId] : undefined;
    const passkey = user?.passkeys?.find((k) => k.id === credentialId);
    return user && passkey ? { user, passkey } : null;
  }

  /** A passkey sign-in was verified: record it and start a session. */
  signInWithPasskey(userId: string, credentialId: string, counter: number, ip: string) {
    const user = this.data.users[userId];
    const passkey = user?.passkeys?.find((k) => k.id === credentialId);
    if (!user || !passkey) return null;
    passkey.counter = counter;
    passkey.lastUsedAt = Date.now();
    user.lastSignInAt = Date.now();
    user.lastSignInIp = ip;
    const token = this.createSession(user.id);
    return { user, token };
  }

  /** The saved hint for this email, or undefined when there is none. */
  hintFor(email: string) {
    return this.findByContact(email)?.passwordHint;
  }

  hasPassword(userId: string) {
    return !!this.data.users[userId]?.passwordHash;
  }

  setPassword(userId: string, password: string) {
    const user = this.data.users[userId];
    if (!user || user.passwordHash) return null;
    user.passwordHash = hashPassword(password);
    this.save();
    return user;
  }

  issuePasswordReset(email: string) {
    const user = this.findByContact(email);
    if (!user) return null;
    const resetTokens = this.data.resetTokens || (this.data.resetTokens = {});
    for (const [hash, entry] of Object.entries(resetTokens)) {
      if (entry.userId === user.id || entry.expires < Date.now()) delete resetTokens[hash];
    }
    const token = crypto.randomBytes(32).toString("hex");
    resetTokens[sha(token)] = { userId: user.id, expires: Date.now() + PASSWORD_RESET_TTL_MS };
    this.save();
    return token;
  }

  cancelPasswordReset(token: string) {
    delete this.data.resetTokens?.[sha(token)];
    this.save();
  }

  resetPassword(token: unknown, password: string, hint?: string): string | null {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    const resetTokens = this.data.resetTokens || {};
    const hash = sha(token);
    const reset = resetTokens[hash];
    if (!reset || reset.expires < Date.now()) {
      delete resetTokens[hash];
      this.save();
      return null;
    }
    const user = this.data.users[reset.userId];
    if (!user) return null;
    user.passwordHash = hashPassword(password);
    if (hint) user.passwordHint = hint;
    for (const [sessionHash, session] of Object.entries(this.data.sessions)) {
      if (session.userId === user.id) delete this.data.sessions[sessionHash];
    }
    delete resetTokens[hash];
    this.save();
    return user.id;
  }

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
