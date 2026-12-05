import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ChatBanRecord,
  ChatGlobalConfig,
  ChatMessage,
  ChatReplyMeta,
  ReactionKey,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_CHAT_CONFIG,
  getPasscodeProof,
  isGoogleAdminActive,
  isPasscodeAdminActive,
} from './adminModeration';
import { isAllowedGifUrl, validateChatSubmission } from './chatModeration';

export { isAllowedGifUrl };

export const GLOBAL_CHAT_ROOM = 'global-lounge';
const CHAT_NAME_KEY = 'ss_chat_name';
const SENDER_ID_KEY = 'ss_chat_sender_id';
const MESSAGE_LIMIT = 50;

export const REACTION_OPTIONS: { key: ReactionKey; emoji: string; label: string }[] = [
  { key: 'fire', emoji: '🔥', label: 'Fire' },
  { key: 'heart', emoji: '❤️', label: 'Love' },
  { key: 'laugh', emoji: '😂', label: 'Haha' },
  { key: 'clap', emoji: '👏', label: 'Clap' },
  { key: 'cricket', emoji: '🏏', label: 'Sixer' },
  { key: 'football', emoji: '⚽', label: 'Goal' },
  { key: 'wow', emoji: '🤯', label: 'Unreal' },
];

export interface SportsGifItem {
  id: string;
  label: string;
  category: 'cricket' | 'football' | 'hype';
  url: string;
  keywords: string;
}

export const SPORTS_GIFS: SportsGifItem[] = [
  { id: 'goal', label: 'GOAL!', category: 'football', url: '/gifs/goal.gif', keywords: 'goal football soccer net score' },
  { id: 'sixer', label: 'MAXIMUM 6!', category: 'cricket', url: '/gifs/sixer.gif', keywords: 'six sixer cricket bat boundary' },
  { id: 'wicket', label: 'OUT!!', category: 'cricket', url: '/gifs/wicket.gif', keywords: 'out wicket bowled stumps cricket' },
  { id: 'save', label: 'WHAT A SAVE!', category: 'football', url: '/gifs/save.gif', keywords: 'save keeper goalkeeper football' },
  { id: 'red-card', label: 'RED CARD!', category: 'football', url: '/gifs/red-card.gif', keywords: 'red card foul referee football' },
  { id: 'hype', label: 'PURE HYPE', category: 'hype', url: '/gifs/hype.gif', keywords: 'hype fire lit energy crowd' },
  { id: 'trophy', label: 'CHAMPIONS', category: 'hype', url: '/gifs/trophy.gif', keywords: 'trophy champion win cup winner' },
  { id: 'clutch', label: 'CLUTCH!', category: 'hype', url: '/gifs/clutch.gif', keywords: 'clutch ice veins bolt finish' },
  { id: 'unreal', label: 'UNREAL!!', category: 'hype', url: '/gifs/unreal.gif', keywords: 'unreal mind blown wow shock' },
  { id: 'clap', label: 'PURE CLASS', category: 'hype', url: '/gifs/clap.gif', keywords: 'clap applause standing ovation class' },
  { id: 'lets-go', label: "LET'S GO!", category: 'hype', url: '/gifs/lets-go.gif', keywords: 'lets go comeback momentum' },
  { id: 'gg', label: 'GG WELL PLAYED', category: 'hype', url: '/gifs/gg.gif', keywords: 'gg good game full time respect' },
];

type RoomListener = (messages: ChatMessage[]) => void;
type ErrorListener = (message: string) => void;
type ConfigListener = (config: ChatGlobalConfig) => void;
type SelfBanListener = (ban: ChatBanRecord | null) => void;

interface RoomEntry {
  listeners: Set<RoomListener>;
  messages: ChatMessage[];
  unsubscribe: (() => void) | null;
}

const roomEntries = new Map<string, RoomEntry>();
const errorListeners = new Set<ErrorListener>();
const configListeners = new Set<ConfigListener>();
const selfBanListeners = new Set<SelfBanListener>();

let currentConfig: ChatGlobalConfig = { ...DEFAULT_CHAT_CONFIG };
let configUnsub: (() => void) | null = null;

let currentSelfBan: ChatBanRecord | null = null;
let selfBanUnsub: (() => void) | null = null;

let lastSendAt = 0;
const recentSentHistory: { text: string; at: number }[] = [];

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

function parseReactions(raw: unknown): Partial<Record<ReactionKey, string[]>> {
  const out: Partial<Record<ReactionKey, string[]>> = {};
  if (!raw || typeof raw !== 'object') return out;
  const obj = raw as Record<string, unknown>;
  for (const opt of REACTION_OPTIONS) {
    const arr = obj[opt.key];
    if (Array.isArray(arr)) {
      const clean = arr
        .filter((x): x is string => typeof x === 'string' && x.length > 0)
        .slice(0, 100);
      if (clean.length > 0) {
        out[opt.key] = clean;
      }
    }
  }
  return out;
}

function parseReplyTo(raw: unknown): ChatReplyMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.id === 'string' &&
    typeof r.author === 'string' &&
    typeof r.text === 'string'
  ) {
    return {
      id: r.id,
      author: r.author.slice(0, 24),
      text: r.text.slice(0, 140),
    };
  }
  return undefined;
}

