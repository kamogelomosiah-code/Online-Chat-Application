import { io, Socket } from 'socket.io-client';

/**
 * Where the chat server lives. Normally the same origin that served the page,
 * but it can be pointed elsewhere with VITE_SERVER_URL at build time (handy
 * when the frontend is hosted on a static host such as GitHub Pages).
 */
export function getServerUrl() {
  const fromEnv = (import.meta as any).env?.VITE_SERVER_URL as string | undefined;
  return fromEnv || localStorage.getItem('relay_server_url') || window.location.origin;
}

export function createSocket(): Socket {
  return io(getServerUrl(), {
    transports: ['websocket', 'polling'],
    reconnection: true,
  });
}

/** Emit with an acknowledgement, as a promise. */
export function request<T>(socket: Socket, event: string, payload: unknown, timeoutMs = 10000): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(timeoutMs).emit(event, payload, (err: Error | null, res: T) => {
      if (err) reject(new Error('The server did not answer. Check your connection.'));
      else resolve(res);
    });
  });
}
