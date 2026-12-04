import http from 'http';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface ClientPresence {
  matchSlug: string | null;
  chatRooms: Set<string>;
  lastChatAt: number;
  alive: boolean;
}

interface WatchSnapshot {
  totalOnline: number;
  totalWatching: number;
  matches: Record<string, number>;
}

interface ChatMessageRecord {
  id: string;
  room: string;
  author: string;
  text: string;
  createdAt: number;
}

const GLOBAL_CHAT_ROOM = 'global-lounge';
const MAX_CHAT_HISTORY = 60;
const MAX_CHAT_ROOMS = 150;
const CHAT_RATE_LIMIT_MS = 450;

const clients = new Map<WebSocket, ClientPresence>();
const chatRooms = new Map<string, ChatMessageRecord[]>();
const SLUG_RE = /^[a-z0-9-]{1,80}$/;

function sanitizeSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SLUG_RE.test(trimmed) ? trimmed : null;
}

function sanitizeChatRoom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === GLOBAL_CHAT_ROOM) return GLOBAL_CHAT_ROOM;
  return SLUG_RE.test(trimmed) ? trimmed : null;
}

function sanitizeAuthor(raw: unknown): string {
  if (typeof raw !== 'string') return 'Fan';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || 'Fan';
}

function sanitizeMessageText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  return cleaned.length > 0 ? cleaned : null;
}

function getRoomMessages(room: string): ChatMessageRecord[] {
  return chatRooms.get(room) || [];
}

function appendRoomMessage(room: string, record: ChatMessageRecord): void {
  let list = chatRooms.get(room);
  if (!list) {
    if (chatRooms.size >= MAX_CHAT_ROOMS) {
      for (const existingKey of chatRooms.keys()) {
        if (existingKey !== GLOBAL_CHAT_ROOM) {
          chatRooms.delete(existingKey);
          break;
        }
      }
    }
    list = [];
    chatRooms.set(room, list);
  }
  list.push(record);
  if (list.length > MAX_CHAT_HISTORY) {
    list.splice(0, list.length - MAX_CHAT_HISTORY);
  }
}

function broadcastChatMessage(room: string, message: ChatMessageRecord): void {
  const payload = JSON.stringify({
    type: 'chat:message',
    room,
    message,
  });
  for (const [ws, st] of clients.entries()) {
    if (st.chatRooms.has(room) && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(payload);
      } catch {
        // ignore closed socket mid-broadcast
      }
    }
  }
}

function buildSnapshot(): WatchSnapshot {
  const matches: Record<string, number> = {};
  let totalWatching = 0;

  for (const state of clients.values()) {
    if (state.matchSlug) {
      totalWatching += 1;
      matches[state.matchSlug] = (matches[state.matchSlug] || 0) + 1;
    }
  }

  return {
    totalOnline: clients.size,
    totalWatching,
    matches,
  };
}

let broadcastQueued = false;

function broadcastWatchUpdate(): void {
  if (broadcastQueued) return;
  broadcastQueued = true;
  queueMicrotask(() => {
    broadcastQueued = false;
    const payload = JSON.stringify({
      type: 'watch:update',
      ...buildSnapshot(),
    });
    for (const [ws] of clients.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(payload);
        } catch {
          // ignore closed socket mid-broadcast
        }
      }
    }
  });
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/watch-counts', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildSnapshot());
  });

  app.get('/api/chat', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const room = sanitizeChatRoom(req.query.room) || GLOBAL_CHAT_ROOM;
    res.json({
      room,
      messages: getRoomMessages(room),
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: 'index.html' }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    let pathname = '';
    try {
      const u = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      pathname = u.pathname;
    } catch {
      pathname = '';
    }

    if (pathname !== '/ws/watch-count') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    clients.set(ws, {
      matchSlug: null,
      chatRooms: new Set<string>(),
      lastChatAt: 0,
      alive: true,
    });

    try {
      ws.send(
        JSON.stringify({
          type: 'watch:sync',
          ...buildSnapshot(),
        })
      );
    } catch {
      // ignore send error
    }
    broadcastWatchUpdate();

    ws.on('pong', () => {
      const st = clients.get(ws);
      if (st) st.alive = true;
    });

    ws.on('message', (rawData) => {
      const st = clients.get(ws);
      if (!st) return;

      const rawText = String(rawData);
      if (rawText.length > 4096) return;

      let msg: {
        type?: unknown;
        matchSlug?: unknown;
        room?: unknown;
        author?: unknown;
        text?: unknown;
      } | null = null;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'watch:join') {
        const nextSlug = sanitizeSlug(msg.matchSlug);
        if (nextSlug && st.matchSlug !== nextSlug) {
          st.matchSlug = nextSlug;
          broadcastWatchUpdate();
        }
      } else if (msg.type === 'watch:leave') {
        if (st.matchSlug !== null) {
          st.matchSlug = null;
          broadcastWatchUpdate();
        }
      } else if (msg.type === 'sync:request') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'watch:sync',
              ...buildSnapshot(),
            })
          );
        }
      } else if (msg.type === 'chat:join') {
        const room = sanitizeChatRoom(msg.room) || GLOBAL_CHAT_ROOM;
        if (st.chatRooms.size >= 8 && !st.chatRooms.has(room)) {
          const oldest = st.chatRooms.values().next().value;
          if (oldest && oldest !== GLOBAL_CHAT_ROOM) {
            st.chatRooms.delete(oldest);
          }
        }
        st.chatRooms.add(room);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'chat:sync',
              room,
              messages: getRoomMessages(room),
            })
          );
        }
      } else if (msg.type === 'chat:leave') {
        const room = sanitizeChatRoom(msg.room);
        if (room) {
          st.chatRooms.delete(room);
        } else {
          st.chatRooms.clear();
        }
      } else if (msg.type === 'chat:send') {
        const now = Date.now();
        if (now - st.lastChatAt < CHAT_RATE_LIMIT_MS) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'chat:error',
                message: 'Please wait a moment before sending another message.',
              })
            );
          }
          return;
        }
        const room = sanitizeChatRoom(msg.room) || GLOBAL_CHAT_ROOM;
        const text = sanitizeMessageText(msg.text);
        if (!text) return;
        const author = sanitizeAuthor(msg.author);

        st.lastChatAt = now;
        st.chatRooms.add(room);

        const record: ChatMessageRecord = {
          id: crypto.randomUUID(),
          room,
          author,
          text,
          createdAt: now,
        };
        appendRoomMessage(room, record);
        broadcastChatMessage(room, record);
      }
    });

    ws.on('close', () => {
      if (clients.delete(ws)) {
        broadcastWatchUpdate();
      }
    });

    ws.on('error', () => {
      if (clients.delete(ws)) {
        broadcastWatchUpdate();
      }
    });
  });

  // Periodic heartbeat cleanup so disconnected tabs never inflate viewer counts
  const heartbeat = setInterval(() => {
    let changed = false;
    for (const [ws, st] of clients.entries()) {
      if (!st.alive) {
        clients.delete(ws);
        changed = true;
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      st.alive = false;
      try {
        ws.ping();
      } catch {
        clients.delete(ws);
        changed = true;
      }
    }
    if (changed) broadcastWatchUpdate();
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.info(`Sports Snap server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sports Snap server:', err);
  process.exit(1);
});
