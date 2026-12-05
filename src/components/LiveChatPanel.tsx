import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, User } from 'lucide-react';
import { ChatMessage } from '../types';
import {
  formatChatTime,
  getChatSenderId,
  getSavedChatName,
  saveChatName,
  sendChatMessage,
  subscribeChatErrors,
  subscribeChatRoom,
} from '../utils/liveChat';

export interface ChatRoomOption {
  id: string;
  label: string;
  isLive?: boolean;
}

interface LiveChatPanelProps {
  room: string;
  roomLabel: string;
  availableRooms?: ChatRoomOption[];
  onRoomChange?: (roomId: string) => void;
  compact?: boolean;
  onNotify?: (message: string) => void;
}

const QUICK_REACTIONS = ['🔥', '🏏', '⚽', '👏', '🙌'];

function authorColorClass(author: string, isSelf: boolean): string {
  if (isSelf) return 'text-[#60a5fa]';
  let hash = 0;
  for (let i = 0; i < author.length; i += 1) {
    hash = (hash * 31 + author.charCodeAt(i)) | 0;
  }
  const palette = [
    'text-[#60a5fa]',
    'text-[#f59e0b]',
    'text-[#c084fc]',
    'text-[#38bdf8]',
    'text-[#fb7185]',
  ];
  return palette[Math.abs(hash) % palette.length];
}

export const LiveChatPanel: React.FC<LiveChatPanelProps> = ({
  room,
  roomLabel,
  availableRooms,
  onRoomChange,
  compact = false,
  onNotify,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [displayName, setDisplayName] = useState<string>(() => getSavedChatName());
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState<string>(() => getSavedChatName());
  const [statusError, setStatusError] = useState<string | null>(null);
  const [senderId] = useState<string>(() => getChatSenderId());

  const feedRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return subscribeChatRoom(room, (nextMessages) => {
      setMessages(nextMessages);
    });
  }, [room]);

  useEffect(() => {
    return subscribeChatErrors((errMsg) => {
      setStatusError(errMsg);
      onNotify?.(errMsg);
      window.setTimeout(() => {
        setStatusError((prev) => (prev === errMsg ? null : prev));
      }, 2600);
    });
  }, [onNotify]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, room]);

  useEffect(() => {
    if (editingName) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }
  }, [editingName]);

  const commitName = () => {
    const saved = saveChatName(nameInput);
    setDisplayName(saved);
    setNameInput(saved);
    setEditingName(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    const sent = sendChatMessage(room, displayName, trimmed);
    if (sent) {
      setDraft('');
      setStatusError(null);
    }
  };

  const handleQuickReaction = (emoji: string) => {
    if (draft.trim().length > 0) {
      setDraft((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${emoji} `.slice(0, 280));
      return;
    }
    sendChatMessage(room, displayName, emoji);
  };

  return (
    <div
      data-live-chat-room={room}
      className={`flex flex-col bg-[#0a1222] border border-[#1c2b4a] rounded-xl overflow-hidden ${
        compact ? 'h-full min-h-[240px]' : 'h-[430px]'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-[#0f1a30] border-b border-[#1c2b4a] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#2563eb]/20 text-[#60a5fa] shrink-0">
            <MessageSquare className="w-3.5 h-3.5" />
          </span>

          {availableRooms && availableRooms.length > 1 && onRoomChange ? (
            <select
              aria-label="Select chat room"
              value={room}
              onChange={(e) => onRoomChange(e.target.value)}
              className="min-w-0 max-w-full bg-[#070d1a] border border-[#22355a] rounded-lg px-2.5 py-1 text-xs font-medium text-white outline-none focus:border-[#3b82f6] truncate cursor-pointer"
            >
              {availableRooms.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-[#0b1324] text-white">
                  {opt.isLive ? '● ' : ''}
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {roomLabel}
              </div>
            </div>
          )}

          <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-[#60a5fa] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#3b82f6]" />
            Live
          </span>
        </div>

        {/* Display Name Control */}
        <div className="flex items-center gap-1.5 shrink-0">
          {editingName ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitName();
              }}
              className="flex items-center gap-1"
            >
              <input
                ref={nameInputRef}
                type="text"
                maxLength={24}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onBlur={commitName}
                aria-label="Chat display name"
                className="w-24 bg-[#070d1a] border border-[#3b82f6] rounded px-2 py-0.5 text-xs text-white outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameInput(displayName);
                setEditingName(true);
              }}
              title="Change display name"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#14223e] hover:bg-[#1b2e54] border border-[#243963] text-[11px] text-[#dbeafe] transition-colors cursor-pointer"
            >
              <User className="w-3 h-3 text-[#8fa6cb]" />
              <span className="max-w-[96px] truncate font-medium">{displayName}</span>
            </button>
          )}
        </div>
      </div>

      {/* Message Feed */}
      <div
        ref={feedRef}
        data-chat-feed
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 text-xs"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-[#7d95bc] px-4 py-6">
            <MessageSquare className="w-6 h-6 text-[#2e4675] mb-2" />
            <p className="font-medium text-[#dbeafe]">Match chat is live</p>
            <p className="text-[11px] mt-1 max-w-[230px]">
              No messages yet in this room. Start the conversation below.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId
              ? msg.senderId === senderId
              : msg.author === displayName;
            return (
              <div
                key={msg.id}
                data-chat-message
                className="rounded-lg bg-[#0f1a30] border border-[#1b2b4a] px-3 py-2 break-words"
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span
                    className={`font-semibold text-[11px] truncate ${authorColorClass(
                      msg.author,
                      isSelf
                    )}`}
                  >
                    {msg.author}
                  </span>
                  <span className="text-[10px] font-mono text-[#60779e] shrink-0">
                    {formatChatTime(msg.createdAt)}
                  </span>
                </div>
                <p className="text-[#e2ecff] leading-relaxed whitespace-pre-wrap">
                  {msg.text}
                </p>
              </div>
            );
          })
        )}
      </div>

      {/* Composer Footer */}
      <div className="p-2.5 bg-[#0d1629] border-t border-[#1c2b4a] space-y-2 shrink-0">
        {statusError && (
          <div className="text-[11px] text-[#fbbf24] px-1">{statusError}</div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleQuickReaction(emoji)}
              className="px-2 py-0.5 rounded-md bg-[#14223e] hover:bg-[#1b2e54] border border-[#233760] text-xs transition-colors cursor-pointer shrink-0"
              aria-label={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={280}
            placeholder="Type a message..."
            aria-label="Live chat message"
            data-chat-input
            className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#070d1a] border border-[#22355a] focus:border-[#3b82f6] text-xs text-white placeholder-[#60779e] outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            data-chat-send
            className="h-9 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-45 disabled:hover:bg-[#2563eb] text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};
