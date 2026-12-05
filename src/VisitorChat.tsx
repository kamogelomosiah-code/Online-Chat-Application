import { useCallback, useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import { AppFrame } from './components/AppFrame';
import { ThemeToggle } from './components/ThemeToggle';
import { SignUp } from './SignUp';
import MainApp from './MainApp';
import { createSocket } from './lib/socket';
import { useStoredState, useTheme } from './lib/prefs';
import { Settings, UserProfile } from './types';

/**
 * The public side of the site (`/`): sign up or sign in with a one-time code,
 * then the messenger itself.
 */
export default function VisitorChat() {
  const [theme, toggleTheme] = useTheme();
  const [token, setToken] = useStoredState<string | null>('session_token', null);
  const [user, setUser] = useStoredState<UserProfile | null>('session_user', null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [appName, setAppName] = useState('Chat');

  useEffect(() => {
    const s = createSocket();
    setSocket(s);
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    s.on('settings', (st: Settings) => st.appName && setAppName(st.appName));
    return () => {
      s.disconnect();
    };
  }, []);

  const clear = useCallback(() => {
    setToken(null);
    setUser(null);
  }, [setToken, setUser]);

  const signOut = useCallback(() => {
    socket?.emit('auth:logout', { token });
    // A fresh connection, so the server forgets who this tab was.
    socket?.disconnect().connect();
    clear();
  }, [socket, token, clear]);

  const signedUp = !!token && !!user?.name;

  if (signedUp && socket && token && user) {
    return <MainApp socket={socket} connected={connected} token={token} user={user} onSignOut={signOut} onSessionExpired={clear} />;
  }

  return (
    <AppFrame>
      <div className="flex-1 flex flex-col bg-white dark:bg-zinc-900">
        <header className="h-16 shrink-0 flex items-center justify-between px-4 bg-panel border-b border-black/5 dark:border-white/5">
          <span className="font-semibold text-accent">{appName}</span>
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </header>
        <SignUp
          socket={socket}
          connected={connected}
          appName={appName}
          pendingToken={token && user && !user.name ? token : null}
          onSignedIn={(t, u) => {
            setToken(t);
            setUser(u);
          }}
        />
      </div>
    </AppFrame>
  );
}
