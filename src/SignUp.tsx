import { ClipboardEvent, FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Mail, MessageCircle, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { request } from './lib/socket';
import { Ack, UserProfile } from './types';
import { Avatar } from './components/Avatar';

type Step = 'contact' | 'code' | 'name';
type Method = 'phone' | 'email';

interface StartResponse extends Ack {
  channel: 'email' | 'sms';
  destination: string;
  delivery: 'sent' | 'logged';
  resendInMs: number;
  retryInMs?: number;
  testCode?: string;
}

interface VerifyResponse extends Ack {
  token: string;
  user: UserProfile;
  needsName: boolean;
}

const field =
  'w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400 transition';
const primaryButton =
  'w-full mt-2 rounded-2xl bg-accent hover:bg-accent-hover text-white font-medium py-3 transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';

/**
 * Sign up (or sign back in) in three steps:
 *   1. type an email address or mobile number
 *   2. type the 6-digit code we sent there
 *   3. pick the name other people will see (new accounts only)
 */
export function SignUp({
  socket,
  connected,
  appName,
  pendingToken,
  onSignedIn,
}: {
  socket: Socket | null;
  connected: boolean;
  appName: string;
  /** Set when the person verified before but has not picked a name yet. */
  pendingToken?: string | null;
  onSignedIn: (token: string, user: UserProfile, needsName: boolean) => void;
}) {
  const [step, setStep] = useState<Step>(pendingToken ? 'name' : 'contact');
  const [method, setMethod] = useState<Method>('phone');
  const [contact, setContact] = useState('');
  const [sent, setSent] = useState<StartResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [token, setToken] = useState<string | null>(pendingToken || null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (step !== 'code') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [step]);

  useEffect(() => {
    if (pendingToken) {
      setToken(pendingToken);
      setStep('name');
    }
  }, [pendingToken]);

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!socket || !contact.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await request<StartResponse>(socket, 'auth:start', { contact: contact.trim() });
      if (!res.ok) {
        if (res.retryInMs) setResendAt(Date.now() + res.retryInMs);
        setError(res.error || 'Could not send the code.');
        // We sent a code a moment ago (maybe before a sign-out): let them type it.
        if (res.retryInMs) {
          setSent((prev) =>
            prev && prev.destination === contact.trim()
              ? prev
              : { ok: true, channel: method === 'phone' ? 'sms' : 'email', destination: contact.trim(), delivery: 'sent', resendInMs: res.retryInMs! },
          );
          setError('We sent you a code a moment ago. Enter it below.');
          setStep('code');
        }
        return;
      }
      setSent(res);
      setResendAt(Date.now() + res.resendInMs);
      setStep('code');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (code: string) => {
    if (!socket || !sent) return;
    setBusy(true);
    setError(null);
    try {
      const res = await request<VerifyResponse>(socket, 'auth:verify', { contact: sent.destination, code });
      if (!res.ok) {
        setError(res.error || 'That code is not right.');
        return false;
      }
      setToken(res.token);
      onSignedIn(res.token, res.user, res.needsName);
      if (res.needsName) setStep('name');
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveName = async (name: string) => {
    if (!socket || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack & { user: UserProfile }>(socket, 'auth:profile', { token, name });
      if (!res.ok) return setError(res.error || 'Could not save your name.');
      onSignedIn(token, res.user, false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setError(null);
    setStep('contact');
  };

  return (
    <div className="flex-1 overflow-y-auto flex flex-col justify-center px-6 sm:px-10 py-8 w-full max-w-md mx-auto">
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 }}
          transition={{ duration: 0.18 }}
        >
          {step === 'contact' && (
            <>
              <StepIcon>
                <MessageCircle size={28} />
              </StepIcon>
              <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Welcome to {appName}</h2>
              <p className="text-zinc-500 mb-6 leading-relaxed">
                Sign up with your mobile number or email. We'll send you a code to check it's really you.
              </p>

              <div className="grid grid-cols-2 gap-1 p-1 mb-4 rounded-2xl bg-zinc-100 dark:bg-zinc-800" role="tablist">
                {(['phone', 'email'] as Method[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={method === m}
                    onClick={() => {
                      setMethod(m);
                      setContact('');
                      setError(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl py-2 text-sm font-medium transition cursor-pointer ${
                      method === m ? 'bg-white dark:bg-zinc-700 shadow-sm text-zinc-900 dark:text-white' : 'text-zinc-500'
                    }`}
                  >
                    {m === 'phone' ? <Smartphone size={16} /> : <Mail size={16} />}
                    {m === 'phone' ? 'Phone' : 'Email'}
                  </button>
                ))}
              </div>

              <form onSubmit={sendCode} className="space-y-3">
                <label className="block">
                  <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">
                    {method === 'phone' ? 'Mobile number' : 'Email address'}
                  </span>
                  {method === 'phone' ? (
                    <input
                      className={field}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={contact}
                      onChange={(e) => setContact(e.target.value)}
                      placeholder="082 123 4567 or +27 82 123 4567"
                      maxLength={20}
                      autoFocus
                    />
                  ) : (
                    <input
                      className={field}
                      type="email"
                      autoComplete="email"
                      value={contact}
                      onChange={(e) => setContact(e.target.value)}
                      placeholder="you@example.com"
                      maxLength={120}
                      autoFocus
                    />
                  )}
                </label>
                {error && <p className="text-sm text-rose-500">{error}</p>}
                <button type="submit" disabled={!contact.trim() || busy || !connected} className={primaryButton}>
                  {!connected ? 'Connecting…' : busy ? 'Sending…' : 'Send me a code'}
                </button>
              </form>
              <p className="text-xs text-zinc-400 mt-6 text-center leading-relaxed">
                Already have an account? Use the same number or email and you'll be signed back in.
              </p>
              <a href="/admin" className="block text-xs text-zinc-400 hover:text-accent mt-3 text-center">
                Are you the owner? Sign in to your inbox
              </a>
            </>
          )}

          {step === 'code' && sent && (
            <>
              <button onClick={back} className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-accent mb-5 cursor-pointer">
                <ArrowLeft size={16} /> Change {sent.channel === 'sms' ? 'number' : 'email'}
              </button>
              <StepIcon>
                <ShieldCheck size={28} />
              </StepIcon>
              <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Enter your code</h2>
              <p className="text-zinc-500 mb-6 leading-relaxed">
                {sent.delivery === 'sent' ? (
                  <>
                    We sent a 6-digit code {sent.channel === 'sms' ? 'by SMS to' : 'to'}{' '}
                    <span className="font-medium text-zinc-800 dark:text-zinc-200 break-all">{sent.destination}</span>.
                  </>
                ) : (
                  <>
                    {sent.channel === 'sms' ? 'SMS' : 'Email'} sending isn't set up on this site yet, so the code for{' '}
                    <span className="font-medium text-zinc-800 dark:text-zinc-200 break-all">{sent.destination}</span> was written to the
                    server log.
                  </>
                )}
              </p>
              {sent.testCode && (
                <p className="mb-4 text-sm rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 px-3 py-2">
                  Test mode: your code is <span className="font-semibold tracking-widest">{sent.testCode}</span>
                </p>
              )}
              <CodeInput key={sent.destination + resendAt} disabled={busy} onComplete={verify} />
              {error && <p className="text-sm text-rose-500 mt-3">{error}</p>}
              <div className="mt-6 text-sm text-center text-zinc-500">
                {resendAt > now ? (
                  <>Didn't get it? You can ask again in {Math.max(1, Math.round((resendAt - now) / 1000))}s</>
                ) : (
                  <button onClick={() => sendCode()} disabled={busy} className="text-accent font-medium hover:underline cursor-pointer disabled:opacity-50">
                    Send a new code
                  </button>
                )}
              </div>
            </>
          )}

          {step === 'name' && <NameStep busy={busy} error={error} onSave={saveName} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function StepIcon({ children }: { children: React.ReactNode }) {
  return <div className="w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mb-5">{children}</div>;
}

/** Six boxes; typing or pasting fills them and the code is checked when full. */
function CodeInput({ onComplete, disabled }: { onComplete: (code: string) => Promise<boolean | undefined>; disabled: boolean }) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    refs.current[0]?.focus();
  }, []);

  const fill = async (next: string[]) => {
    setDigits(next);
    if (next.every((d) => d)) {
      const ok = await onComplete(next.join(''));
      if (!ok) {
        setDigits(Array(6).fill(''));
        setTimeout(() => refs.current[0]?.focus(), 0);
      }
    }
  };

  const setAt = (i: number, value: string) => {
    const clean = value.replace(/\D/g, '');
    if (clean.length > 1) {
      // Pasted or auto-filled several digits at once.
      const next = [...digits];
      clean.slice(0, 6 - i).split('').forEach((d, k) => (next[i + k] = d));
      refs.current[Math.min(i + clean.length, 5)]?.focus();
      return fill(next);
    }
    const next = [...digits];
    next[i] = clean;
    if (clean && i < 5) refs.current[i + 1]?.focus();
    fill(next);
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus();
    if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
    if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setAt(i, e.clipboardData.getData('text'));
  };

  return (
    <div className="flex justify-between gap-2" aria-label="6-digit code">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          onChange={(e) => setAt(i, e.target.value)}
          onKeyDown={(e) => onKey(i, e)}
          onPaste={(e) => onPaste(i, e)}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          className="w-12 h-14 sm:w-13 sm:h-15 text-center text-2xl font-semibold rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition disabled:opacity-60"
        />
      ))}
    </div>
  );
}

function NameStep({ busy, error, onSave }: { busy: boolean; error: string | null; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onSave(name.trim());
  };
  return (
    <>
      <div className="mb-5">
        {name.trim() ? (
          <Avatar name={name.trim()} size="xl" />
        ) : (
          <div className="w-16 h-16 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-400 flex items-center justify-center">
            <UserRound size={28} />
          </div>
        )}
      </div>
      <h2 className="text-2xl font-semibold tracking-tight mb-1.5">You're verified!</h2>
      <p className="text-zinc-500 mb-6 leading-relaxed">Last step: what name should people see when you chat?</p>
      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Your name</span>
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Thabo" maxLength={40} autoFocus />
        </label>
        {error && <p className="text-sm text-rose-500">{error}</p>}
        <button type="submit" disabled={!name.trim() || busy} className={primaryButton}>
          {busy ? 'Saving…' : 'Start chatting'}
        </button>
      </form>
    </>
  );
}
