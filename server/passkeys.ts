import crypto from "crypto";
import type { Socket } from "socket.io";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticatorTransportFuture } from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { AuthStore, StoredPasskey, User, parseContact } from "./auth";

/**
 * Passkeys: people sign up and sign in with their phone's or computer's
 * screen lock (fingerprint, face or PIN) instead of a password.
 *
 * The browser talks to us over the same Socket.IO connection as the rest of
 * the app. Each challenge lives on the socket that asked for it, for 5 minutes.
 */

const CHALLENGE_TTL_MS = 5 * 60_000;

/** Where the page that opened this socket lives, if passkeys may be used from there. */
function relyingParty(socket: Socket): { origin: string; rpID: string } | null {
  const origin = socket.handshake.headers.origin;
  if (typeof origin !== "string") return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const allowed = new Set<string>();
  const host = socket.handshake.headers["x-forwarded-host"] || socket.handshake.headers.host;
  if (typeof host === "string") allowed.add(host.split(",")[0].trim().toLowerCase());
  for (const extra of [process.env.APP_URL, ...(process.env.PASSKEY_ORIGINS || "").split(",")]) {
    try {
      if (extra?.trim()) allowed.add(new URL(extra.trim()).host.toLowerCase());
    } catch {
      /* ignore a bad entry */
    }
  }
  if (!allowed.has(url.host.toLowerCase())) return null;
  // Browsers only allow passkeys on https pages, or on localhost while developing.
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
  return { origin: url.origin, rpID: url.hostname };
}

/** A short name for the device, so people can tell their passkeys apart. */
function deviceLabel(socket: Socket) {
  const ua = String(socket.handshake.headers["user-agent"] || "");
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return browser ? `${browser} on ${os}` : os;
}

export interface PasskeyContext {
  auth: AuthStore;
  ip: string;
  appName: () => string;
  /** Rate limit per IP; false means stop. */
  limit: (key: string) => boolean;
  publicUser: (user: User) => object;
  passkeyList: (user: User) => object[];
}

