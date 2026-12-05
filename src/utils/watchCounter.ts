import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';

export interface WatchCountsState {
  totalOnline: number;
  totalWatching: number;
  matches: Record<string, number>;
}

type Listener = (state: WatchCountsState) => void;

const PRESENCE_COLLECTION = 'presence';
const SESSION_KEY = 'ss_presence_session_id';
const HEARTBEAT_MS = 45_000;
const STALE_WINDOW_MS = 95_000;
const QUERY_REANCHOR_MS = 120_000;
const SLUG_RE = /^[a-z0-9-]{1,80}$/;

const listeners = new Set<Listener>();
const cachedSessions = new Map<string, { matchSlug: string; updatedAtMs: number }>();

let state: WatchCountsState = {
  totalOnline: 0,
  totalWatching: 0,
  matches: {},
};

let activeMatchSlug = '';
let lastHeartbeatWriteAt = 0;
let started = false;
let unsubscribeSnapshot: (() => void) | null = null;
let heartbeatTimer: number | null = null;
let pruneTimer: number | null = null;
let reanchorTimer: number | null = null;
let listenersBound = false;

function generateSessionId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `ss_${randomPart}`.slice(0, 48);
}

function getPresenceSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const created = generateSessionId();
    sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return generateSessionId();
  }
}

const sessionId = typeof window !== 'undefined' ? getPresenceSessionId() : 'ss_server_idle';

function sanitizeMatchSlug(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim().toLowerCase().slice(0, 80);
  return SLUG_RE.test(cleaned) ? cleaned : '';
}

function notify(): void {
  for (const listener of listeners) {
    listener(state);
  }
}

function recomputeCounts(): void {
  const now = Date.now();
  const matches: Record<string, number> = {};
  let totalOnline = 0;
  let totalWatching = 0;

  for (const [id, entry] of cachedSessions.entries()) {
    if (now - entry.updatedAtMs > STALE_WINDOW_MS) {
      cachedSessions.delete(id);
      continue;
    }
    totalOnline += 1;
    if (entry.matchSlug) {
      totalWatching += 1;
      matches[entry.matchSlug] = (matches[entry.matchSlug] || 0) + 1;
    }
  }

  if (started) {
    totalOnline = Math.max(1, totalOnline);
    if (activeMatchSlug) {
      totalWatching = Math.max(1, totalWatching);
      matches[activeMatchSlug] = Math.max(1, matches[activeMatchSlug] || 0);
    }
  }

  state = { totalOnline, totalWatching, matches };
  notify();
}

async function writePresenceHeartbeat(force = false): Promise<void> {
  if (!started || typeof window === 'undefined') return;
  if (!force && document.visibilityState === 'hidden') return;

  const now = Date.now();
  if (!force && now - lastHeartbeatWriteAt < 10_000) return;
  lastHeartbeatWriteAt = now;

  const docPath = `${PRESENCE_COLLECTION}/${sessionId}`;
  try {
    await setDoc(doc(db, PRESENCE_COLLECTION, sessionId), {
      sessionId,
      matchSlug: activeMatchSlug,
      updatedAt: serverTimestamp(),
    });
    cachedSessions.set(sessionId, {
      matchSlug: activeMatchSlug,
      updatedAtMs: now,
    });
    recomputeCounts();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    } catch {
      // Keep UI running gracefully if Firestore is temporarily unreachable
    }
  }
}

function removePresenceOnExit(): void {
  if (!started) return;
  try {
    void deleteDoc(doc(db, PRESENCE_COLLECTION, sessionId)).catch(() => {
      // Ignore cleanup errors during page unload
    });
  } catch {
    // ignore
  }
}

function attachPresenceListener(): void {
  if (unsubscribeSnapshot) {
    unsubscribeSnapshot();
    unsubscribeSnapshot = null;
  }

  const cutoff = Timestamp.fromMillis(Date.now() - STALE_WINDOW_MS);
  const q = query(
    collection(db, PRESENCE_COLLECTION),
    where('updatedAt', '>=', cutoff),
    limit(300)
  );

  unsubscribeSnapshot = onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      cachedSessions.clear();
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const sid = typeof data.sessionId === 'string' ? data.sessionId : docSnap.id;
        const slug = sanitizeMatchSlug(
          typeof data.matchSlug === 'string' ? data.matchSlug : ''
        );
        const ts =
          data.updatedAt && typeof data.updatedAt.toMillis === 'function'
            ? data.updatedAt.toMillis()
            : now;
        if (now - ts <= STALE_WINDOW_MS) {
          cachedSessions.set(sid, { matchSlug: slug, updatedAtMs: ts });
        }
      });
      recomputeCounts();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PRESENCE_COLLECTION);
      } catch {
        // Keep current cached counts visible if listener encounters transient error
      }
    }
  );
}

const onVisibilityChange = () => {
  if (document.visibilityState === 'visible' && started) {
    if (Date.now() - lastHeartbeatWriteAt >= 30_000) {
      void writePresenceHeartbeat(true);
    }
  }
};

const onPageHide = () => {
  removePresenceOnExit();
};

function ensureStarted(): void {
  if (typeof window === 'undefined' || started) return;
  started = true;

  attachPresenceListener();
  void writePresenceHeartbeat(true);

  heartbeatTimer = window.setInterval(() => {
    void writePresenceHeartbeat(false);
  }, HEARTBEAT_MS);

  pruneTimer = window.setInterval(() => {
    recomputeCounts();
  }, 15_000);

  reanchorTimer = window.setInterval(() => {
    if (started && document.visibilityState === 'visible') {
      attachPresenceListener();
    }
  }, QUERY_REANCHOR_MS);

  if (!listenersBound) {
    listenersBound = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
  }
}

function teardownIfUnused(): void {
  if (listeners.size > 0) return;
  removePresenceOnExit();
  started = false;

  if (unsubscribeSnapshot) {
    unsubscribeSnapshot();
    unsubscribeSnapshot = null;
  }
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (pruneTimer !== null) {
    window.clearInterval(pruneTimer);
    pruneTimer = null;
  }
  if (reanchorTimer !== null) {
    window.clearInterval(reanchorTimer);
    reanchorTimer = null;
  }
  if (listenersBound) {
    listenersBound = false;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
  }
}

export function subscribeWatchCounts(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  ensureStarted();

  return () => {
    listeners.delete(listener);
    teardownIfUnused();
  };
}

export function setWatchingMatch(matchSlug: string | null): void {
  const next = sanitizeMatchSlug(matchSlug);
  if (activeMatchSlug === next) return;
  activeMatchSlug = next;
  if (started) {
    void writePresenceHeartbeat(true);
  }
}

export function formatWatchCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.floor(count));
}
