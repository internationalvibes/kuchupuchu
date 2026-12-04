import { ChatMessage } from '../types';
import {
  isSocketConnected,
  registerSocketMessageHandler,
  registerSocketOpenHandler,
  sendSocketMessage,
} from './watchCounter';

export const GLOBAL_CHAT_ROOM = 'global-lounge';
const CHAT_NAME_KEY = 'ss_chat_name';

type RoomListener = (messages: ChatMessage[]) => void;
type ErrorListener = (message: string) => void;

const roomSubscribers = new Map<string, Set<RoomListener>>();
const roomCache = new Map<string, ChatMessage[]>();
const errorListeners = new Set<ErrorListener>();

let initialized = false;
let cleanupMessage: (() => void) | null = null;
let cleanupOpen: (() => void) | null = null;

function normalizeRoom(raw?: string | null): string {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned || cleaned === GLOBAL_CHAT_ROOM) return GLOBAL_CHAT_ROOM;
  return /^[a-z0-9-]{1,80}$/.test(cleaned) ? cleaned : GLOBAL_CHAT_ROOM;
}

function isValidChatMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.room === 'string' &&
    typeof v.author === 'string' &&
    typeof v.text === 'string' &&
    typeof v.createdAt === 'number'
  );
}

function emitRoom(room: string): void {
  const listeners = roomSubscribers.get(room);
  if (!listeners || listeners.size === 0) return;
  const list = roomCache.get(room) || [];
  for (const listener of listeners) {
    listener(list);
  }
}

function ensureSocketHooks(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  cleanupMessage = registerSocketMessageHandler((msg) => {
    if (msg.type === 'chat:sync') {
      const room = normalizeRoom(typeof msg.room === 'string' ? msg.room : GLOBAL_CHAT_ROOM);
      const incoming = Array.isArray(msg.messages)
        ? msg.messages.filter(isValidChatMessage)
        : [];
      roomCache.set(room, incoming.slice(-60));
      emitRoom(room);
    } else if (msg.type === 'chat:message') {
      const incomingMsg = msg.message;
      if (isValidChatMessage(incomingMsg)) {
        const room = normalizeRoom(incomingMsg.room);
        const current = roomCache.get(room) || [];
        if (!current.some((m) => m.id === incomingMsg.id)) {
          const next = [...current, incomingMsg].slice(-60);
          roomCache.set(room, next);
          emitRoom(room);
        }
      }
    } else if (msg.type === 'chat:error' && typeof msg.message === 'string') {
      for (const listener of errorListeners) {
        listener(msg.message);
      }
    }
  });

  cleanupOpen = registerSocketOpenHandler(() => {
    for (const room of roomSubscribers.keys()) {
      sendSocketMessage({ type: 'chat:join', room });
    }
  });
}

function maybeCleanupHooks(): void {
  if (roomSubscribers.size > 0 || errorListeners.size > 0) return;
  cleanupMessage?.();
  cleanupOpen?.();
  cleanupMessage = null;
  cleanupOpen = null;
  initialized = false;
}

async function hydrateRoomHttp(room: string): Promise<void> {
  if (typeof window === 'undefined' || !window.location.host) return;
  try {
    const res = await fetch(`/api/chat?room=${encodeURIComponent(room)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return;
    const data = await res.json();
    const incoming = Array.isArray(data?.messages)
      ? data.messages.filter(isValidChatMessage)
      : [];
    const existing = roomCache.get(room) || [];
    if (incoming.length >= existing.length) {
      roomCache.set(room, incoming.slice(-60));
      emitRoom(room);
    }
  } catch {
    // ignore offline error
  }
}

export function subscribeChatRoom(
  rawRoom: string,
  listener: RoomListener
): () => void {
  const room = normalizeRoom(rawRoom);
  ensureSocketHooks();

  let set = roomSubscribers.get(room);
  const isNewRoomSub = !set || set.size === 0;
  if (!set) {
    set = new Set<RoomListener>();
    roomSubscribers.set(room, set);
  }
  set.add(listener);

  listener(roomCache.get(room) || []);

  if (isNewRoomSub) {
    void hydrateRoomHttp(room);
    if (isSocketConnected()) {
      sendSocketMessage({ type: 'chat:join', room });
    }
  }

  return () => {
    const currentSet = roomSubscribers.get(room);
    if (currentSet) {
      currentSet.delete(listener);
      if (currentSet.size === 0) {
        roomSubscribers.delete(room);
        sendSocketMessage({ type: 'chat:leave', room });
      }
    }
    maybeCleanupHooks();
  };
}

export function subscribeChatErrors(listener: ErrorListener): () => void {
  ensureSocketHooks();
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
    maybeCleanupHooks();
  };
}

export function sendChatMessage(
  rawRoom: string,
  author: string,
  text: string
): boolean {
  const room = normalizeRoom(rawRoom);
  const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 280);
  if (!cleanText) return false;
  const cleanAuthor = author.replace(/\s+/g, ' ').trim().slice(0, 24) || 'Fan';
  return sendSocketMessage({
    type: 'chat:send',
    room,
    author: cleanAuthor,
    text: cleanText,
  });
}

export function getSavedChatName(): string {
  try {
    const saved = localStorage.getItem(CHAT_NAME_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 24);
  } catch {
    // ignore storage errors
  }
  return `Fan-${Math.floor(100 + Math.random() * 899)}`;
}

export function saveChatName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 24) || 'Fan';
  try {
    localStorage.setItem(CHAT_NAME_KEY, clean);
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function formatChatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