function emitError(message: string): void {
  for (const listener of errorListeners) {
    listener(message);
  }
}

function ensureGlobalConfigSub(): void {
  if (configUnsub) return;
  configUnsub = onSnapshot(
    doc(db, 'chat_config', 'global'),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        currentConfig = {
          locked: Boolean(d.locked),
          slowModeSeconds:
            typeof d.slowModeSeconds === 'number' &&
            d.slowModeSeconds >= 3 &&
            d.slowModeSeconds <= 120
              ? d.slowModeSeconds
              : 3,
          allowGifs: d.allowGifs !== false,
          allowCustomGifUrls: d.allowCustomGifUrls !== false,
          blockedWords: Array.isArray(d.blockedWords)
            ? d.blockedWords.filter((x): x is string => typeof x === 'string')
            : [],
          pinnedText: typeof d.pinnedText === 'string' ? d.pinnedText : '',
          pinnedAuthor: typeof d.pinnedAuthor === 'string' ? d.pinnedAuthor : '',
          updatedAt:
            d.updatedAt && typeof d.updatedAt.toMillis === 'function'
              ? d.updatedAt.toMillis()
              : 0,
          updatedByUid: typeof d.updatedByUid === 'string' ? d.updatedByUid : '',
        };
      } else {
        currentConfig = { ...DEFAULT_CHAT_CONFIG };
      }
      for (const listener of configListeners) {
        listener(currentConfig);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'chat_config/global');
      } catch {
        // Logged cleanly
      }
    }
  );
}

export function subscribeChatConfig(listener: ConfigListener): () => void {
  configListeners.add(listener);
  listener(currentConfig);
  ensureGlobalConfigSub();
  return () => {
    configListeners.delete(listener);
    if (configListeners.size === 0) {
      configUnsub?.();
      configUnsub = null;
    }
  };
}

function ensureSelfBanSub(): void {
  if (selfBanUnsub) return;
  const senderId = getChatSenderId();
  selfBanUnsub = onSnapshot(
    doc(db, 'chat_bans', senderId),
    (snap) => {
      if (!snap.exists()) {
        currentSelfBan = null;
      } else {
        const d = snap.data();
        const expiresAt =
          d.expiresAt && typeof d.expiresAt.toMillis === 'function'
            ? d.expiresAt.toMillis()
            : null;
        if (expiresAt !== null && expiresAt <= Date.now()) {
          currentSelfBan = null;
        } else {
          currentSelfBan = {
            senderId,
            author: typeof d.author === 'string' ? d.author : 'Fan',
            reason: typeof d.reason === 'string' ? d.reason : 'Muted by admin',
            bannedByUid: typeof d.bannedByUid === 'string' ? d.bannedByUid : '',
            expiresAt,
            createdAt:
              d.createdAt && typeof d.createdAt.toMillis === 'function'
                ? d.createdAt.toMillis()
                : Date.now(),
          };
        }
      }
      for (const listener of selfBanListeners) {
        listener(currentSelfBan);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `chat_bans/${senderId}`);
      } catch {
        // Logged cleanly
      }
    }
  );
}

