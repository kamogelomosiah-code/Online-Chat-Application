import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { Server, Socket } from "socket.io";
import path from "path";
import crypto from "crypto";
import { ChatStore, Conversation } from "./server/store";
import { AuthStore, CODE_TTL_MS, RESEND_AFTER_MS, User, parseContact } from "./server/auth";
import { makePersister } from "./server/persist";
import { describeProviders, sendCode } from "./server/notify";

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.CHAT_DATA_FILE || path.join(process.cwd(), "data", "chat-store.json");
const AUTH_FILE = process.env.AUTH_DATA_FILE || path.join(process.cwd(), "data", "accounts.json");
// Testing only: show the sign-up code on screen when no email/SMS service is set up.
const SHOW_CODES_ON_SCREEN = process.env.SHOW_CODES_ON_SCREEN === "true";

const MAX_TEXT = 4000;
const MAX_NAME = 40;
const MAX_ATTACHMENT_CHARS = 4_000_000; // ~3 MB file once base64 encoded

// If OWNER_PASSWORD is set on the host it is the owner password. Otherwise the
// owner creates one on the /admin page the first time they open it.
const envPassword = process.env.OWNER_PASSWORD || "";
const MIN_PASSWORD = 8;

const store = new ChatStore(DATA_FILE, {
  ownerName: process.env.OWNER_NAME || "Support",
  welcomeMessage: process.env.WELCOME_MESSAGE || "Hi there! Send a message and I'll reply as soon as I can.",
});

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
          text: last.text || (last.image ? "📷 Photo" : last.audio ? "🎙️ Voice note" : ""),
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
  return { id: user.id, name: user.name, email: user.email, phone: user.phone };
}

async function startServer() {
  const auth = await new AuthStore(await makePersister("auth", AUTH_FILE)).init();
  console.log(`[signup] ${auth.userCount} account(s) loaded from ${auth.storage === "mongodb" ? "MongoDB" : AUTH_FILE}.`);
  const providers = describeProviders();
  console.log(`[signup] Codes by email: ${providers.email}. Codes by SMS: ${providers.sms}.`);
  if (auth.storage === "file") console.log("[signup] Tip: set MONGODB_URI so accounts survive restarts on hosts with a temporary disk.");

  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" },
    maxHttpBufferSize: 6e6,
  });

  const loginLimiter = makeLimiter(5, 60_000);
  const messageLimiter = makeLimiter(20, 10_000);
  // Codes cost money (SMS) and can be abused, so limit them per device/IP.
  const codeIpLimiter = makeLimiter(10, 3_600_000);
  const verifyLimiter = makeLimiter(20, 10 * 60_000);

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

    // ---------------- Sign up / sign in with a one-time code ----------------

    socket.on("auth:start", async (data: { contact?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const contact = parseContact(data?.contact);
      if (!contact) return ack({ ok: false, error: "Enter a valid email address or mobile number." });
      const issued = auth.issueCode(contact);
      if (!issued.ok) return ack(issued);
      if (!codeIpLimiter(ip)) {
        auth.cancelCode(contact);
        return ack({ ok: false, error: "Too many codes asked from this device. Try again later." });
      }
      try {
        const delivery = await sendCode(contact.channel, contact.value, issued.code);
        ack({
          ok: true,
          channel: contact.channel,
          destination: contact.value,
          delivery,
          expiresInMs: CODE_TTL_MS,
          resendInMs: RESEND_AFTER_MS,
          ...(delivery === "logged" && SHOW_CODES_ON_SCREEN ? { testCode: issued.code } : {}),
        });
      } catch (err) {
        console.error(`[signup] Could not send code to ${contact.value}:`, err);
        auth.cancelCode(contact);
        ack({
          ok: false,
          error:
            contact.channel === "email"
              ? "We couldn't send the email. Check the address and try again."
              : "We couldn't send the SMS. Check the number and try again.",
        });
      }
    });

    socket.on("auth:verify", (data: { contact?: unknown; code?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!verifyLimiter(ip)) return ack({ ok: false, error: "Too many tries. Wait a few minutes." });
      const contact = parseContact(data?.contact);
      if (!contact) return ack({ ok: false, error: "Start again with your email or number." });
      const res = auth.verifyCode(contact, data?.code);
      if (!res.ok) return ack(res);
      console.log(`[signup] ${res.isNew ? "New account" : "Signed in"}: ${contact.value}`);
      ack({ ok: true, token: res.token, user: publicUser(res.user), needsName: !res.user.name });
    });

    socket.on("auth:resume", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again." });
      ack({ ok: true, user: publicUser(user), needsName: !user.name });
    });

    socket.on("auth:profile", (data: { token?: unknown; name?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again." });
      const name = cleanText(data?.name, MAX_NAME);
      if (!name) return ack({ ok: false, error: "Please enter your name." });
      auth.setName(user.id, name);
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

    // ---------------- Visitor (a signed-up user) ----------------

    socket.on("visitor:hello", (data: { token?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      const user = auth.userForToken(data?.token);
      if (!user) return ack({ ok: false, error: "Please sign in again.", signedOut: true });
      if (!user.name) return ack({ ok: false, error: "Please choose your name first.", needsName: true });

      if (visitorId && visitorId !== user.id) return ack({ ok: false, error: "Already signed in." });
      sessionToken = data.token as string;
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

    socket.on("message:send", (data: { conversationId?: unknown; text?: unknown; image?: unknown; audio?: unknown }, ack?: Function) => {
      const reply = (res: object) => typeof ack === "function" && ack(res);
      if (!messageLimiter(socket.id)) return reply({ ok: false, error: "You're sending messages too quickly." });

      if (role === "visitor" && !auth.userForToken(sessionToken)) return reply({ ok: false, error: "Please sign in again." });
      const conversationId = role === "visitor" ? visitorId : role === "owner" ? data?.conversationId : null;
      if (!isValidId(conversationId)) return reply({ ok: false, error: "Not connected to a conversation." });

      const text = cleanText(data?.text, MAX_TEXT);
      const image = cleanAttachment(data?.image, "image");
      const audio = cleanAttachment(data?.audio, "audio");
      if (!text && !image && !audio) return reply({ ok: false, error: "Empty message." });

      const msg = store.addMessage(conversationId, role === "owner" ? "owner" : "visitor", { text, image, audio });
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
