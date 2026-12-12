import { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Camera, Fingerprint, KeyRound, Lightbulb, Mail, MessageCircle, ShieldCheck, UserRound } from 'lucide-react';
import { createPasskey, passkeysSupported, signInWithPasskey } from './lib/passkey';
import { request } from './lib/socket';
import { shrinkImage, uploadFile } from './lib/upload';
import { Ack, UserProfile } from './types';
import { Avatar } from './components/Avatar';

type Step = 'login' | 'contact' | 'code' | 'password' | 'name' | 'forgot' | 'reset';

interface StartResponse extends Ack {
  channel: 'email' | 'sms';
  destination: string;
  delivery: 'sent';
  resendInMs: number;
  retryInMs?: number;
}

interface VerifyResponse extends Ack {
  token: string;
  user: UserProfile;
  needsName: boolean;
  needsPassword: boolean;
}

const field =
  'w-full rounded-2xl border-2 border-transparent bg-surface-2 px-4 py-3 text-[15.5px] outline-none focus:border-accent focus:bg-surface placeholder:text-soft transition';
const primaryButton =
  'w-full mt-2 h-12 rounded-full bg-accent hover:bg-accent-hover text-white font-medium text-[15px] transition active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-sm';
const tonalButton =
  'w-full mt-2 h-12 rounded-full bg-accent-container text-on-accent-container font-medium text-[15px] transition hover:brightness-95 dark:hover:brightness-110 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
const passkeyButton =
  'w-full h-14 rounded-full bg-accent hover:bg-accent-hover text-white font-medium text-[16px] flex items-center justify-center gap-3 transition active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md shadow-accent/25';

function OrDivider({ label = 'or' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 my-5 text-xs font-medium uppercase tracking-wider text-soft">
      <span className="flex-1 h-px bg-black/10 dark:bg-white/10" />
      {label}
      <span className="flex-1 h-px bg-black/10 dark:bg-white/10" />
    </div>
  );
}
const secondaryLink = 'text-accent font-medium hover:underline cursor-pointer disabled:opacity-50';

