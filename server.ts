import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { Server, Socket } from "socket.io";
import path from "path";
import crypto from "crypto";
import { ChatStore, Conversation } from "./server/store";
import { registerPasskeyHandlers } from "./server/passkeys";
import { AuthStore, CODE_TTL_MS, MIN_PASSWORD_LENGTH, RESEND_AFTER_MS, User, checkHint, checkPin, parseContact } from "./server/auth";
import { makePersister } from "./server/persist";
import { describeProviders, sendCode, emailProvider, directEmailProvider, sendMasterApiCode, checkMasterApiCode, sendPasswordResetEmail } from "./server/notify";
import { SocialStore, DirectChat, Attachment, Post as SocialPost } from "./server/social";
import { makeFileStore, isFileId, isInlineType, attachmentKind } from "./server/files";

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.CHAT_DATA_FILE || path.join(process.cwd(), "data", "chat-store.json");
const AUTH_FILE = process.env.AUTH_DATA_FILE || path.join(process.cwd(), "data", "accounts.json");
const SOCIAL_FILE = process.env.SOCIAL_DATA_FILE || path.join(process.cwd(), "data", "social.json");
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(process.cwd(), "data", "uploads");
// MasterAPI accepts files up to 10 MB by default.
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB) || (process.env.MASTERAPI_URL && process.env.MASTERAPI_KEY ? 10 : 16);
const MAX_ABOUT = 140;
const MAX_LOCATION = 60;
const MAX_POST = 5000;
const MAX_TITLE = 120;
const MAX_TEXT = 4000;
const MAX_NAME = 40;
const MAX_ATTACHMENT_CHARS = 4_000_000; // ~3 MB file once base64 encoded

// If OWNER_PASSWORD is set on the host it is the owner password. Otherwise the
// owner creates one on the /admin page the first time they open it.
const envPassword = process.env.OWNER_PASSWORD || "";
const MIN_PASSWORD = 8;

let store: ChatStore;

function safeEqual(a: string, b: string) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanAttachment(value: unknown, kind: "image" | "audio") {
  if (typeof value !== "string") return undefined;
  if (!value.startsWith(`data:${kind}/`)) return undefined;
  if (value.length > MAX_ATTACHMENT_CHARS) return undefined;
  return value;
}

function isValidId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

function attachmentLabel(a?: Attachment) {
  if (!a) return "";
  return a.kind === "image" ? "📷 Photo" : a.kind === "audio" ? "🎙️ Voice note" : a.kind === "video" ? "🎬 Video" : `📄 ${a.name}`;
}
function summarize(convo: Conversation, onlineVisitors: Set<string>) {
  const last = convo.messages[convo.messages.length - 1];
  return {
    id: convo.id,
    visitorName: convo.visitorName,
    visitorEmail: convo.visitorEmail,
    visitorPhone: convo.visitorPhone,
    createdAt: convo.createdAt,
    lastMessageAt: convo.lastMessageAt,
    unreadForOwner: convo.unreadForOwner,
    visitorLastReadAt: convo.visitorLastReadAt || 0,
    lastSeenAt: convo.visitorLastSeenAt || convo.lastMessageAt,
    online: onlineVisitors.has(convo.id),
    lastMessage: last
      ? {
          from: last.from,
          text: last.text || (last.image ? "📷 Photo" : last.audio ? "🎙️ Voice note" : attachmentLabel(last.attachment)),
          timestamp: last.timestamp,
        }
      : null,
  };
}

/** Very small sliding-window limiter, keyed by anything (socket id, IP, …). */
function makeLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(key, recent);
    return recent.length <= limit;
  };
}

function publicUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, photo: user.photo };
}

