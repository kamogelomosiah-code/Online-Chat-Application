import { Socket } from 'socket.io-client';
import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import { request } from './socket';
import { Ack, UserProfile } from '../types';

/** True when this browser can use passkeys (it also needs https, or localhost). */
export function passkeysSupported() {
  return browserSupportsWebAuthn() && window.isSecureContext;
}

export interface PasskeySignIn extends Ack {
  token: string;
  user: UserProfile;
  needsName: boolean;
}

export interface PasskeyInfo {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt?: number;
}

/** A friendly message for when the device's passkey prompt is cancelled or fails. */
function describe(err: unknown) {
  const e = err as Error;
  if (e?.name === 'NotAllowedError' || (err instanceof WebAuthnError && e.name === 'NotAllowedError'))
    return 'Cancelled. Try again when you are ready.';
  if (e?.name === 'InvalidStateError') return 'This device already has a passkey for this account.';
  return e?.message || 'Passkeys are not available on this device.';
}

/** Make a passkey on this device. With `email` it creates a new account; with `token` it adds one to my account. */
export async function createPasskey(socket: Socket, who: { email: string } | { token: string }) {
  const start = await request<Ack & { options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>(socket, 'passkey:register-options', who);
  if (!start.ok) return { ok: false as const, error: start.error || 'Could not start making a passkey.' };
  let response;
  try {
    response = await startRegistration({ optionsJSON: start.options });
  } catch (err) {
    return { ok: false as const, error: describe(err) };
  }
  return request<PasskeySignIn & { passkeys?: PasskeyInfo[] }>(socket, 'passkey:register-verify', { response });
}

/** Sign in with any passkey for this site saved on this device (or a nearby phone). */
export async function signInWithPasskey(socket: Socket): Promise<PasskeySignIn | { ok: false; error: string }> {
  const start = await request<Ack & { options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>(socket, 'passkey:login-options', {});
  if (!start.ok) return { ok: false, error: start.error || 'Could not start passkey sign-in.' };
  let response;
  try {
    response = await startAuthentication({ optionsJSON: start.options });
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
  return request<PasskeySignIn>(socket, 'passkey:login-verify', { response });
}
