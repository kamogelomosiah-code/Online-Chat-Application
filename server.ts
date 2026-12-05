import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { Server, Socket } from "socket.io";
import path from "path";
import crypto from "crypto";
import { ChatStore, Conversation } from "./server/store";

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.CHAT_DATA_FILE || path.join(process.cwd(), "data", "chat-store.json");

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

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" },
    maxHttpBufferSize: 6e6,
  });

  const loginLimiter = makeLimiter(5, 60_000);
  const messageLimiter = makeLimiter(20, 10_000);

  // conversationId -> number of open visitor sockets
  const visitorSockets = new Map<string, number>();
  const onlineVisitors = () => new Set(visitorSockets.keys());
  const ownerOnline = () => (io.sockets.adapter.rooms.get("owner")?.size || 0) > 0;

  const needsSetup = () => !envPassword && !store.hasOwnerPassword();
  const checkPassword = (password: string) =>
    envPassword ? safeEqual(password, envPassword) : store.verifyOwnerPassword(password);
  const publicSettings = () => ({
    ...store.settings,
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

    // ---------------- Visitor ----------------

    socket.on("visitor:hello", (data: { visitorId?: unknown; name?: unknown; email?: unknown }, ack?: Function) => {
      if (typeof ack !== "function") return;
      if (!isValidId(data?.visitorId)) return ack({ ok: false, error: "Invalid visitor id." });
      const name = cleanText(data?.name, MAX_NAME);
      if (!name) return ack({ ok: false, error: "Please enter your name." });
      const email = cleanText(data?.email, 120) || undefined;

      if (visitorId && visitorId !== data.visitorId) return ack({ ok: false, error: "Already signed in." });
      const isNew = !store.getConversation(data.visitorId);
      const convo = store.upsertConversation(data.visitorId, name, email);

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
