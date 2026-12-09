import { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Camera, Eye, EyeOff, KeyRound, LogIn, MessageCircle, ShieldCheck } from 'lucide-react';
import { request } from './lib/socket';
import { shrinkImage, uploadFile } from './lib/upload';
import { Ack, UserProfile } from './types';
import { Avatar } from './components/Avatar';

/**
 * login     email + password
 * signup    email -> code -> profile (photo, name, about, location, password)
 * forgot    email -> code -> new password
 */
type Step = 'login' | 'signup' | 'forgot' | 'code' | 'profile' | 'newpass';
type Purpose = 'signup' | 'reset';

interface StartResponse extends Ack {
  channel: 'email' | 'sms';
  destination: string;
  delivery: 'sent' | 'logged';
  resendInMs: number;
  retryInMs?: number;
  testCode?: string;
  exists?: boolean;
  noAccount?: boolean;
}

interface SignedInResponse extends Ack {
  token: string;
  user: UserProfile;
  needsName: boolean;
}

const MIN_PASSWORD = 8;

const field =
  'w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-zinc-400 transition';
const primaryButton =
  'w-full mt-2 rounded-2xl bg-accent hover:bg-accent-hover text-white font-medium py-3 transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
const linkButton = 'text-accent font-medium hover:underline cursor-pointer';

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
  /** Set when the person verified before but has not finished their profile. */
  pendingToken?: string | null;
  onSignedIn: (token: string, user: UserProfile, needsName: boolean) => void;
}) {
  const [step, setStep] = useState<Step>(pendingToken ? 'profile' : 'login');
  const [purpose, setPurpose] = useState<Purpose>('signup');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<StartResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
      setStep('profile');
    }
  }, [pendingToken]);

  const go = (next: Step) => {
    setError(null);
    setNotice(null);
    setStep(next);
  };

  /** Runs a server call with the busy flag and error handling. */
  const run = async <T extends Ack>(event: string, payload: unknown): Promise<T | null> => {
    if (!socket) return null;
    setBusy(true);
    setError(null);
    try {
      const res = await request<T>(socket, event, payload);
      if (!res.ok) setError(res.error || 'Something went wrong. Try again.');
      return res;
    } catch (err) {
      setError((err as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const logIn = async (password: string) => {
    const res = await run<SignedInResponse>('auth:login', { email: email.trim(), password });
    if (res?.ok) onSignedIn(res.token, res.user, res.needsName);
  };

  const sendCode = async (why: Purpose = purpose) => {
    if (!email.trim()) return;
    setPurpose(why);
    const res = await run<StartResponse>('auth:start', { contact: email.trim(), purpose: why });
    if (!res) return;
    if (!res.ok) {
      if (res.retryInMs) {
        // We sent a code a moment ago (maybe before going back): let them type it.
        setResendAt(Date.now() + res.retryInMs);
        setSent((prev) =>
          prev && prev.destination === email.trim().toLowerCase()
            ? prev
            : { ok: true, channel: 'email', destination: email.trim().toLowerCase(), delivery: 'sent', resendInMs: res.retryInMs! },
        );
        setError('We sent you a code a moment ago. Enter it below.');
        setStep('code');
      }
      return;
    }
    setSent(res);
    setResendAt(Date.now() + res.resendInMs);
    setStep('code');
  };

  const verify = async (code: string) => {
    if (!sent) return false;
    const res = await run<SignedInResponse>('auth:verify', { contact: sent.destination, code });
    if (!res?.ok) return false;
    setToken(res.token);
    setError(null);
    if (purpose === 'reset') setStep('newpass');
    else if (!res.needsName && res.user.hasPassword) onSignedIn(res.token, res.user, false);
    else {
      // Remember the half-finished sign-up so a reload comes back to the profile step.
      if (res.needsName) onSignedIn(res.token, res.user, true);
      setStep('profile');
    }
    return true;
  };

  const finishProfile = async (p: ProfileInput) => {
    if (!token) return;
    const res = await run<Ack & { user: UserProfile }>('auth:profile', { token, ...p });
    if (res?.ok) onSignedIn(token, res.user, false);
  };

  const setNewPassword = async (password: string) => {
    if (!token) return;
    const res = await run<SignedInResponse>('auth:password', { token, password });
    if (!res?.ok) return;
    if (res.needsName) setStep('profile');
    else onSignedIn(token, res.user, false);
  };

  const emailField = (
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
        autoFocus={!email}
      />
    </label>
  );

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
          {step === 'login' && (
            <LoginStep
              appName={appName}
              emailField={emailField}
              email={email}
              busy={busy || !connected}
              connected={connected}
              error={error}
              notice={notice}
              onLogIn={logIn}
              onForgot={() => go('forgot')}
              onSignUp={() => go('signup')}
            />
          )}

          {(step === 'signup' || step === 'forgot') && (
            <>
              <BackButton onClick={() => go('login')}>Back to log in</BackButton>
              <StepIcon>{step === 'signup' ? <MessageCircle size={28} /> : <KeyRound size={28} />}</StepIcon>
              <h2 className="text-2xl font-semibold tracking-tight mb-1.5">{step === 'signup' ? `Join ${appName}` : 'Forgot your password?'}</h2>
              <p className="text-zinc-500 mb-6 leading-relaxed">
                {step === 'signup'
                  ? "Enter your email. We'll email you a 6-digit code to check it's really you. One account per email."
                  : "Enter the email you signed up with. We'll email you a code so you can choose a new password."}
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendCode(step === 'signup' ? 'signup' : 'reset');
                }}
                className="space-y-3"
              >
                {emailField}
                {error && <p className="text-sm text-rose-500">{error}</p>}
                <button type="submit" disabled={!email.trim() || busy || !connected} className={primaryButton}>
                  {!connected ? 'Connecting…' : busy ? 'Sending…' : 'Email me a code'}
                </button>
              </form>
              <p className="text-sm text-zinc-500 mt-6 text-center">
                {step === 'signup' ? 'Already have an account? ' : 'Remembered it? '}
                <button onClick={() => go('login')} className={linkButton}>
                  Log in
                </button>
              </p>
            </>
          )}

          {step === 'code' && sent && (
            <>
              <BackButton onClick={() => go(purpose === 'reset' ? 'forgot' : 'signup')}>Change email</BackButton>
              <StepIcon>
                <ShieldCheck size={28} />
              </StepIcon>
              <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Enter your code</h2>
              <p className="text-zinc-500 mb-6 leading-relaxed">
                {sent.delivery === 'sent' ? (
                  <>
                    We emailed a 6-digit code to{' '}
                    <span className="font-medium text-zinc-800 dark:text-zinc-200 break-all">{sent.destination}</span>. Check your spam folder if it's
                    not in your inbox.
                  </>
                ) : (
                  <>
                    Email sending isn't fully set up on this site yet, so the code for{' '}
                    <span className="font-medium text-zinc-800 dark:text-zinc-200 break-all">{sent.destination}</span> is shown here instead.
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
                  <button onClick={() => sendCode()} disabled={busy} className={`${linkButton} disabled:opacity-50`}>
                    Send a new code
                  </button>
                )}
              </div>
            </>
          )}

          {step === 'profile' && token && <ProfileStep token={token} busy={busy} error={error} setError={setError} onSave={finishProfile} />}

          {step === 'newpass' && (
            <>
              <StepIcon>
                <KeyRound size={28} />
              </StepIcon>
              <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Choose a new password</h2>
              <p className="text-zinc-500 mb-6 leading-relaxed">You'll use it with {sent?.destination || 'your email'} to log in. Other devices will be signed out.</p>
              <PasswordForm busy={busy} error={error} button="Save and log in" onSubmit={setNewPassword} />
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 text-sm text-zinc-500 hover:text-accent mb-5 cursor-pointer">
      <ArrowLeft size={16} /> {children}
    </button>
  );
}

function PasswordInput({
  value,
  onChange,
  autoComplete,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        className={`${field} pr-12`}
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={200}
        autoFocus={autoFocus}
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
        aria-label={show ? 'Hide password' : 'Show password'}
        title={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

function LoginStep({
  appName,
  emailField,
  email,
  busy,
  connected,
  error,
  notice,
  onLogIn,
  onForgot,
  onSignUp,
}: {
  appName: string;
  emailField: ReactNode;
  email: string;
  busy: boolean;
  connected: boolean;
  error: string | null;
  notice: string | null;
  onLogIn: (password: string) => void;
  onForgot: () => void;
  onSignUp: () => void;
}) {
  const [password, setPassword] = useState('');
  return (
    <>
      <StepIcon>
        <LogIn size={28} />
      </StepIcon>
      <h2 className="text-2xl font-semibold tracking-tight mb-1.5">Welcome to {appName}</h2>
      <p className="text-zinc-500 mb-6 leading-relaxed">Log in to chat with your friends and followers.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim() && password) onLogIn(password);
        }}
        className="space-y-3"
      >
        {emailField}
        <label className="block">
          <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">Password</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />
        </label>
        <div className="flex justify-end -mt-1">
          <button type="button" onClick={onForgot} className="text-sm font-medium text-accent hover:underline cursor-pointer">
            Forgot password?
          </button>
        </div>
        {notice && <p className="text-sm text-emerald-600">{notice}</p>}
        {error && <p className="text-sm text-rose-500">{error}</p>}
        <button type="submit" disabled={!email.trim() || !password || busy} className={primaryButton}>
          {!connected ? 'Connecting…' : busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="text-sm text-zinc-500 mt-6 text-center">
        New here?{' '}
        <button onClick={onSignUp} className={linkButton}>
          Create an account
        </button>
      </p>
      <a href="/admin" className="block text-xs text-zinc-400 hover:text-accent mt-4 text-center">
        Are you the owner? Sign in to your inbox
      </a>
    </>
  );
}

function PasswordForm({ busy, error, button, onSubmit }: { busy: boolean; error: string | null; button: string; onSubmit: (pw: string) => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const mismatch = !!again && again !== password;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (password.length >= MIN_PASSWORD && password === again) onSubmit(password);
      }}
      className="space-y-3"
    >
      <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder={`New password (at least ${MIN_PASSWORD} characters)`} autoFocus />
      <PasswordInput value={again} onChange={setAgain} autoComplete="new-password" placeholder="Type it again" />
      {mismatch && <p className="text-sm text-rose-500">The two passwords don't match.</p>}
      {error && <p className="text-sm text-rose-500">{error}</p>}
      <button type="submit" disabled={busy || password.length < MIN_PASSWORD || password !== again} className={primaryButton}>
        {busy ? 'Saving…' : button}
      </button>
    </form>
  );
}

interface ProfileInput {
  name: string;
  about: string;
  location: string;
  photoId?: string;
  password: string;
}

/** Last sign-up step: photo, name, about, where you are, and a password. */
function ProfileStep({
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
  const [password, setPassword] = useState('');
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
    if (!name.trim()) return setError('Please enter your name.');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
    onSave({ name: name.trim(), about: about.trim(), location: location.trim(), photoId: photo?.id, password });
  };

  return (
    <>
      <h2 className="text-2xl font-semibold tracking-tight mb-1.5">You're verified!</h2>
      <p className="text-zinc-500 mb-5 leading-relaxed">Set up your profile. Only your name and password are needed.</p>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center gap-4 mb-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="relative cursor-pointer group"
            aria-label="Add a profile photo"
            title="Add a profile photo"
          >
            <Avatar name={name.trim() || '?'} photo={photo?.preview} size="xl" />
            <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-accent text-white flex items-center justify-center ring-2 ring-white dark:ring-zinc-900">
              <Camera size={14} />
            </span>
          </button>
          <div className="text-sm text-zinc-500">
            {uploading ? 'Uploading photo…' : photo ? (
              <button type="button" onClick={() => setPhoto(null)} className="text-rose-500 hover:underline cursor-pointer">
                Remove photo
              </button>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} className={linkButton}>
                Add a profile photo
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
        </div>
        <Labeled label="Your name">
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Thabo Mokoena" maxLength={40} autoFocus />
        </Labeled>
        <Labeled label="About you (optional)">
          <input className={field} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="e.g. Music lover, Jozi events" maxLength={140} />
        </Labeled>
        <Labeled label="Where are you? (optional)">
          <input className={field} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Soweto, Johannesburg" maxLength={60} />
        </Labeled>
        <Labeled label="Password">
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder={`At least ${MIN_PASSWORD} characters`} />
        </Labeled>
        {error && <p className="text-sm text-rose-500">{error}</p>}
        <button type="submit" disabled={!name.trim() || password.length < MIN_PASSWORD || busy || uploading} className={primaryButton}>
          {busy ? 'Saving…' : 'Start chatting'}
        </button>
      </form>
    </>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300 mb-1.5 block">{label}</span>
      {children}
    </label>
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