export function registerPasskeyHandlers(socket: Socket, ctx: PasskeyContext) {
  const { auth, ip } = ctx;
  let pendingRegistration: { challenge: string; expires: number; email?: string; userId?: string; handle: string } | null = null;
  let pendingLogin: { challenge: string; expires: number } | null = null;

  const fail = (ack: Function, error: string) => ack({ ok: false, error });
  const noRp = "Passkeys need this app to be opened over https. Use your email and number password instead.";

  /**
   * Step 1 of making a passkey. New accounts send { email }; people who are
   * signed in and want a passkey for this device send { token }.
   */
  socket.on("passkey:register-options", async (data: { email?: unknown; token?: unknown }, ack?: Function) => {
    if (typeof ack !== "function") return;
    if (!ctx.limit(`reg:${ip}`)) return fail(ack, "Too many tries. Wait a few minutes.");
    const rp = relyingParty(socket);
    if (!rp) return fail(ack, noRp);

    let email: string;
    let existing: User | null = null;
    if (data?.token !== undefined) {
      existing = auth.userForToken(data.token);
      if (!existing) return fail(ack, "Please sign in again.");
      email = existing.email || existing.phone || existing.name;
    } else {
      const contact = parseContact(data?.email);
      if (!contact || contact.channel !== "email") return fail(ack, "Enter a valid email address, like you@example.com.");
      if (auth.findByContact(contact.value))
        return fail(ack, "An account with this email already exists. Sign in with your passkey or password.");
      email = contact.value;
    }

    const handle = crypto.randomBytes(16);
    const options = await generateRegistrationOptions({
      rpName: ctx.appName(),
      rpID: rp.rpID,
      userName: email,
      userDisplayName: existing?.name || email,
      userID: existing ? new Uint8Array(Buffer.from(existing.id)) : new Uint8Array(handle),
      attestationType: "none",
      excludeCredentials: (existing?.passkeys || []).map((k) => ({ id: k.id, transports: k.transports as AuthenticatorTransportFuture[] })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    pendingRegistration = {
      challenge: options.challenge,
      expires: Date.now() + CHALLENGE_TTL_MS,
      email: existing ? undefined : email,
      userId: existing?.id,
      handle: handle.toString("base64url"),
    };
    ack({ ok: true, options });
  });

  /** Step 2: the device made the passkey; check it and save it. */
  socket.on("passkey:register-verify", async (data: { response?: unknown }, ack?: Function) => {
    if (typeof ack !== "function") return;
    const pending = pendingRegistration;
    pendingRegistration = null;
    const rp = relyingParty(socket);
    if (!rp) return fail(ack, noRp);
    if (!pending || pending.expires < Date.now()) return fail(ack, "That took too long. Please try again.");
    try {
      const result = await verifyRegistrationResponse({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        response: data?.response as any,
        expectedChallenge: pending.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: false,
      });
      if (!result.verified || !result.registrationInfo) return fail(ack, "Your device couldn't make a passkey. Try again.");
      const { credential } = result.registrationInfo;
      const passkey: StoredPasskey = {
        id: credential.id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
        label: deviceLabel(socket),
        createdAt: Date.now(),
      };

      if (pending.userId) {
        const user = auth.addPasskey(pending.userId, passkey);
        if (!user) return fail(ack, "This passkey is already saved.");
        return ack({ ok: true, passkeys: ctx.passkeyList(user) });
      }
      const created = auth.registerWithPasskey(pending.email!, passkey, ip);
      if (!created) return fail(ack, "An account with this email already exists. Sign in instead.");
      console.log(`[signup] New account with a passkey: ${pending.email}`);
      ack({ ok: true, token: created.token, user: ctx.publicUser(created.user), needsName: true });
    } catch (err) {
      console.error("[passkey] Registration failed:", (err as Error).message);
      fail(ack, "Your device couldn't make a passkey. Try again.");
    }
  });

  /** Step 1 of signing in: a challenge for any passkey saved on this device. */
  socket.on("passkey:login-options", async (_data: unknown, ack?: Function) => {
    if (typeof ack !== "function") return;
    if (!ctx.limit(`login:${ip}`)) return fail(ack, "Too many tries. Wait a few minutes.");
    const rp = relyingParty(socket);
    if (!rp) return fail(ack, noRp);
    const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "preferred" });
    pendingLogin = { challenge: options.challenge, expires: Date.now() + CHALLENGE_TTL_MS };
    ack({ ok: true, options });
  });

  /** Step 2: the device signed the challenge; check it and start a session. */
  socket.on("passkey:login-verify", async (data: { response?: { id?: unknown } }, ack?: Function) => {
    if (typeof ack !== "function") return;
    const pending = pendingLogin;
    pendingLogin = null;
    const rp = relyingParty(socket);
    if (!rp) return fail(ack, noRp);
    if (!pending || pending.expires < Date.now()) return fail(ack, "That took too long. Please try again.");
    const credentialId = typeof data?.response?.id === "string" ? data.response.id : "";
    const found = credentialId ? auth.findByPasskey(credentialId) : null;
    if (!found) return fail(ack, "This passkey isn't linked to an account here. Create an account, or sign in with your password.");
    try {
      const result = await verifyAuthenticationResponse({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        response: data.response as any,
        expectedChallenge: pending.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: false,
        credential: {
          id: found.passkey.id,
          publicKey: isoBase64URL.toBuffer(found.passkey.publicKey),
          counter: found.passkey.counter,
          transports: found.passkey.transports as AuthenticatorTransportFuture[],
        },
      });
      if (!result.verified) return fail(ack, "That passkey didn't work. Try again.");
      const signedIn = auth.signInWithPasskey(found.user.id, found.passkey.id, result.authenticationInfo.newCounter, ip);
      if (!signedIn) return fail(ack, "That passkey didn't work. Try again.");
      ack({ ok: true, token: signedIn.token, user: ctx.publicUser(signedIn.user), needsName: !signedIn.user.name });
    } catch (err) {
      console.error("[passkey] Sign-in failed:", (err as Error).message);
      fail(ack, "That passkey didn't work. Try again.");
    }
  });

  socket.on("passkey:list", (data: { token?: unknown }, ack?: Function) => {
    if (typeof ack !== "function") return;
    const user = auth.userForToken(data?.token);
    if (!user) return fail(ack, "Please sign in again.");
    ack({ ok: true, passkeys: ctx.passkeyList(user), hasPassword: auth.hasPassword(user.id), available: !!relyingParty(socket) });
  });

  socket.on("passkey:remove", (data: { token?: unknown; id?: unknown }, ack?: Function) => {
    if (typeof ack !== "function") return;
    const user = auth.userForToken(data?.token);
    if (!user || typeof data?.id !== "string") return fail(ack, "Please sign in again.");
    const updated = auth.removePasskey(user.id, data.id);
    if (!updated) return fail(ack, "You need at least one way to sign in. Add another passkey or a password first.");
    ack({ ok: true, passkeys: ctx.passkeyList(updated) });
  });
}
