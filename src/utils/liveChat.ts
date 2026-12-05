import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { ChatMessage } from '../types';
import { db, handleFirestoreError, OperationType } from '../firebase';

export const GLOBAL_CHAT_ROOM = 'global-lounge';
const CHAT_NAME_KEY = 'ss_chat_name';
const SENDER_ID_KEY = 'ss_chat_sender_id';
const RATE_LIMIT_MS = 450;
const MESSAGE_LIMIT = 50;

type RoomListener = (messages: ChatMessage[]) => void;
type ErrorListener = (message: string) => void;

interface RoomEntry {
  listeners: Set<RoomListener>;
  messages: ChatMessage[];
  unsubscribe: (() => void) | null;
}

const roomEntries = new Map<string, RoomEntry>();
const errorListeners = new Set<ErrorListener>();
let lastSendAt = 0;

function normalizeRoom(raw?: string | null): string {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned || cleaned === GLOBAL_CHAT_ROOM) return GLOBAL_CHAT_ROOM;
  return /^[a-z0-9-]{1,80}$/.test(cleaned) ? cleaned : GLOBAL_CHAT_ROOM;
}

function generateId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${raw}`.slice(0, 48);
}

export function getChatSenderId(): string {
  try {
    const existing = localStorage.getItem(SENDER_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const created = generateId('fan');
    localStorage.setItem(SENDER_ID_KEY, created);
    return created;
  } catch {
    return generateId('fan');
  }
}

function emitError(message: string): void {
  for (const listener of errorListeners) {
    listener(message);
  }
}

function attachRoomSubscription(room: string, entry: RoomEntry): void {
  const path = `chat_rooms/${room}/messages`;
  const q = query(
    collection(db, 'chat_rooms', room, 'messages'),
    where('createdAt', '>', Timestamp.fromMillis(0)),
    orderBy('createdAt', 'desc'),
    limit(MESSAGE_LIMIT)
  );

  entry.unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      const parsed: ChatMessage[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (
          typeof data.author !== 'string' ||
          typeof data.text !== 'string'
        ) {
          return;
        }
        const createdAt =
          data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? data.createdAt.toMillis()
            : Date.now();
        parsed.push({
          id: typeof data.id === 'string' ? data.id : docSnap.id,
          room: typeof data.room === 'string' ? data.room : room,
          author: data.author.slice(0, 24),
          text: data.text.slice(0, 280),
          senderId: typeof data.senderId === 'string' ? data.senderId : undefined,
          createdAt,
        });
      });

      parsed.sort((a, b) => a.createdAt - b.createdAt);
      entry.messages = parsed;
      for (const listener of entry.listeners) {
        listener(parsed);
      }
    },
    (error) => {
      emitError('Unable to sync live chat right now.');
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Error already reported cleanly to error listeners and logged
      }
    }
  );
}

export function subscribeChatRoom(
  rawRoom: string,
  listener: RoomListener
): () => void {
  const room = normalizeRoom(rawRoom);
  let entry = roomEntries.get(room);
  if (!entry) {
    entry = {
      listeners: new Set<RoomListener>(),
      messages: [],
      unsubscribe: null,
    };
    roomEntries.set(room, entry);
  }

  entry.listeners.add(listener);
  listener(entry.messages);

  if (!entry.unsubscribe) {
    attachRoomSubscription(room, entry);
  }

  return () => {
    const current = roomEntries.get(room);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      current.unsubscribe?.();
      current.unsubscribe = null;
      roomEntries.delete(room);
    }
  };
}

export function subscribeChatErrors(listener: ErrorListener): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export function sendChatMessage(
  rawRoom: string,
  author: string,
  text: string
): boolean {
  const room = normalizeRoom(rawRoom);
  const cleanText = text
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  if (!cleanText) return false;

  const now = Date.now();
  if (now - lastSendAt < RATE_LIMIT_MS) {
    emitError('Please wait a moment before sending another message.');
    return false;
  }
  lastSendAt = now;

  const cleanAuthor =
    author
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24) || 'Fan';

  const messageId = generateId('msg');
  const senderId = getChatSenderId();
  const docPath = `chat_rooms/${room}/messages/${messageId}`;

  void setDoc(doc(db, 'chat_rooms', room, 'messages', messageId), {
    id: messageId,
    room,
    author: cleanAuthor,
    text: cleanText,
    senderId,
    createdAt: serverTimestamp(),
  }).catch((error) => {
    const msg =
      error instanceof Error && error.message.toLowerCase().includes('quota')
        ? 'Daily live chat limit reached. Please try again later.'
        : 'Could not send message. Check your connection and try again.';
    emitError(msg);
    try {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    } catch {
      // Logged cleanly by handleFirestoreError
    }
  });

  return true;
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
