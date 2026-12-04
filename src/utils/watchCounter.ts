export interface WatchCountsState {
  totalOnline: number;
  totalWatching: number;
  matches: Record<string, number>;
}

type Listener = (state: WatchCountsState) => void;
type SocketMessageListener = (msg: Record<string, unknown>) => void;
type SocketOpenListener = () => void;

const listeners = new Set<Listener>();
const socketMessageListeners = new Set<SocketMessageListener>();
const socketOpenListeners = new Set<SocketOpenListener>();

let state: WatchCountsState = {
  totalOnline: 0,
  totalWatching: 0,
  matches: {},
};

let ws: WebSocket | null = null;
let reconnectTimer: number | null = null;
let fallbackPollTimer: number | null = null;
let reconnectAttempt = 0;
let activeMatchSlug: string | null = null;
let started = false;

function notify(): void {
  for (const listener of listeners) {
    listener(state);
  }
}

function applySnapshot(data: Partial<WatchCountsState>): void {
  const totalOnline =
    typeof data.totalOnline === 'number' && data.totalOnline >= 0
      ? data.totalOnline
      : state.totalOnline;
  const totalWatching =
    typeof data.totalWatching === 'number' && data.totalWatching >= 0
      ? data.totalWatching
      : state.totalWatching;
  const matches =
    data.matches && typeof data.matches === 'object' ? data.matches : state.matches;

  state = { totalOnline, totalWatching, matches };
  notify();
}

export function sendSocketMessage(payload: Record<string, unknown>): boolean {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function isSocketConnected(): boolean {
  return Boolean(ws && ws.readyState === WebSocket.OPEN);
}

export function registerSocketMessageHandler(
  handler: SocketMessageListener
): () => void {
  socketMessageListeners.add(handler);
  ensureStarted();
  return () => {
    socketMessageListeners.delete(handler);
    maybeTeardownSocket();
  };
}

export function registerSocketOpenHandler(
  handler: SocketOpenListener
): () => void {
  socketOpenListeners.add(handler);
  if (isSocketConnected()) {
    handler();
  }
  return () => {
    socketOpenListeners.delete(handler);
  };
}

async function fetchHttpFallback(): Promise<void> {
  if (typeof window === 'undefined' || !window.location.host) return;
  try {
    const res = await fetch('/api/watch-counts', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    applySnapshot(data);
  } catch {
    // ignore network error when running without backend
  }
}

function hasAnySubscribers(): boolean {
  return listeners.size > 0 || socketMessageListeners.size > 0;
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null || !hasAnySubscribers()) return;
  const delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttempt));
  reconnectAttempt = Math.min(reconnectAttempt + 1, 4);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connectSocket();
  }, delay);
}

function connectSocket(): void {
  if (typeof window === 'undefined' || !window.location.host) return;
  if (
    ws &&
    (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  try {
    const socket = new WebSocket(`${wsProto}//${window.location.host}/ws/watch-count`);
    ws = socket;

    socket.onopen = () => {
      reconnectAttempt = 0;
      if (fallbackPollTimer !== null) {
        window.clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
      if (activeMatchSlug) {
        sendSocketMessage({ type: 'watch:join', matchSlug: activeMatchSlug });
      }
      for (const listener of socketOpenListeners) {
        listener();
      }
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'watch:sync' || msg.type === 'watch:update') {
          applySnapshot(msg);
        }
        for (const handler of socketMessageListeners) {
          handler(msg as Record<string, unknown>);
        }
      } catch {
        // ignore malformed message
      }
    };

    socket.onclose = () => {
      if (ws === socket) ws = null;
      if (hasAnySubscribers()) {
        if (fallbackPollTimer === null) {
          fallbackPollTimer = window.setInterval(fetchHttpFallback, 8000);
        }
        scheduleReconnect();
      }
    };

    socket.onerror = () => {
      // onclose handles cleanup & reconnect
    };
  } catch {
    scheduleReconnect();
  }
}

function ensureStarted(): void {
  if (typeof window === 'undefined') return;
  if (!started) {
    started = true;
    void fetchHttpFallback();
  }
  connectSocket();
}

function maybeTeardownSocket(): void {
  if (hasAnySubscribers()) return;
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (fallbackPollTimer !== null) {
    window.clearInterval(fallbackPollTimer);
    fallbackPollTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {
      // ignore
    }
    ws = null;
  }
  started = false;
}

export function subscribeWatchCounts(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  ensureStarted();

  return () => {
    listeners.delete(listener);
    maybeTeardownSocket();
  };
}

export function setWatchingMatch(matchSlug: string | null): void {
  const next = matchSlug ? matchSlug.trim().toLowerCase() : null;
  if (activeMatchSlug === next) return;
  activeMatchSlug = next;
  if (next) {
    sendSocketMessage({ type: 'watch:join', matchSlug: next });
  } else {
    sendSocketMessage({ type: 'watch:leave' });
  }
}

export function formatWatchCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.floor(count));
}