/**
 * New accounts sign up with an email and a passkey (fingerprint, face or screen
 * lock), or with a number password and a hint; then they choose a profile name.
 * Forgot password shows the hint.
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
  pendingToken?: string | null;
  onSignedIn: (token: string, user: UserProfile, needsName: boolean) => void;
}) {
  const resetFromUrl = new URLSearchParams(window.location.search).get('reset');
  const [step, setStep] = useState<Step>(pendingToken ? 'name' : resetFromUrl ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [sent, setSent] = useState<StartResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [token, setToken] = useState<string | null>(pendingToken || null);
  const [resetToken] = useState<string | null>(resetFromUrl);
  const [now, setNow] = useState(Date.now());
  const [hint, setHint] = useState('');
  const canPasskey = passkeysSupported();
  // On the create-account screen: passkey first, number password if they choose it.
  const [usePin, setUsePin] = useState(!canPasskey);
  const [shownHint, setShownHint] = useState<{ hint: string | null; canEmailReset: boolean } | null>(null);

  useEffect(() => {
    if (step !== 'code') return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [step]);

  useEffect(() => {
    if (pendingToken) {
      setToken(pendingToken);
      setStep('name');
    }
  }, [pendingToken]);

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!socket || !email.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await request<StartResponse>(socket, 'auth:start', { contact: email.trim() });
      if (!res.ok) {
        if (res.retryInMs) {
          setResendAt(Date.now() + res.retryInMs);
          setSent((previous) =>
            previous?.destination === email.trim()
              ? previous
              : { ok: true, channel: 'email', destination: email.trim(), delivery: 'sent', resendInMs: res.retryInMs! },
          );
          setStep('code');
          return;
        }
        setError(res.error || 'Could not send the verification code.');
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
    if (!socket || !sent) return false;
    setBusy(true);
    setError(null);
    try {
      const res = await request<VerifyResponse>(socket, 'auth:verify', { contact: sent.destination, code });
      if (!res.ok) {
        setError(res.error || 'That code is not right.');
        return false;
      }
      setEmail(res.user.email || sent.destination);
      if (res.needsPassword) {
        setToken(res.token);
        setStep('password');
      } else {
        onSignedIn(res.token, res.user, res.needsName);
        if (res.needsName) setStep('name');
      }
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const checkPinFields = () => {
    if (!/^\d+$/.test(password)) return 'Your password can only have numbers (0-9).';
    if (password.length < 4 || password.length > 12) return 'Use 4 to 12 numbers for your password.';
    if (password !== confirmPassword) return 'Those passwords do not match.';
    if (hint.trim().length < 2) return 'Add a hint to help you remember your password.';
    if (hint.replace(/\D/g, '').includes(password)) return "Your hint can't contain your password.";
    return null;
  };

  const register = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket) return;
    const problem = checkPinFields();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack & { token: string; user: UserProfile; needsName: boolean }>(socket, 'auth:register', {
        email: email.trim(),
        password,
        hint: hint.trim(),
      });
      if (!res.ok) {
        setError(res.error || 'Could not create your account.');
        return;
      }
      setToken(res.token);
      setPassword('');
      setConfirmPassword('');
      setHint('');
      onSignedIn(res.token, res.user, res.needsName);
      if (res.needsName) setStep('name');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const showHint = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setShownHint(null);
    try {
      const res = await request<Ack & { hint: string | null; canEmailReset: boolean }>(socket, 'auth:hint', { email: email.trim() });
      if (!res.ok) {
        setError(res.error || 'Could not look up your hint.');
        return;
      }
      setShownHint({ hint: res.hint, canEmailReset: res.canEmailReset });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const passkeySignIn = async () => {
    if (!socket) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await signInWithPasskey(socket);
      if (!res.ok) return setError(res.error || 'That passkey did not work.');
      setToken(res.token);
      onSignedIn(res.token, res.user, res.needsName);
      if (res.needsName) setStep('name');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const passkeySignUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket || !email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createPasskey(socket, { email: email.trim() });
      if (!res.ok || !res.token) return setError(res.error || 'Could not create your account.');
      setToken(res.token);
      onSignedIn(res.token, res.user, res.needsName);
      if (res.needsName) setStep('name');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const login = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket) return;
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack & { token: string; user: UserProfile; needsName: boolean }>(socket, 'auth:login', {
        email: email.trim(),
        password,
      });
      if (!res.ok) {
        setError(res.error || 'Could not sign in.');
        return;
      }
      onSignedIn(res.token, res.user, res.needsName);
      if (res.needsName) setStep('name');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket || !token) return;
    if (password.length < 8 || password.length > 128) {
      setError('Use a password between 8 and 128 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Those passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack & { user: UserProfile; needsName: boolean }>(socket, 'auth:set-password', { token, password });
      if (!res.ok) {
        setError(res.error || 'Could not save your password.');
        return;
      }
      onSignedIn(token, res.user, res.needsName);
      if (res.needsName) setStep('name');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const requestReset = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await request<Ack & { message?: string }>(socket, 'auth:forgot', { email: email.trim() });
      if (!res.ok) {
        setError(res.error || 'Could not request a password reset.');
        return;
      }
      setNotice(res.message || 'If an account exists for that email, a reset link will be sent.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!socket || !resetToken) return;
    const problem = checkPinFields();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack>(socket, 'auth:reset-password', { token: resetToken, password, hint: hint.trim() });
      if (!res.ok) {
        setError(res.error || 'This reset link is no longer valid.');
        return;
      }
      window.history.replaceState({}, '', window.location.pathname);
      setPassword('');
      setConfirmPassword('');
      setHint('');
      setNotice('Your password has been reset. Sign in with your new password.');
      setStep('login');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveName = async (profile: ProfileInput) => {
    if (!socket || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await request<Ack & { user: UserProfile }>(socket, 'auth:profile', { token, ...profile });
      if (!res.ok) return setError(res.error || 'Could not save your name.');
      onSignedIn(token, res.user, false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const changeStep = (next: Step) => {
    setError(null);
    setNotice(null);
    setShownHint(null);
    setStep(next);
  };

  return (
    <div className="flex-1 overflow-y-auto flex flex-col justify-center px-6 sm:px-10 py-10 w-full max-w-[440px] mx-auto">
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 }}
          transition={{ duration: 0.18 }}
        >
          {step === 'login' && (
            <>
              <StepIcon><Fingerprint size={30} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Welcome to {appName}</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">
                {canPasskey ? 'Sign in with your passkey: your fingerprint, face or screen lock.' : 'Sign in with your email and number password.'}
              </p>
              {canPasskey && (
                <>
                  <button type="button" onClick={passkeySignIn} disabled={busy || !connected} className={passkeyButton}>
                    <Fingerprint size={22} />
                    {!connected ? 'Connecting…' : busy ? 'Waiting for your device…' : 'Continue with passkey'}
                  </button>
                  {error && <p className="text-sm text-rose-500 mt-3">{error}</p>}
                  <OrDivider label="or use your password" />
                </>
              )}
              <form onSubmit={login} className="space-y-3">
                <EmailField email={email} setEmail={setEmail} autoFocus={!canPasskey} />
                <label className="block">
                  <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Password</span>
                  <input className={field} type="password" inputMode="numeric" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your number password" />
                </label>
                {notice && <p className="text-sm text-emerald-600">{notice}</p>}
                {!canPasskey && error && <p className="text-sm text-rose-500">{error}</p>}
                <button type="submit" disabled={!email.trim() || !password || busy || !connected} className={canPasskey ? tonalButton : primaryButton}>
                  {!connected ? 'Connecting…' : busy ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
              <div className="flex justify-between text-sm mt-6">
                <button type="button" className={secondaryLink} onClick={() => changeStep('contact')}>Create an account</button>
                <button type="button" className={secondaryLink} onClick={() => changeStep('forgot')}>Forgot password?</button>
              </div>
              <OwnerLink />
            </>
          )}

          {step === 'contact' && (
            <>
              <BackLink onClick={() => changeStep('login')}>Back to sign in</BackLink>
              <StepIcon><MessageCircle size={28} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Create your account</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">
                {usePin
                  ? 'Enter your email, choose a password made of numbers, and add a hint in case you forget it.'
                  : "Enter your email, then save a passkey on this device. You'll sign in with your fingerprint, face or screen lock."}
              </p>
              {!usePin ? (
                <form onSubmit={passkeySignUp} className="space-y-3">
                  <EmailField email={email} setEmail={setEmail} />
                  {error && <p className="text-sm text-rose-500">{error}</p>}
                  <button type="submit" disabled={!email.trim() || busy || !connected} className={`${passkeyButton} mt-2`}>
                    <Fingerprint size={22} />
                    {!connected ? 'Connecting…' : busy ? 'Waiting for your device…' : 'Create with passkey'}
                  </button>
                  <button type="button" onClick={() => { setUsePin(true); setError(null); }} className={tonalButton}>
                    Use a number password instead
                  </button>
                </form>
              ) : (
                <form onSubmit={register} className="space-y-3">
                  <EmailField email={email} setEmail={setEmail} />
                  <PasswordFields password={password} setPassword={setPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} autoFocus={false} />
                  <HintField hint={hint} setHint={setHint} />
                  {error && <p className="text-sm text-rose-500">{error}</p>}
                  <button type="submit" disabled={!email.trim() || !password || !confirmPassword || !hint.trim() || busy || !connected} className={primaryButton}>
                    {!connected ? 'Connecting…' : busy ? 'Creating account…' : 'Create account'}
                  </button>
                  {canPasskey && (
                    <button type="button" onClick={() => { setUsePin(false); setError(null); }} className={`${tonalButton} flex items-center justify-center gap-2`}>
                      <Fingerprint size={18} /> Use a passkey instead
                    </button>
                  )}
                </form>
              )}
              <OwnerLink />
            </>
          )}

          {step === 'code' && sent && (
            <>
              <BackLink onClick={() => changeStep('contact')}>Change email</BackLink>
              <StepIcon><ShieldCheck size={28} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Enter your code</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">
                We emailed a 6-digit code to <span className="font-medium text-zinc-800 dark:text-zinc-200 break-all">{sent.destination}</span>.
                Check your spam folder if it's not in your inbox.
              </p>
              <CodeInput key={sent.destination + resendAt} disabled={busy} onComplete={verify} />
              {error && <p className="text-sm text-rose-500 mt-3">{error}</p>}
              <div className="mt-6 text-sm text-center text-zinc-500">
                {resendAt > now ? (
                  <>Didn't get it? You can ask again in {Math.max(1, Math.round((resendAt - now) / 1000))}s</>
                ) : (
                  <button onClick={() => sendCode()} disabled={busy} className={`${secondaryLink} disabled:opacity-50`}>Send a new code</button>
                )}
              </div>
            </>
          )}

          {step === 'password' && (
            <>
              <StepIcon><KeyRound size={28} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Set your password</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">Your email is verified. Choose a password to secure your account.</p>
              <form onSubmit={savePassword} className="space-y-3">
                <PasswordFields password={password} setPassword={setPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} />
                {error && <p className="text-sm text-rose-500">{error}</p>}
                <button type="submit" disabled={!password || !confirmPassword || busy} className={primaryButton}>
                  {busy ? 'Saving…' : 'Set password'}
                </button>
              </form>
            </>
          )}

          {step === 'forgot' && (
            <>
              <BackLink onClick={() => changeStep('login')}>Back to sign in</BackLink>
              <StepIcon><Lightbulb size={28} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Forgot your password?</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">Enter your account email to see the hint you saved when you signed up.</p>
              <form onSubmit={showHint} className="space-y-3">
                <EmailField email={email} setEmail={(value) => { setEmail(value); setShownHint(null); }} />
                {error && <p className="text-sm text-rose-500">{error}</p>}
                <button type="submit" disabled={!email.trim() || busy || !connected} className={primaryButton}>
                  {busy ? 'Looking…' : 'Show my hint'}
                </button>
              </form>
              {shownHint && (
                <div className="mt-5 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-3">
                  {shownHint.hint ? (
                    <>
                      <span className="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">Your hint</span>
                      <p className="text-[15px] mt-1 break-words">{shownHint.hint}</p>
                    </>
                  ) : (
                    <p className="text-sm text-zinc-600 dark:text-zinc-300">There is no hint saved for this email.</p>
                  )}
                  <button type="button" className={`${secondaryLink} text-sm mt-3`} onClick={() => changeStep('login')}>
                    Back to sign in
                  </button>
                </div>
              )}
              {shownHint?.canEmailReset && (
                <form onSubmit={requestReset} className="mt-4 text-sm text-center">
                  <button type="submit" disabled={busy} className={secondaryLink}>
                    <Mail size={14} className="inline mr-1 -mt-0.5" />Still stuck? Email me a reset link
                  </button>
                  {notice && <p className="text-sm text-emerald-600 mt-2">{notice}</p>}
                </form>
              )}
            </>
          )}

          {step === 'reset' && (
            <>
              <StepIcon><KeyRound size={28} /></StepIcon>
              <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Choose a new password</h2>
              <p className="text-soft mb-7 leading-relaxed text-[15px]">Reset links expire after 30 minutes and can only be used once.</p>
              {resetToken ? (
                <form onSubmit={resetPassword} className="space-y-3">
                  <PasswordFields password={password} setPassword={setPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} />
                  <HintField hint={hint} setHint={setHint} />
                  {error && <p className="text-sm text-rose-500">{error}</p>}
                  <button type="submit" disabled={!password || !confirmPassword || !hint.trim() || busy || !connected} className={primaryButton}>
                    {busy ? 'Updating…' : 'Reset password'}
                  </button>
                </form>
              ) : (
                <>
                  <p className="text-sm text-rose-500">This reset link is missing or invalid.</p>
                  <button onClick={() => changeStep('forgot')} className={primaryButton}>Request another link</button>
                </>
              )}
            </>
          )}

          {step === 'name' && token && <NameStep token={token} busy={busy} error={error} setError={setError} onSave={saveName} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function BackLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="state-layer -ml-3 mb-5 flex items-center gap-1.5 rounded-full pl-2.5 pr-4 py-2 text-sm font-medium text-soft hover:text-accent cursor-pointer">
      <ArrowLeft size={18} /> {children}
    </button>
  );
}

function EmailField({ email, setEmail, autoFocus = true }: { email: string; setEmail: (value: string) => void; autoFocus?: boolean }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Email address</span>
      <input
        className={field}
        type="email"
        inputMode="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        maxLength={120}
        autoFocus={autoFocus}
      />
    </label>
  );
}

function PasswordFields({
  password,
  setPassword,
  confirmPassword,
  setConfirmPassword,
  autoFocus = true,
}: {
  password: string;
  setPassword: (value: string) => void;
  confirmPassword: string;
  setConfirmPassword: (value: string) => void;
  autoFocus?: boolean;
}) {
  const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 12);
  return (
    <>
      <label className="block">
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Password (numbers only)</span>
        <input
          className={field}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(digitsOnly(e.target.value))}
          placeholder="e.g. 4 to 12 numbers"
          minLength={4}
          maxLength={12}
          autoFocus={autoFocus}
        />
        <span className="text-xs text-zinc-400 mt-1 block">4 to 12 numbers (0-9).</span>
      </label>
      <label className="block">
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Confirm password</span>
        <input
          className={field}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(digitsOnly(e.target.value))}
          maxLength={12}
        />
      </label>
    </>
  );
}

function HintField({ hint, setHint }: { hint: string; setHint: (value: string) => void }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Password hint</span>
      <input className={field} value={hint} onChange={(e) => setHint(e.target.value)} placeholder="e.g. My mom's birthday" maxLength={100} />
      <span className="text-xs text-zinc-400 mt-1 block">Shown when you tap Forgot password. Don't type your password here.</span>
    </label>
  );
}

function OwnerLink() {
  return (
    <a href="/admin" className="block text-xs text-zinc-400 hover:text-accent mt-6 text-center">
      Are you the owner? Sign in to your inbox
    </a>
  );
}

function StepIcon({ children }: { children: React.ReactNode }) {
  return <div className="w-16 h-16 rounded-[22px] bg-accent-container text-on-accent-container flex items-center justify-center mb-6">{children}</div>;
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
    if (next.every((digit) => digit)) {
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
      const next = [...digits];
      clean.slice(0, 6 - i).split('').forEach((digit, k) => (next[i + k] = digit));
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
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={digit}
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

interface ProfileInput {
  name: string;
  about: string;
  location: string;
  photoId?: string;
}

/** Last sign-up step: name, plus an optional photo, about and where you are. */
function NameStep({
  token,
  busy,
  error,
  setError,
  onSave,
}: {
  token: string;
  busy: boolean;
  error: string | null;
  setError: (e: string | null) => void;
  onSave: (p: ProfileInput) => void;
}) {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [location, setLocation] = useState('');
  const [photo, setPhoto] = useState<{ id: string; preview: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const pickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError('Please choose a photo.');
    setUploading(true);
    setError(null);
    try {
      const small = await shrinkImage(file);
      const id = await uploadFile(token, small, 'profile.jpg');
      setPhoto({ id, preview: URL.createObjectURL(small) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onSave({ name: name.trim(), about: about.trim(), location: location.trim(), photoId: photo?.id });
  };
  const label = 'text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block';
  return (
    <>
      <h2 className="text-[32px] leading-tight font-normal tracking-tight mb-2">Your account is ready</h2>
      <p className="text-soft mb-6 leading-relaxed text-[15px]">Set up your profile. Only your name is needed.</p>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center gap-4 mb-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="relative cursor-pointer"
            aria-label="Add a profile photo"
            title="Add a profile photo"
          >
            {name.trim() || photo ? (
              <Avatar name={name.trim() || '?'} photo={photo?.preview} size="xl" />
            ) : (
              <div className="w-16 h-16 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-400 flex items-center justify-center">
                <UserRound size={28} />
              </div>
            )}
            <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-accent text-white flex items-center justify-center ring-2 ring-white dark:ring-zinc-900">
              <Camera size={14} />
            </span>
          </button>
          <div className="text-sm text-zinc-500">
            {uploading ? (
              'Uploading photo…'
            ) : photo ? (
              <button type="button" onClick={() => setPhoto(null)} className="text-rose-500 hover:underline cursor-pointer">
                Remove photo
              </button>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} className={secondaryLink}>
                Add a profile photo
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
        </div>
        <label className="block">
          <span className={label}>Your name</span>
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Thabo Mokoena" maxLength={40} autoFocus />
        </label>
        <label className="block">
          <span className={label}>About you (optional)</span>
          <input className={field} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="e.g. Music lover, Jozi events" maxLength={140} />
        </label>
        <label className="block">
          <span className={label}>Where are you? (optional)</span>
          <input className={field} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Soweto, Johannesburg" maxLength={60} />
        </label>
        {error && <p className="text-sm text-rose-500">{error}</p>}
        <button type="submit" disabled={!name.trim() || busy || uploading} className={primaryButton}>
          {busy ? 'Saving…' : 'Start chatting'}
        </button>
      </form>
    </>
  );
}