async function startServer() {
  store = await new ChatStore(await makePersister("support", DATA_FILE), {
    ownerName: process.env.OWNER_NAME || "Support",
    welcomeMessage: process.env.WELCOME_MESSAGE || "Hi there! Send a message and I'll reply as soon as I can.",
  }).init();
  const auth = await new AuthStore(await makePersister("auth", AUTH_FILE)).init();
  console.log(`[signup] ${auth.userCount} account(s) loaded from ${auth.storage === "masterapi" ? "MasterAPI" : auth.storage === "mongodb" ? "MongoDB" : AUTH_FILE}.`);
  const providers = describeProviders();
  console.log(`[signup] Codes by email: ${providers.email}. Codes by SMS: ${providers.sms}.`);
  if (auth.storage === "file") console.log("[store] Tip: set MASTERAPI_URL + MASTERAPI_KEY (or MONGODB_URI) so data survives restarts on hosts with a temporary disk.");

  const social = await new SocialStore(await makePersister("social", SOCIAL_FILE)).init();
  const files = await makeFileStore(UPLOADS_DIR);
  console.log(`[files] Shared files: ${files.kind === "masterapi" ? "MasterAPI" : files.kind === "mongodb" ? "MongoDB" : UPLOADS_DIR}. Max ${MAX_FILE_MB} MB each.`);

  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" },
    // Notice dropped connections (phone locked, lost signal) within ~20s, so "online" stays true.
    pingInterval: 10_000,
    pingTimeout: 10_000,
    maxHttpBufferSize: 6e6,
  });

  const loginLimiter = makeLimiter(5, 60_000);
  const userLoginLimiter = makeLimiter(5, 60_000);
  // Number passwords are short, so also cap wrong guesses per account.
  const accountLoginLimiter = makeLimiter(10, 15 * 60_000);
  const registerLimiter = makeLimiter(10, 60 * 60_000);
  const hintLimiter = makeLimiter(10, 60 * 60_000);
  const passkeyLimiter = makeLimiter(30, 10 * 60_000);
  const messageLimiter = makeLimiter(20, 10_000);
  // Codes cost money (SMS) and can be abused, so limit them per device/IP.
  const codeIpLimiter = makeLimiter(10, 3_600_000);
  const verifyLimiter = makeLimiter(20, 10 * 60_000);
  const resetIpLimiter = makeLimiter(5, 60 * 60_000);
  const resetEmailLimiter = makeLimiter(3, 60 * 60_000);
  const uploadLimiter = makeLimiter(30, 60_000);
  const searchLimiter = makeLimiter(60, 60_000);

  // ---------------- Shared files (photos, voice notes, documents) ----------------

  app.post(
    "/api/upload",
    express.raw({ type: () => true, limit: `${MAX_FILE_MB}mb` }),
    async (req, res) => {
      const header = req.headers.authorization || "";
      const bearer = header.replace(/^Bearer\s+/i, "");
      // Signed-up users, or the owner (from the /admin inbox).
      const user = auth.userForToken(bearer) || (store.isOwnerToken(bearer) ? { id: "owner" } : null);
      if (!user) return res.status(401).json({ ok: false, error: "Please sign in again." });
      if (!uploadLimiter(user.id)) return res.status(429).json({ ok: false, error: "Too many files at once. Wait a minute." });
      const data = req.body as Buffer;
      if (!Buffer.isBuffer(data) || data.length === 0) return res.status(400).json({ ok: false, error: "The file is empty." });
      let name = "file";
      try {
        name = decodeURIComponent(String(req.headers["x-file-name"] || "file"));
      } catch {
        /* keep default */
      }
      name = name.replace(/[\\/\r\n"]/g, "_").slice(0, 120) || "file";
      const type = String(req.headers["content-type"] || "application/octet-stream").split(";")[0].trim().toLowerCase().slice(0, 100);
      try {
        const meta = await files.save({ name, type, size: data.length, ownerId: user.id }, data);
        res.json({ ok: true, id: meta.id, name: meta.name, size: meta.size, type: meta.type, url: `/files/${meta.id}` });
      } catch (err) {
        console.error("[files] Upload failed:", err);
        res.status(500).json({ ok: false, error: "Could not save the file." });
      }
    },
  );

  app.get("/files/:id", async (req, res) => {
    const found = await files.open(req.params.id).catch(() => null);
    if (!found) return res.status(404).send("Not found");
    const { meta, stream } = found;
    const inline = isInlineType(meta.type);
    res.setHeader("Content-Type", inline ? meta.type : "application/octet-stream");
    res.setHeader("Content-Length", String(meta.size));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    );
    stream.on("error", () => res.end());
    stream.pipe(res);
  });

  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === "entity.too.large") return res.status(413).json({ ok: false, error: `Files can be up to ${MAX_FILE_MB} MB.` });
    next(err);
  });

  async function attachmentFrom(fileId: unknown): Promise<Attachment | undefined | null> {
    if (fileId === undefined || fileId === null || fileId === "") return undefined;
    if (!isFileId(fileId)) return null;
    const meta = await files.meta(fileId).catch(() => null);
    if (!meta) return null;
    return { kind: attachmentKind(meta.type), url: `/files/${meta.id}`, name: meta.name, size: meta.size, type: meta.type };
  }

  // ---------------- People, presence, chats ----------------

  // userId -> ids of sockets where the app is open and in front. Someone is
  // "online" while at least one of their tabs or phones is actively showing the app.
  const activeSockets = new Map<string, Set<string>>();
  const isOnline = (id: string) => (activeSockets.get(id)?.size || 0) > 0;
  /** Marks one socket active or not; tells everyone when the person goes online or offline. */
  function setActive(userId: string, socketId: string, active: boolean) {
    const was = isOnline(userId);
    const set = activeSockets.get(userId) || new Set<string>();
    if (active) set.add(socketId);
    else set.delete(socketId);
    if (set.size) activeSockets.set(userId, set);
    else activeSockets.delete(userId);
    const now = isOnline(userId);
    if (was && !now) auth.touchLastSeen(userId);
    if (was !== now) broadcastPresence(userId);
  }

  function profileFor(user: User, viewerId: string) {
    const counts = social.counts(user.id);
    return {
      id: user.id,
      name: user.name,
      about: user.about || "",
      photo: user.photo,
      location: user.location || "",
      online: isOnline(user.id),
      lastSeenAt: user.lastSeenAt || user.lastSignInAt,
      followers: counts.followers,
      following: counts.following,
      isFollowing: social.isFollowing(viewerId, user.id),
      followsYou: social.isFollowing(user.id, viewerId),
      isMe: user.id === viewerId,
    };
  }

  function chatSummary(chat: DirectChat, meId: string) {
    const otherId = chat.members[0] === meId ? chat.members[1] : chat.members[0];
    const other = auth.getUser(otherId);
    const last = chat.messages[chat.messages.length - 1];
    const myRead = chat.readAt[meId] || 0;
    return {
      id: chat.id,
      user: other ? profileFor(other, meId) : { id: otherId, name: "Deleted account", about: "", online: false, lastSeenAt: 0 },
      lastMessageAt: chat.lastMessageAt,
      otherReadAt: chat.readAt[otherId] || 0,
      unread: chat.messages.filter((m) => m.from !== meId && m.timestamp > myRead).length,
      lastMessage: last
        ? {
            from: last.from,
            text: last.text || attachmentLabel(last.attachment),
            timestamp: last.timestamp,
          }
        : null,
    };
  }



  function postView(post: SocialPost) {
    const author = auth.getUser(post.userId);
    const topic = post.topic ? social.getTopic(post.topic) : undefined;
    return { ...post, authorName: author?.name || "Deleted account", authorPhoto: author?.photo, topicName: topic?.name };
  }

  function broadcastPresence(userId: string) {
    const user = auth.getUser(userId);
    io.emit("presence", { userId, online: isOnline(userId), lastSeenAt: user?.lastSeenAt || 0 });
  }

  // conversationId -> number of open visitor sockets
  const visitorSockets = new Map<string, number>();
  const onlineVisitors = () => new Set(visitorSockets.keys());
  const ownerOnline = () => (io.sockets.adapter.rooms.get("owner")?.size || 0) > 0;

  const needsSetup = () => !envPassword && !store.hasOwnerPassword();
  const checkPassword = (password: string) =>
    envPassword ? safeEqual(password, envPassword) : store.verifyOwnerPassword(password);
  const publicSettings = () => ({
    ...store.settings,
    appName: process.env.APP_NAME || "Chat",
    ownerOnline: ownerOnline(),
    ownerLastSeenAt: store.ownerLastSeenAt,
    needsSetup: needsSetup(),
    passwordFromHost: !!envPassword,
  });

  function pushConversationToOwner(convo: Conversation) {
    io.to("owner").emit("owner:conversation", summarize(convo, onlineVisitors()));
  }

  function broadcastOwnerStatus() {
    const online = ownerOnline();
    if (!online) store.touchOwnerLastSeen();
    io.emit("owner:status", { online, lastSeenAt: store.ownerLastSeenAt });
  }

  function getIp(socket: Socket) {
    const header = socket.handshake.headers["x-forwarded-for"];
    return (Array.isArray(header) ? header[0] : header?.split(",")[0])?.trim() || socket.handshake.address;
  }

  io.on("connection", (socket) => {
    const ip = getIp(socket);
    let role: "none" | "visitor" | "owner" = "none";
    let visitorId: string | null = null;
    let ownerToken: string | null = null;
    let sessionToken: string | null = null;
    // Set once a signed-up user opens the app (user:hello).
    let meId: string | null = null;
    const me = () => (meId && auth.userForToken(sessionToken) ? auth.getUser(meId) : null);

    socket.emit("settings", publicSettings());

    // ---------------- Owner ----------------

    function becomeOwner(token: string) {
      role = "owner";
      ownerToken = token;
      const wasOnline = ownerOnline();
      socket.join("owner");
      if (!wasOnline) broadcastOwnerStatus();
      const online = onlineVisitors();
      return {
        ok: true,
        token,
        settings: publicSettings(),
        conversations: store.listConversations().map((c) => summarize(c, online)),
      };
    }

    socket.on("owner:login", (data: { password?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!loginLimiter(ip)) return ack({ ok: false, error: "Too many attempts. Wait a minute and try again." });
      const password = typeof data?.password === "string" ? data.password : "";
      if (needsSetup()) return ack({ ok: false, error: "Create your password first.", needsSetup: true });
      if (!password || !checkPassword(password)) {
        return ack({ ok: false, error: "That password is not right." });
      }
      ack(becomeOwner(store.createOwnerToken()));
    });

    socket.on("owner:setup", (data: { password?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!needsSetup()) return ack({ ok: false, error: "A password already exists. Sign in instead." });
      const password = typeof data?.password === "string" ? data.password : "";
      if (password.length < MIN_PASSWORD) return ack({ ok: false, error: `Use at least ${MIN_PASSWORD} characters.` });
      store.setOwnerPassword(password);
      console.log("[chat] Owner password created.");
      io.emit("settings", publicSettings());
      ack(becomeOwner(store.createOwnerToken()));
    });

    socket.on("owner:change-password", (data: { current?: unknown; next?: unknown }, ack?: Function) => {
      if (typeof ack !== "function" || role !== "owner") return;
      if (envPassword) return ack({ ok: false, error: "Your password is set on your host (OWNER_PASSWORD). Change it there." });
      if (!loginLimiter(ip)) return ack({ ok: false, error: "Too many attempts. Wait a minute and try again." });
      const current = typeof data?.current === "string" ? data.current : "";
      const next = typeof data?.next === "string" ? data.next : "";
      if (!checkPassword(current)) return ack({ ok: false, error: "Your current password is not right." });
      if (next.length < MIN_PASSWORD) return ack({ ok: false, error: `Use at least ${MIN_PASSWORD} characters.` });
      store.setOwnerPassword(next);
      ack(becomeOwner(store.createOwnerToken()));
    });

    socket.on("owner:resume", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!store.isOwnerToken(data?.token)) return ack({ ok: false, error: "Session expired. Sign in again." });
      ack(becomeOwner(data.token as string));
    });

    socket.on("owner:logout", () => {
      if (role !== "owner" || !ownerToken) return;
      store.revokeOwnerToken(ownerToken);
      socket.leave("owner");
      role = "none";
      ownerToken = null;
      broadcastOwnerStatus();
    });

    socket.on("owner:open", (data: { conversationId?: unknown }, ack?: Function) => {
      if (role !== "owner" || typeof ack !== "function" || !isValidId(data?.conversationId)) return;
      const convo = store.markReadByOwner(data.conversationId);
      if (!convo) return ack({ ok: false });
      ack({ ok: true, messages: convo.messages });
      pushConversationToOwner(convo);
      io.to(`visitor:${convo.id}`).emit("visitor:seen", { at: convo.ownerLastReadAt });
    });

    socket.on("owner:delete", (data: { conversationId?: unknown }) => {
      if (role !== "owner" || !isValidId(data?.conversationId)) return;
      store.deleteConversation(data.conversationId);
      io.to("owner").emit("owner:deleted", { conversationId: data.conversationId });
    });

    socket.on("owner:settings", (data: { ownerName?: unknown; welcomeMessage?: unknown }, ack?: Function) => {
      if (role !== "owner") return;
      const patch: Record<string, string> = {};
      const name = cleanText(data?.ownerName, MAX_NAME);
      const welcome = cleanText(data?.welcomeMessage, 500);
      if (name) patch.ownerName = name;
      if (welcome) patch.welcomeMessage = welcome;
      store.updateSettings(patch);
      io.emit("settings", publicSettings());
      if (typeof ack === "function") ack({ ok: true, settings: publicSettings() });
    });

    // ---------------- Sign up with a one-time email code ----------------

    socket.on("auth:start", async (data: { contact?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const contact = parseContact(data?.contact);
      if (!contact) return ack({ ok: false, error: "Enter a valid email address, like you@example.com." });
      // Sign-up is by email (one account per email). Phone sign-up can be switched back on.
      if (contact.channel === "sms" && process.env.ALLOW_PHONE_SIGNUP !== "true")
        return ack({ ok: false, error: "Please sign up with your email address." });
      const issued = auth.issueCode(contact);
      if (!issued.ok) return ack(issued);
      if (!codeIpLimiter(ip)) {
        auth.cancelCode(contact);
        return ack({ ok: false, error: "Too many codes asked from this device. Try again later." });
      }
      try {
        let delivery: "sent";
        if (contact.channel === "email" && emailProvider() === "masterapi") {
          const sent = await sendMasterApiCode(contact.value);
          if (!sent) throw new Error("MasterAPI email delivery is unavailable");
          auth.markExternal(contact);
          delivery = "sent";
        } else {
          delivery = await sendCode(contact.channel, contact.value, issued.code);
        }
        ack({
          ok: true,
          channel: contact.channel,
          destination: contact.value,
          delivery,
          expiresInMs: CODE_TTL_MS,
          resendInMs: RESEND_AFTER_MS,
        });
      } catch (err) {
        console.error("[signup] Could not send verification code:", err);
        auth.cancelCode(contact);
        ack({
          ok: false,
          error:
            "We couldn't send the verification code right now. Please try again later.",
        });
      }
    });

    socket.on("auth:verify", async (data: { contact?: unknown; code?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!verifyLimiter(ip)) return ack({ ok: false, error: "Too many tries. Wait a few minutes." });
      const contact = parseContact(data?.contact);
      if (!contact) return ack({ ok: false, error: "Start again with your email or number." });
      let res: ReturnType<typeof auth.verifyCode>;
      if (auth.isExternal(contact)) {
        // MasterAPI sent this code, so MasterAPI checks it.
        const code = typeof data?.code === "string" ? data.code.replace(/\D/g, "") : "";
        if (!auth.noteExternalTry(contact)) return ack({ ok: false, error: "Too many wrong tries. Ask for a new code." });
        try {
          const check = await checkMasterApiCode(contact.value, code);
          res = check.valid ? auth.completeVerification(contact, ip) : { ok: false, error: check.reason === "Wrong code" ? "That code is not right." : check.reason || "That code is not right." };
        } catch (err) {
          console.error("[signup] MasterAPI could not check the code:", err);
          return ack({ ok: false, error: "We couldn't check the code just now. Try again in a moment." });
        }
      } else {
        res = auth.verifyCode(contact, data?.code, ip);
      }
      if (!res.ok) return ack(res);
      if (auth.hasPassword(res.user.id)) {
        auth.revokeToken(res.token);
        return ack({ ok: false, error: "This account already has a password. Sign in or use Forgot password." });
      }
      console.log(`[signup] Verified email: ${contact.value}`);
      ack({
        ok: true,
        token: res.token,
        user: publicUser(res.user),
        needsName: !res.user.name,
        needsPassword: !auth.hasPassword(res.user.id),
      });
    });

    // Sign up straight away: email + number password + hint. No email is sent.
    socket.on("auth:register", (data: { email?: unknown; password?: unknown; hint?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const contact = parseContact(data?.email);
      if (!contact || contact.channel !== "email") return ack({ ok: false, error: "Enter a valid email address, like you@example.com." });
      const password = typeof data?.password === "string" ? data.password : "";
      const pinError = checkPin(password);
      if (pinError) return ack({ ok: false, error: pinError });
      const hint = checkHint(data?.hint, password);
      if ("error" in hint) return ack({ ok: false, error: hint.error });
      if (!registerLimiter(ip)) return ack({ ok: false, error: "Too many new accounts from this device. Try again later." });
      const result = auth.register(contact.value, password, hint.hint, ip);
      if (!result) return ack({ ok: false, error: "An account with this email already exists. Sign in, or tap Forgot password to see your hint." });
      console.log(`[signup] New account: ${contact.value}`);
      ack({ ok: true, token: result.token, user: publicUser(result.user), needsName: true });
    });

    // Forgot password: show the hint the person saved when they signed up.
    socket.on("auth:hint", (data: { email?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const contact = parseContact(data?.email);
      if (!contact || contact.channel !== "email") return ack({ ok: false, error: "Enter a valid email address." });
      if (!hintLimiter(ip)) return ack({ ok: false, error: "Too many hint requests. Try again later." });
      const hint = auth.hintFor(contact.value);
      ack({ ok: true, hint: hint || null, canEmailReset: !!directEmailProvider() && !!process.env.APP_URL });
    });

    registerPasskeyHandlers(socket, {
      auth,
      ip,
      appName: () => process.env.APP_NAME || "Chat",
      limit: passkeyLimiter,
      publicUser,
      passkeyList: (user) =>
        (user.passkeys || []).map((k) => ({ id: k.id, label: k.label || "Passkey", createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })),
    });

    socket.on("auth:login", (data: { email?: unknown; password?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!userLoginLimiter(ip)) return ack({ ok: false, error: "Too many sign-in attempts. Wait a minute and try again." });
      const contact = parseContact(data?.email);
      const password = typeof data?.password === "string" ? data.password : "";
      if (!contact || contact.channel !== "email" || !password) return ack({ ok: false, error: "Email or password is incorrect." });
      if (!accountLoginLimiter(contact.value))
        return ack({ ok: false, error: "Too many sign-in attempts for this account. Wait 15 minutes, or tap Forgot password to see your hint." });
      const result = auth.login(contact.value, password, ip);
      if (!result) return ack({ ok: false, error: "Email or password is incorrect." });
      ack({ ok: true, token: result.token, user: publicUser(result.user), needsName: !result.user.name });
    });

    socket.on("auth:set-password", (data: { token?: unknown; password?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      const password = typeof data?.password === "string" ? data.password : "";
      if (!user) return ack({ ok: false, error: "Please verify your email again." });
      if (password.length < MIN_PASSWORD_LENGTH || password.length > 128)
        return ack({ ok: false, error: `Use a password between ${MIN_PASSWORD_LENGTH} and 128 characters.` });
      const updated = auth.setPassword(user.id, password);
      if (!updated) return ack({ ok: false, error: "A password is already set. Use forgot password to change it." });
      ack({ ok: true, user: publicUser(updated), needsName: !updated.name });
    });

    socket.on("auth:forgot", async (data: { email?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const contact = parseContact(data?.email);
      if (!contact || contact.channel !== "email") return ack({ ok: false, error: "Enter a valid email address." });
      if (!resetIpLimiter(ip) || !resetEmailLimiter(contact.value))
        return ack({ ok: false, error: "Too many reset requests. Try again later." });
      const token = auth.issuePasswordReset(contact.value);
      if (!token) return ack({ ok: true, message: "If an account exists for that email, a reset link will be sent." });
      try {
        const baseUrl = process.env.APP_URL;
        if (!baseUrl) throw new Error("APP_URL must be configured to send password reset links");
        const resetUrl = new URL("/", baseUrl);
        resetUrl.searchParams.set("reset", token);
        await sendPasswordResetEmail(contact.value, resetUrl.toString());
        ack({ ok: true, message: "If an account exists for that email, a reset link will be sent." });
      } catch (err) {
        auth.cancelPasswordReset(token);
        console.error("[auth] Could not send password reset email:", err);
        ack({ ok: false, error: "We couldn't send a reset email right now. Please try again later." });
      }
    });

    socket.on("auth:reset-password", (data: { token?: unknown; password?: unknown; hint?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const password = typeof data?.password === "string" ? data.password : "";
      const pinError = checkPin(password);
      if (pinError) return ack({ ok: false, error: pinError });
      const hint = checkHint(data?.hint, password);
      if ("error" in hint) return ack({ ok: false, error: hint.error });
      const userId = auth.resetPassword(data?.token, password, hint.hint);
      if (!userId) return ack({ ok: false, error: "This reset link has expired or was already used. Request a new one." });
      ack({ ok: true });
      io.in(`user:${userId}`).disconnectSockets(true);
    });

    socket.on("auth:resume", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again." });
      ack({ ok: true, user: publicUser(user), needsName: !user.name });
    });

    /** A profile photo must be an image this user uploaded. */
    async function photoFor(userId: string, photoId: unknown): Promise<string | null | undefined | false> {
      if (photoId === undefined) return undefined; // unchanged
      if (photoId === null || photoId === "") return null; // removed
      if (!isFileId(photoId)) return false;
      const meta = await files.meta(photoId).catch(() => null);
      if (!meta || meta.ownerId !== userId || !meta.type.startsWith("image/")) return false;
      return meta.id;
    }

    // Finishes sign-up: name (required), and optional photo, about and location.
    socket.on("auth:profile", async (data: { token?: unknown; name?: unknown; about?: unknown; location?: unknown; photoId?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again." });
      const name = cleanText(data?.name, MAX_NAME);
      if (!name) return ack({ ok: false, error: "Please enter your name." });
      const photo = await photoFor(user.id, data?.photoId);
      if (photo === false) return ack({ ok: false, error: "That photo couldn't be used. Try another one." });
      auth.updateProfile(user.id, {
        name,
        about: typeof data?.about === "string" ? cleanText(data.about, MAX_ABOUT) : undefined,
        location: typeof data?.location === "string" ? cleanText(data.location, MAX_LOCATION) : undefined,
        photo,
      });
      const convo = store.getConversation(user.id);
      if (convo) {
        store.upsertConversation(user.id, name, user.email, user.phone);
        pushConversationToOwner(convo);
      }
      ack({ ok: true, user: publicUser(user) });
    });

    socket.on("auth:logout", (data: { token?: unknown }) => {
      auth.revokeToken(data?.token);
    });

    // ---------------- The app for signed-up users ----------------

    // The app went to the background (or came back): only an app in front counts as online.
    socket.on("presence:active", (data: { active?: unknown }) => {
      if (meId) setActive(meId, socket.id, !!data?.active);
    });

    socket.on("user:hello", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again.", signedOut: true });
      if (!user.name) return ack({ ok: false, error: "Please choose your name first.", needsName: true });
      sessionToken = data.token as string;
      if (meId !== user.id) {
        meId = user.id;
        socket.join(`user:${user.id}`);
      }
      setActive(user.id, socket.id, (data as { active?: unknown })?.active !== false);
      ack({
        ok: true,
        me: { ...profileFor(user, user.id), email: user.email, phone: user.phone },
        followingIds: social.followingOf(user.id),
        chats: social.chatsFor(user.id).map((c) => chatSummary(c, user.id)),
        settings: publicSettings(),
      });
    });

    socket.on("me:update", async (data: { name?: unknown; about?: unknown; location?: unknown; photoId?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function") return;
      const name = cleanText(data?.name, MAX_NAME);
      const photo = await photoFor(user.id, data?.photoId);
      if (photo === false) return ack({ ok: false, error: "That photo couldn't be used. Try another one." });
      auth.updateProfile(user.id, {
        name: name || undefined,
        about: typeof data?.about === "string" ? cleanText(data.about, MAX_ABOUT) : undefined,
        location: typeof data?.location === "string" ? cleanText(data.location, MAX_LOCATION) : undefined,
        photo,
      });
      if (name) store.getConversation(user.id) && store.upsertConversation(user.id, name, user.email, user.phone);
      ack({ ok: true, me: { ...profileFor(user, user.id), email: user.email, phone: user.phone } });
    });

    socket.on("users:search", (data: { q?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function") return;
      if (!searchLimiter(user.id)) return ack({ ok: false, error: "Searching too fast. Wait a moment." });
      const q = typeof data?.q === "string" ? data.q.slice(0, 80) : "";
      ack({ ok: true, users: auth.search(q, user.id).map((u) => profileFor(u, user.id)) });
    });

    socket.on("user:get", (data: { userId?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function" || typeof data?.userId !== "string") return;
      const target = auth.getUser(data.userId);
      if (!target || !target.name) return ack({ ok: false, error: "This account doesn't exist anymore." });
      ack({ ok: true, user: profileFor(target, user.id), posts: social.postsBy(target.id).map(postView) });
    });

    socket.on("user:connections", (data: { userId?: unknown; which?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function" || typeof data?.userId !== "string") return;
      const ids = data.which === "following" ? social.followingOf(data.userId) : social.followerIds(data.userId);
      const users = ids.map((id) => auth.getUser(id)).filter((u): u is User => !!u && !!u.name);
      ack({ ok: true, users: users.map((u) => profileFor(u, user.id)) });
    });

    socket.on("follow:set", (data: { userId?: unknown; follow?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function" || typeof data?.userId !== "string") return;
      const target = auth.getUser(data.userId);
      if (!target || target.id === user.id) return ack({ ok: false, error: "You can't follow this account." });
      const follow = !!data.follow;
      const was = social.isFollowing(user.id, target.id);
      social.setFollow(user.id, target.id, follow);
      if (follow && !was) io.to(`user:${target.id}`).emit("follow:new", { user: profileFor(user, target.id) });
      io.to(`user:${target.id}`).emit("me:counts", social.counts(target.id));
      ack({ ok: true, user: profileFor(target, user.id), me: social.counts(user.id) });
    });

    socket.on("dm:open", (data: { userId?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function" || typeof data?.userId !== "string") return;
      const other = auth.getUser(data.userId);
      if (!other || other.id === user.id) return ack({ ok: false, error: "This account doesn't exist anymore." });
      const chat = social.markRead(user.id, other.id);
      if (chat) io.to(`user:${other.id}`).emit("dm:read", { chatId: chat.id, userId: user.id, at: chat.readAt[user.id] });
      ack({
        ok: true,
        user: profileFor(other, user.id),
        messages: chat?.messages || [],
        otherReadAt: chat?.readAt[other.id] || 0,
      });
    });

    socket.on("dm:read", (data: { userId?: unknown }) => {
      const user = me();
      if (!user || typeof data?.userId !== "string") return;
      const chat = social.markRead(user.id, data.userId);
      if (chat) io.to(`user:${data.userId}`).emit("dm:read", { chatId: chat.id, userId: user.id, at: chat.readAt[user.id] });
    });

    socket.on("dm:send", async (data: { userId?: unknown; text?: unknown; fileId?: unknown }, ack?: Function) => {
      const reply = (res: object) => typeof ack === "function" && ack(res);
      const user = me();
      if (!user) return reply({ ok: false, error: "Please sign in again." });
      if (!messageLimiter(socket.id)) return reply({ ok: false, error: "You're sending messages too quickly." });
      if (typeof data?.userId !== "string") return reply({ ok: false, error: "Pick someone to chat with." });
      const other = auth.getUser(data.userId);
      if (!other || other.id === user.id) return reply({ ok: false, error: "This account doesn't exist anymore." });
      const text = cleanText(data?.text, MAX_TEXT);
      const attachment = await attachmentFrom(data?.fileId);
      if (attachment === null) return reply({ ok: false, error: "That file is no longer available." });
      if (!text && !attachment) return reply({ ok: false, error: "Empty message." });
      const { chat, msg } = social.addMessage(user.id, other.id, { text, attachment });
      io.to(`user:${other.id}`).emit("dm:new", { message: msg, chat: chatSummary(chat, other.id) });
      socket.to(`user:${user.id}`).emit("dm:new", { message: msg, chat: chatSummary(chat, user.id) });
      reply({ ok: true, message: msg, chat: chatSummary(chat, user.id) });
    });

    socket.on("dm:typing", (data: { userId?: unknown; isTyping?: unknown; kind?: unknown }) => {
      const user = me();
      if (!user || typeof data?.userId !== "string") return;
      const kind = data.kind === "recording" ? "recording" : "typing";
      io.to(`user:${data.userId}`).emit("dm:typing", { userId: user.id, isTyping: !!data.isTyping, kind });
    });

    socket.on("feed:get", (data: { mode?: unknown; topic?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function") return;
      const mode = data?.mode === "all" || data?.mode === "topic" ? data.mode : "following";
      const topic = typeof data?.topic === "string" ? data.topic : undefined;
      ack({ ok: true, posts: social.feedFor(user.id, mode, topic).map(postView) });
    });

    socket.on("topics:list", (_data: unknown, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function") return;
      ack({ ok: true, topics: social.topicsFor(user.id) });
    });

    socket.on("topic:create", (data: { name?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function") return;
      const name = cleanText(data?.name, 30).replace(/\s+/g, " ");
      if (name.length < 2) return ack({ ok: false, error: "Give the topic a name (at least 2 letters)." });
      const topic = social.createTopic(name, user.id);
      if (!topic) return ack({ ok: false, error: "Use letters or numbers in the topic name." });
      io.emit("topics:changed");
      ack({ ok: true, topic, topics: social.topicsFor(user.id) });
    });

    socket.on("topic:follow", (data: { slug?: unknown; follow?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof ack !== "function" || typeof data?.slug !== "string" || !social.getTopic(data.slug)) return;
      social.setTopicFollow(user.id, data.slug, !!data.follow);
      ack({ ok: true, topics: social.topicsFor(user.id) });
    });

    socket.on("post:create", async (data: { title?: unknown; text?: unknown; fileId?: unknown; topic?: unknown }, ack?: Function) => {
      const reply = (res: object) => typeof ack === "function" && ack(res);
      const user = me();
      if (!user) return reply({ ok: false, error: "Please sign in again." });
      if (!messageLimiter(socket.id)) return reply({ ok: false, error: "Slow down a little." });
      const text = cleanText(data?.text, MAX_POST);
      const attachment = await attachmentFrom(data?.fileId);
      if (attachment === null) return reply({ ok: false, error: "That file is no longer available." });
      if (attachment && attachment.kind !== "image") return reply({ ok: false, error: "Posts can have a photo." });
      const title = cleanText(data?.title, MAX_TITLE);
      const topic = typeof data?.topic === "string" && social.getTopic(data.topic) ? data.topic : undefined;
      if (!text && !title && !attachment) return reply({ ok: false, error: "Write something or add a photo." });
      const post = postView(social.addPost(user.id, { title, text, topic, attachment }));
      // Posts are public: every open app decides if it belongs in the feed it shows.
      io.emit("post:new", post);
      reply({ ok: true, post });
    });

    socket.on("post:delete", (data: { postId?: unknown }, ack?: Function) => {
      const user = me();
      if (!user || typeof data?.postId !== "string") return;
      const ok = social.deletePost(user.id, data.postId);
      if (ok) io.emit("post:deleted", { postId: data.postId });
      if (typeof ack === "function") ack({ ok });
    });

    // ---------------- Support chat with the site owner ----------------

    socket.on("visitor:hello", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again.", signedOut: true });
      if (!user.name) return ack({ ok: false, error: "Please choose your name first.", needsName: true });

      if (visitorId && visitorId !== user.id) return ack({ ok: false, error: "Already signed in." });
      sessionToken = data.token as string;
      socket.join(`user:${user.id}`);
      const isNew = !store.getConversation(user.id);
      const convo = store.upsertConversation(user.id, user.name, user.email, user.phone);

      if (!visitorId) {
        visitorId = convo.id;
        role = "visitor";
        socket.join(`visitor:${convo.id}`);
        visitorSockets.set(convo.id, (visitorSockets.get(convo.id) || 0) + 1);
      }

      ack({
        ok: true,
        messages: convo.messages,
        ownerLastReadAt: convo.ownerLastReadAt,
        settings: publicSettings(),
        user: publicUser(user),
      });
      if (isNew || convo.messages.length > 0) pushConversationToOwner(convo);
    });

    socket.on("visitor:read", () => {
      if (role !== "visitor" || !visitorId) return;
      const convo = store.markReadByVisitor(visitorId);
      if (convo) pushConversationToOwner(convo);
    });

    // ---------------- Shared ----------------

    socket.on("message:send", async (data: { conversationId?: unknown; text?: unknown; image?: unknown; audio?: unknown; fileId?: unknown }, ack?: Function) => {
      const reply = (res: object) => typeof ack === "function" && ack(res);
      if (!messageLimiter(socket.id)) return reply({ ok: false, error: "You're sending messages too quickly." });

      if (role === "visitor" && !auth.userForToken(sessionToken)) return reply({ ok: false, error: "Please sign in again." });
      const conversationId = role === "visitor" ? visitorId : role === "owner" ? data?.conversationId : null;
      if (!isValidId(conversationId)) return reply({ ok: false, error: "Not connected to a conversation." });

      const text = cleanText(data?.text, MAX_TEXT);
      const image = cleanAttachment(data?.image, "image");
      const audio = cleanAttachment(data?.audio, "audio");
      const attachment = await attachmentFrom(data?.fileId);
      if (attachment === null) return reply({ ok: false, error: "That file is no longer available." });
      if (!text && !image && !audio && !attachment) return reply({ ok: false, error: "Empty message." });

      const msg = store.addMessage(conversationId, role === "owner" ? "owner" : "visitor", { text, image, audio, attachment });
      if (!msg) return reply({ ok: false, error: "Conversation not found." });

      io.to(`visitor:${conversationId}`).emit("message:new", msg);
      io.to("owner").emit("message:new", msg);
      pushConversationToOwner(store.getConversation(conversationId)!);
      reply({ ok: true, message: msg });
    });

    socket.on("typing", (data: { conversationId?: unknown; isTyping?: unknown }) => {
      const isTyping = !!data?.isTyping;
      if (role === "visitor" && visitorId) {
        socket.to("owner").emit("typing", { conversationId: visitorId, from: "visitor", isTyping });
      } else if (role === "owner" && isValidId(data?.conversationId)) {
        io.to(`visitor:${data.conversationId}`).emit("typing", { conversationId: data.conversationId, from: "owner", isTyping });
      }
    });

    socket.on("disconnect", () => {
      if (meId) setActive(meId, socket.id, false);
      if (role === "visitor" && visitorId) {
        const left = (visitorSockets.get(visitorId) || 1) - 1;
        if (left <= 0) {
          visitorSockets.delete(visitorId);
          store.touchVisitorLastSeen(visitorId);
        } else visitorSockets.set(visitorId, left);
        const convo = store.getConversation(visitorId);
        if (convo) pushConversationToOwner(convo);
      }
      if (role === "owner") broadcastOwnerStatus();
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Owner inbox: http://localhost:${PORT}/admin`);
    if (needsSetup()) console.log("[chat] No owner password yet: open /admin to create one.");
  });
}

startServer();