export function subscribeSelfBanStatus(listener: SelfBanListener): () => void {
  selfBanListeners.add(listener);
  listener(currentSelfBan);
  ensureSelfBanSub();
  return () => {
    selfBanListeners.delete(listener);
    if (selfBanListeners.size === 0) {
      selfBanUnsub?.();
      selfBanUnsub = null;
    }
  };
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
        if (typeof data.author !== 'string' || typeof data.text !== 'string') {
          return;
        }
        const createdAt =
          data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? data.createdAt.toMillis()
            : Date.now();
        const gifUrl =
          typeof data.gifUrl === 'string' && isAllowedGifUrl(data.gifUrl, true, true)
            ? data.gifUrl
            : undefined;
        parsed.push({
          id: typeof data.id === 'string' ? data.id : docSnap.id,
          room: typeof data.room === 'string' ? data.room : room,
          author: data.author.slice(0, 24),
          text: data.text.slice(0, 280),
          senderId: typeof data.senderId === 'string' ? data.senderId : undefined,
          authorUid: typeof data.authorUid === 'string' ? data.authorUid : undefined,
          isAdmin: data.isAdmin === true,
          gifUrl,
          replyTo: parseReplyTo(data.replyTo),
          reactions: parseReactions(data.reactions),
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

export interface SendChatOptions {
  gifUrl?: string;
  replyTo?: ChatReplyMeta | null;
  asAdmin?: boolean;
}

export function getRemainingCooldownSeconds(isAdminUser = false): number {
  if (isAdminUser) return 0;
  const cooldownMs = Math.max(3, currentConfig.slowModeSeconds || 3) * 1000;
  const elapsed = Date.now() - lastSendAt;
  if (elapsed >= cooldownMs) return 0;
  return Math.ceil((cooldownMs - elapsed) / 1000);
}

export function sendChatMessage(
  rawRoom: string,
  author: string,
  text: string,
  options?: SendChatOptions
): boolean {
  const room = normalizeRoom(rawRoom);
  const isGoogleAdmin = Boolean(options?.asAdmin && isGoogleAdminActive());
  const passcodeProof =
    options?.asAdmin && !isGoogleAdmin && isPasscodeAdminActive()
      ? getPasscodeProof()
      : null;
  const asAdmin = isGoogleAdmin || Boolean(passcodeProof);

  if (!asAdmin && currentConfig.locked) {
    emitError('Live chat is currently locked by an admin.');
    return false;
  }

  if (
    !asAdmin &&
    currentSelfBan &&
    (currentSelfBan.expiresAt === null || currentSelfBan.expiresAt > Date.now())
  ) {
    emitError(`You are muted from chat: ${currentSelfBan.reason}`);
    return false;
  }

  const remaining = getRemainingCooldownSeconds(asAdmin);
  if (remaining > 0) {
    emitError(`Slow mode active: wait ${remaining}s before sending again.`);
    return false;
  }

  const validation = validateChatSubmission({
    author,
    text,
    gifUrl: options?.gifUrl,
    customBlockedWords: currentConfig.blockedWords,
    allowGifs: asAdmin ? true : currentConfig.allowGifs,
    allowCustomGifUrls: asAdmin ? true : currentConfig.allowCustomGifUrls,
    bypassSpamChecks: asAdmin,
    recentHistory: recentSentHistory,
  });

  if (validation.ok === false) {
    emitError(validation.reason);
    return false;
  }

  const now = Date.now();
  lastSendAt = now;
  if (validation.cleanText) {
    recentSentHistory.push({ text: validation.cleanText, at: now });
    while (recentSentHistory.length > 8) recentSentHistory.shift();
  }

  const messageId = generateId('msg');
  const senderId = getChatSenderId();
  const docPath = `chat_rooms/${room}/messages/${messageId}`;

  const payload: Record<string, unknown> = {
    id: messageId,
    room,
    author: validation.cleanAuthor,
    text: validation.cleanText,
    senderId,
    reactions: {},
    createdAt: serverTimestamp(),
  };

  if (isGoogleAdmin && auth.currentUser) {
    payload.isAdmin = true;
    payload.authorUid = auth.currentUser.uid;
  } else if (passcodeProof) {
    payload.isAdmin = true;
  }

  if (validation.validGifUrl) {
    payload.gifUrl = validation.validGifUrl;
  }

  if (
    options?.replyTo &&
    /^[a-zA-Z0-9_-]{8,64}$/.test(options.replyTo.id)
  ) {
    const snippet =
      options.replyTo.text
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140) || 'GIF';
    const replyCheck = validateChatSubmission({
      author: options.replyTo.author || 'Fan',
      text: snippet,
      bypassSpamChecks: true,
      customBlockedWords: currentConfig.blockedWords,
    });
    if (replyCheck.ok) {
      payload.replyTo = {
        id: options.replyTo.id,
        author: replyCheck.cleanAuthor,
        text: replyCheck.cleanText || 'GIF',
      };
    }
  }

  const batch = writeBatch(db);
  if (passcodeProof) {
    batch.set(doc(db, 'admin_proofs', `msg_${messageId}`), {
      proof: passcodeProof,
      targetId: messageId,
      createdAt: serverTimestamp(),
    });
  }
  batch.set(doc(db, 'chat_rooms', room, 'messages', messageId), payload);
  batch.set(doc(db, 'chat_senders', senderId), {
    senderId,
    lastSentAt: serverTimestamp(),
  });

  void batch.commit().catch((error) => {
    const rawMsg = error instanceof Error ? error.message.toLowerCase() : '';
    let friendly = 'Message rejected by chat rules. Avoid spam, URLs, or profanity.';
    if (rawMsg.includes('quota')) {
      friendly = 'Daily live chat limit reached. Please try again later.';
    } else if (currentConfig.locked && !asAdmin) {
      friendly = 'Live chat is locked by an admin.';
    } else if (currentSelfBan && !asAdmin) {
      friendly = `Muted from chat: ${currentSelfBan.reason}`;
    }
    emitError(friendly);
    try {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    } catch {
      // Logged cleanly by handleFirestoreError
    }
  });

  return true;
}

export async function toggleChatReaction(
  rawRoom: string,
  messageId: string,
  reactionKey: ReactionKey,
  currentlyReacted: boolean
): Promise<void> {
  if (currentConfig.locked) {
    emitError('Chat is locked by an admin.');
    return;
  }
  const room = normalizeRoom(rawRoom);
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(messageId)) return;
  const senderId = getChatSenderId();
  const docPath = `chat_rooms/${room}/messages/${messageId}`;
  const docRef = doc(db, 'chat_rooms', room, 'messages', messageId);

  try {
    await updateDoc(docRef, {
      [`reactions.${reactionKey}`]: currentlyReacted
        ? arrayRemove(senderId)
        : arrayUnion(senderId),
    });
  } catch (error) {
    emitError('Could not update reaction right now.');
    try {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    } catch {
      // Logged cleanly by handleFirestoreError
    }
  }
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
