import { useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import { ArrowLeft, Fingerprint, KeyRound, Plus, Trash2 } from 'lucide-react';
import { request } from '../lib/socket';
import { createPasskey, PasskeyInfo, passkeysSupported } from '../lib/passkey';
import { formatRelative } from '../lib/utils';
import { Ack } from '../types';

/** Passkeys on this account: add one for this device, or remove old ones. */
export function SecurityView({ socket, token, onBack }: { socket: Socket; token: string; onBack: () => void }) {
  const [passkeys, setPasskeys] = useState<PasskeyInfo[] | null>(null);
  const [hasPassword, setHasPassword] = useState(false);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const supported = passkeysSupported();

  useEffect(() => {
    request<Ack & { passkeys: PasskeyInfo[]; hasPassword: boolean; available: boolean }>(socket, 'passkey:list', { token })
      .then((res) => {
        if (!res.ok) return setError(res.error || 'Could not load your passkeys.');
        setPasskeys(res.passkeys);
        setHasPassword(res.hasPassword);
        setAvailable(res.available);
      })
      .catch((err) => setError((err as Error).message));
  }, [socket, token]);

  const add = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createPasskey(socket, { token });
      if (!res.ok) return setError(res.error || 'Could not add a passkey.');
      if (res.passkeys) setPasskeys(res.passkeys);
      setNotice('Passkey added. Next time, sign in with your fingerprint, face or screen lock.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    setNotice(null);
    const res = await request<Ack & { passkeys: PasskeyInfo[] }>(socket, 'passkey:remove', { token, id }).catch(() => null);
    if (!res?.ok) return setError(res?.error || 'Could not remove that passkey.');
    setPasskeys(res.passkeys);
  };

  const canAdd = supported && available;
  return (
    <div className="flex-1 flex flex-col min-h-0 bg-surface">
      <header className="h-16 shrink-0 flex items-center gap-2 px-2 sm:px-4 bg-surface-1">
        <button onClick={onBack} className="state-layer p-2.5 rounded-full cursor-pointer" aria-label="Back">
          <ArrowLeft size={22} />
        </button>
        <h2 className="font-medium text-[18px]">Passkeys and sign-in</h2>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-6 max-w-lg w-full mx-auto">
        <div className="rounded-[28px] bg-accent-container text-on-accent-container p-6 mb-6">
          <Fingerprint size={36} className="mb-3" />
          <h3 className="text-xl font-medium mb-1">Sign in with your device</h3>
          <p className="text-[15px] opacity-85 leading-relaxed">
            A passkey lets you sign in with your fingerprint, face or screen lock. Nothing to remember, and it can't be phished.
          </p>
          {canAdd ? (
            <button
              onClick={add}
              disabled={busy}
              className="mt-5 h-12 px-6 rounded-full bg-accent text-white font-medium flex items-center gap-2 hover:bg-accent-hover disabled:opacity-50 transition active:scale-[0.98] cursor-pointer"
            >
              <Plus size={20} /> {busy ? 'Waiting for your device…' : 'Add a passkey on this device'}
            </button>
          ) : (
            <p className="mt-4 text-sm font-medium">
              {supported ? 'Passkeys need this app to be opened over https.' : "This browser doesn't support passkeys."}
            </p>
          )}
        </div>

        {notice && <p className="text-sm text-emerald-600 dark:text-emerald-400 mb-4">{notice}</p>}
        {error && <p className="text-sm text-rose-500 mb-4">{error}</p>}

        <h3 className="text-sm font-semibold text-soft px-1 mb-2">Your passkeys</h3>
        <div className="rounded-[24px] bg-surface-1 overflow-hidden">
          {passkeys === null ? (
            <p className="px-5 py-4 text-sm text-soft">Loading…</p>
          ) : passkeys.length === 0 ? (
            <p className="px-5 py-4 text-sm text-soft">No passkeys yet. You sign in with your email and number password.</p>
          ) : (
            passkeys.map((k) => (
              <div key={k.id} className="flex items-center gap-4 px-5 py-3.5 border-b last:border-b-0 border-black/5 dark:border-white/5">
                <span className="w-10 h-10 rounded-full bg-surface-3 flex items-center justify-center text-accent">
                  <KeyRound size={18} />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{k.label}</div>
                  <div className="text-xs text-soft">
                    Added {formatRelative(k.createdAt)}
                    {k.lastUsedAt ? ` · used ${formatRelative(k.lastUsedAt)}` : ''}
                  </div>
                </div>
                {(passkeys.length > 1 || hasPassword) && (
                  <button onClick={() => remove(k.id)} className="state-layer p-2.5 rounded-full text-soft hover:text-rose-500 cursor-pointer" title="Remove passkey" aria-label={`Remove ${k.label}`}>
                    <Trash2 size={18} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
        <p className="text-xs text-soft px-1 mt-3">
          {hasPassword ? 'You can also sign in with your email and number password.' : 'This account signs in with passkeys only. Keep at least one.'}
        </p>
      </div>
    </div>
  );
}
