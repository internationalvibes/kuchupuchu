import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  CornerUpLeft,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Pin,
  Search,
  Send,
  Shield,
  ShieldCheck,
  SmilePlus,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  ChatBanRecord,
  ChatGlobalConfig,
  ChatMessage,
  ChatReplyMeta,
  ReactionKey,
} from '../types';
import {
  AdminSessionState,
  banChatSender,
  DEFAULT_CHAT_CONFIG,
  deleteChatMessageAsAdmin,
  subscribeAdminSession,
} from '../utils/adminModeration';
import {
  formatChatTime,
  getChatSenderId,
  getSavedChatName,
  isAllowedGifUrl,
  REACTION_OPTIONS,
  saveChatName,
  sendChatMessage,
  SPORTS_GIFS,
  subscribeChatConfig,
  subscribeChatErrors,
  subscribeChatRoom,
  subscribeSelfBanStatus,
  toggleChatReaction,
} from '../utils/liveChat';
import { AdminModerationModal } from './AdminModerationModal';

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

const QUICK_COMPOSER_REACTIONS = ['🔥', '🏏', '⚽', '👏', '🤯'];

function authorPalette(
  author: string,
  isSelf: boolean,
  isAdminMsg?: boolean
): { text: string; badge: string } {
  if (isAdminMsg) {
    return {
      text: 'text-[#93c5fd]',
      badge: 'bg-[#2563eb]/35 border-[#60a5fa]/60 text-white',
    };
  }
  if (isSelf) {
    return {
      text: 'text-[#60a5fa]',
      badge: 'bg-[#1d4ed8]/30 border-[#3b82f6]/50 text-[#bfdbfe]',
    };
  }
  let hash = 0;
  for (let i = 0; i < author.length; i += 1) {
    hash = (hash * 31 + author.charCodeAt(i)) | 0;
  }
  const palettes = [
    { text: 'text-[#60a5fa]', badge: 'bg-[#1e3a8a]/40 border-[#3b82f6]/30 text-[#93c5fd]' },
    { text: 'text-[#fbbf24]', badge: 'bg-[#78350f]/35 border-[#f59e0b]/30 text-[#fde68a]' },
    { text: 'text-[#c084fc]', badge: 'bg-[#581c87]/35 border-[#a855f7]/30 text-[#e9d5ff]' },
    { text: 'text-[#38bdf8]', badge: 'bg-[#0c4a6e]/40 border-[#0ea5e9]/30 text-[#bae6fd]' },
    { text: 'text-[#fb7185]', badge: 'bg-[#881337]/35 border-[#f43f5e]/30 text-[#fecdd3]' },
  ];
  return palettes[Math.abs(hash) % palettes.length];
}

function getInitials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, '');
  return (clean.slice(0, 2) || 'FN').toUpperCase();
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

  const [config, setConfig] = useState<ChatGlobalConfig>(DEFAULT_CHAT_CONFIG);
  const [selfBan, setSelfBan] = useState<ChatBanRecord | null>(null);
  const [adminState, setAdminState] = useState<AdminSessionState>({
    authReady: false,
    user: null,
    isAdmin: false,
    isSuperAdmin: false,
    role: null,
    authMethod: null,
    passcodeConfigured: null,
    pendingInviteRole: null,
  });
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [banMenuMsgId, setBanMenuMsgId] = useState<string | null>(null);

  const [replyingTo, setReplyingTo] = useState<ChatReplyMeta | null>(null);
  const [openReactionPickerId, setOpenReactionPickerId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [gifDrawerOpen, setGifDrawerOpen] = useState(false);
  const [gifCategory, setGifCategory] = useState<'all' | 'cricket' | 'football' | 'hype'>('all');
  const [gifQuery, setGifQuery] = useState('');
  const [customGifUrl, setCustomGifUrl] = useState('');
  const [pendingGifUrl, setPendingGifUrl] = useState<string | null>(null);
  const [failedGifIds, setFailedGifIds] = useState<Record<string, boolean>>({});

  const feedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setReplyingTo(null);
    setOpenReactionPickerId(null);
    setBanMenuMsgId(null);
    return subscribeChatRoom(room, (nextMessages) => {
      setMessages(nextMessages);
    });
  }, [room]);

  useEffect(() => subscribeChatConfig(setConfig), []);
  useEffect(() => subscribeSelfBanStatus(setSelfBan), []);
  useEffect(() => subscribeAdminSession(setAdminState), []);

  useEffect(() => {
    return subscribeChatErrors((errMsg) => {
      setStatusError(errMsg);
      onNotify?.(errMsg);
      window.setTimeout(() => {
        setStatusError((prev) => (prev === errMsg ? null : prev));
      }, 3200);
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

  const filteredGifs = useMemo(() => {
    const q = gifQuery.trim().toLowerCase();
    return SPORTS_GIFS.filter((g) => {
      if (gifCategory !== 'all' && g.category !== gifCategory) return false;
      if (!q) return true;
      return g.label.toLowerCase().includes(q) || g.keywords.includes(q);
    });
  }, [gifCategory, gifQuery]);

  const isBanned =
    !adminState.isAdmin &&
    selfBan !== null &&
    (selfBan.expiresAt === null || selfBan.expiresAt > Date.now());
  const isLockedForUser = !adminState.isAdmin && config.locked;
  const composerDisabled = isBanned || isLockedForUser;
  const gifsAllowed = adminState.isAdmin || config.allowGifs;
  const customGifAllowed = adminState.isAdmin || config.allowCustomGifUrls;

  const commitName = () => {
    const saved = saveChatName(nameInput);
    setDisplayName(saved);
    setNameInput(saved);
    setEditingName(false);
  };

  const handleReplyStart = (msg: ChatMessage) => {
    const previewText = msg.text?.trim() || (msg.gifUrl ? 'Sent a GIF' : 'Message');
    setReplyingTo({
      id: msg.id,
      author: msg.author,
      text: previewText.slice(0, 140),
    });
    setOpenReactionPickerId(null);
    setBanMenuMsgId(null);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const scrollToMessage = (targetId: string) => {
    const container = feedRef.current;
    if (!container) return;
    const node = container.querySelector<HTMLElement>(`[data-message-id="${targetId}"]`);
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    window.setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
    }, 1500);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (composerDisabled) return;
    const trimmed = draft.trim();
    if (!trimmed && !pendingGifUrl) return;
    const sent = sendChatMessage(room, displayName, trimmed, {
      gifUrl: pendingGifUrl || undefined,
      replyTo: replyingTo,
      asAdmin: adminState.isAdmin,
    });
    if (sent) {
      setDraft('');
      setPendingGifUrl(null);
      setReplyingTo(null);
      setGifDrawerOpen(false);
      setStatusError(null);
    }
  };

  const handleSendGifImmediate = (url: string) => {
    if (composerDisabled) return;
    if (!isAllowedGifUrl(url, gifsAllowed, customGifAllowed)) {
      setStatusError(
        !gifsAllowed
          ? 'GIFs are disabled by an admin right now.'
          : 'Only bundled sports GIFs or Giphy/Tenor GIF URLs are allowed.'
      );
      return;
    }
    if (draft.trim().length > 0) {
      setPendingGifUrl(url);
      setGifDrawerOpen(false);
      window.setTimeout(() => inputRef.current?.focus(), 20);
      return;
    }
    const sent = sendChatMessage(room, displayName, '', {
      gifUrl: url,
      replyTo: replyingTo,
      asAdmin: adminState.isAdmin,
    });
    if (sent) {
      setReplyingTo(null);
      setGifDrawerOpen(false);
      setCustomGifUrl('');
      setStatusError(null);
    }
  };

  const handleQuickReaction = (emoji: string) => {
    if (composerDisabled) return;
    if (draft.trim().length > 0 || pendingGifUrl) {
      setDraft((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${emoji} `.slice(0, 280));
      inputRef.current?.focus();
      return;
    }
    const sent = sendChatMessage(room, displayName, emoji, {
      replyTo: replyingTo,
      asAdmin: adminState.isAdmin,
    });
    if (sent) setReplyingTo(null);
  };

  const handleMessageReactionToggle = (msg: ChatMessage, key: ReactionKey) => {
    if (isLockedForUser || isBanned) return;
    const list = msg.reactions?.[key] || [];
    const reacted = list.includes(senderId);
    setOpenReactionPickerId(null);
    void toggleChatReaction(room, msg.id, key, reacted);
  };

  const handleAdminDelete = async (msg: ChatMessage) => {
    try {
      await deleteChatMessageAsAdmin(room, msg.id, msg.author);
      onNotify?.(`Removed message from ${msg.author}.`);
    } catch {
      setStatusError('Could not remove message.');
    }
  };

  const handleAdminBan = async (msg: ChatMessage, minutes: number | null) => {
    setBanMenuMsgId(null);
    if (!msg.senderId) {
      setStatusError('Missing sender identifier on this older message.');
      return;
    }
    try {
      await banChatSender(
        msg.senderId,
        msg.author,
        'Violated live chat moderation rules',
        minutes
      );
      await deleteChatMessageAsAdmin(room, msg.id, msg.author);
      onNotify?.(
        `Muted ${msg.author} (${minutes ? `${minutes} min` : 'Permanent'}).`
      );
    } catch {
      setStatusError('Could not ban user.');
    }
  };

  return (
    <div
      data-live-chat-room={room}
      className={`relative flex flex-col bg-[#081020] border border-[#1d2e52] rounded-xl overflow-hidden shadow-[0_12px_32px_rgba(2,6,18,0.45)] ${
        compact ? 'h-full min-h-[280px]' : 'h-[500px]'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-gradient-to-r from-[#0e1930] to-[#0b1529] border-b border-[#1d2e52] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#2563eb]/20 border border-[#3b82f6]/35 text-[#60a5fa] shrink-0">
            <MessageSquare className="w-3.5 h-3.5" />
          </span>

          {availableRooms && availableRooms.length > 1 && onRoomChange ? (
            <select
              aria-label="Select chat room"
              value={room}
              onChange={(e) => onRoomChange(e.target.value)}
              className="min-w-0 max-w-full bg-[#060d1b] border border-[#22355a] rounded-lg px-2.5 py-1 text-xs font-medium text-white outline-none focus:border-[#3b82f6] truncate cursor-pointer"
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

        {/* Display Name + Admin Console Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setAdminModalOpen(true)}
            data-admin-open-btn
            title={adminState.isAdmin ? 'Open Admin Moderation Console' : 'Admin Sign-In & Chat Rules'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
              adminState.isAdmin
                ? 'bg-[#2563eb]/25 border-[#3b82f6]/70 text-[#dbeafe] hover:bg-[#2563eb]/35'
                : 'bg-[#13213c] border-[#253a66] text-[#93c5fd] hover:bg-[#1a2d52]'
            }`}
          >
            {adminState.isAdmin ? (
              <ShieldCheck className="w-3.5 h-3.5 text-[#60a5fa]" />
            ) : (
              <Shield className="w-3.5 h-3.5 text-[#60a5fa]" />
            )}
            <span>{adminState.isAdmin ? 'Admin' : 'Mod'}</span>
          </button>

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
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#13213c] hover:bg-[#1a2d52] border border-[#253a66] text-[11px] text-[#dbeafe] transition-colors cursor-pointer"
            >
              <User className="w-3 h-3 text-[#60a5fa]" />
              <span className="max-w-[84px] truncate font-medium">{displayName}</span>
            </button>
          )}
        </div>
      </div>

      {/* Pinned Admin Announcement Banner */}
      {config.pinnedText && (
        <div
          data-chat-pinned-banner
          className="px-3.5 py-2 bg-[#112244] border-b border-[#24427a] flex items-center gap-2 text-[11px] text-[#dbeafe] shrink-0"
        >
          <Pin className="w-3.5 h-3.5 text-[#60a5fa] shrink-0" />
          <div className="min-w-0 flex-1 truncate">
            <strong className="text-[#93c5fd] mr-1.5">
              {config.pinnedAuthor || 'Admin'}:
            </strong>
            <span>{config.pinnedText}</span>
          </div>
        </div>
      )}

      {/* Message Feed */}
      <div
        ref={feedRef}
        data-chat-feed
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 text-xs bg-[radial-gradient(80%_140px_at_50%_0%,rgba(37,99,235,0.08),transparent)]"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-[#7d95bc] px-4 py-6">
            <MessageSquare className="w-7 h-7 text-[#2b4575] mb-2" />
            <p className="font-semibold text-[#dbeafe]">Match chat is live</p>
            <p className="text-[11px] mt-1 max-w-[260px]">
              Keep chat respectful. Links, spam, and vulgar language are automatically blocked.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId
              ? msg.senderId === senderId
              : msg.author === displayName;
            const palette = authorPalette(msg.author, isSelf, msg.isAdmin);
            const isHighlighted = highlightedMsgId === msg.id;
            const pickerOpen = openReactionPickerId === msg.id;
            const banOpen = banMenuMsgId === msg.id;
            const activeReactions = REACTION_OPTIONS.filter(
              (opt) => (msg.reactions?.[opt.key]?.length || 0) > 0
            );

            return (
              <div
                key={msg.id}
                data-chat-message
                data-message-id={msg.id}
                className={`group rounded-xl px-3 py-2.5 border transition-colors break-words ${
                  isHighlighted
                    ? 'bg-[#172a52] border-[#3b82f6]'
                    : msg.isAdmin
                    ? 'bg-[#0e1d3d] border-[#2b4c8f] hover:border-[#3b82f6]'
                    : isSelf
                    ? 'bg-[#101e3b] border-[#253e70] hover:border-[#345699]'
                    : 'bg-[#0d162a] border-[#1a2b4d] hover:border-[#294375]'
                }`}
              >
                {/* Message Header */}
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-5 h-5 rounded-md border text-[9px] font-bold shrink-0 ${palette.badge}`}
                    >
                      {getInitials(msg.author)}
                    </span>
                    <span className={`font-semibold text-[11px] truncate ${palette.text}`}>
                      {msg.author}
                    </span>
                    {msg.isAdmin && (
                      <span
                        data-admin-badge
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#2563eb]/30 border border-[#60a5fa]/50 text-[9px] font-mono font-bold uppercase text-[#dbeafe] shrink-0"
                      >
                        <ShieldCheck className="w-2.5 h-2.5 text-[#93c5fd]" />
                        <span>ADMIN</span>
                      </span>
                    )}
                    {isSelf && (
                      <span className="text-[10px] font-mono text-[#60a5fa] shrink-0">
                        You
                      </span>
                    )}
                    <span className="text-[10px] font-mono tabular-nums text-[#60779e] shrink-0">
                      {formatChatTime(msg.createdAt)}
                    </span>
                  </div>

                  {/* Reply + React + Admin Moderation Triggers */}
                  <div className="flex items-center gap-1 shrink-0 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    {!isLockedForUser && !isBanned && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenReactionPickerId((prev) =>
                            prev === msg.id ? null : msg.id
                          )
                        }
                        aria-label={`React to ${msg.author}`}
                        title="React"
                        data-chat-react-btn
                        className="p-1 rounded-md bg-[#14223e] hover:bg-[#1e325c] border border-[#243963] text-[#93c5fd] cursor-pointer transition-colors"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!composerDisabled && (
                      <button
                        type="button"
                        onClick={() => handleReplyStart(msg)}
                        aria-label={`Reply to ${msg.author}`}
                        title="Reply"
                        data-chat-reply-btn
                        className="p-1 rounded-md bg-[#14223e] hover:bg-[#1e325c] border border-[#243963] text-[#93c5fd] cursor-pointer transition-colors"
                      >
                        <CornerUpLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {adminState.isAdmin && (
                      <>
                        {msg.senderId && !msg.isAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              setBanMenuMsgId((prev) =>
                                prev === msg.id ? null : msg.id
                              )
                            }
                            aria-label={`Mute or ban ${msg.author}`}
                            title="Mute / Ban User"
                            data-admin-ban-btn
                            className="p-1 rounded-md bg-[#7f1d1d]/30 hover:bg-[#7f1d1d]/60 border border-[#ef4444]/40 text-[#fca5a5] cursor-pointer transition-colors"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleAdminDelete(msg)}
                          aria-label={`Delete message by ${msg.author}`}
                          title="Delete message"
                          data-admin-delete-btn
                          className="p-1 rounded-md bg-[#7f1d1d]/30 hover:bg-[#7f1d1d]/60 border border-[#ef4444]/40 text-[#fca5a5] cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Admin Mute Duration Bar */}
                {adminState.isAdmin && banOpen && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#1a0d16] border border-[#ef4444]/40 text-[11px]">
                    <span className="text-[#fecaca] font-semibold mr-1">
                      Mute {msg.author}:
                    </span>
                    {[
                      { label: '10m', mins: 10 },
                      { label: '1h', mins: 60 },
                      { label: '24h', mins: 1440 },
                      { label: 'Permanent', mins: null },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => void handleAdminBan(msg, opt.mins)}
                        className="px-2 py-0.5 rounded bg-[#7f1d1d]/50 hover:bg-[#b91c1c] text-white cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Inline Reaction Picker Tray */}
                {pickerOpen && (
                  <div
                    data-reaction-picker
                    className="mb-2 inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg bg-[#081020] border border-[#2a4375]"
                  >
                    {REACTION_OPTIONS.map((opt) => {
                      const reacted = (msg.reactions?.[opt.key] || []).includes(senderId);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleMessageReactionToggle(msg, opt.key)}
                          aria-label={`Toggle ${opt.label} reaction`}
                          className={`px-1.5 py-0.5 rounded-md text-xs transition-transform hover:scale-110 cursor-pointer ${
                            reacted
                              ? 'bg-[#2563eb]/35 ring-1 ring-[#3b82f6]'
                              : 'hover:bg-[#162647]'
                          }`}
                        >
                          {opt.emoji}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Quoted Reply Snippet */}
                {msg.replyTo && (
                  <button
                    type="button"
                    onClick={() => scrollToMessage(msg.replyTo!.id)}
                    data-chat-quote
                    className="w-full text-left mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#070e1c] border border-[#21345c] hover:border-[#3b82f6]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#60a5fa]">
                      <CornerUpLeft className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{msg.replyTo.author}</span>
                    </div>
                    <p className="text-[11px] text-[#8fa6cb] truncate mt-0.5">
                      {msg.replyTo.text}
                    </p>
                  </button>
                )}

                {/* Text Body */}
                {msg.text && (
                  <p className="text-[#e6efff] leading-relaxed whitespace-pre-wrap">
                    {msg.text}
                  </p>
                )}

                {/* GIF Attachment */}
                {msg.gifUrl && !failedGifIds[msg.id] && (
                  <div className="mt-1.5 rounded-lg overflow-hidden border border-[#243a66] bg-[#060b16] max-w-[230px]">
                    <img
                      src={msg.gifUrl}
                      alt={msg.text || 'Sports reaction GIF'}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={() =>
                        setFailedGifIds((prev) => ({ ...prev, [msg.id]: true }))
                      }
                      className="w-full h-auto block max-h-[140px] object-cover"
                    />
                  </div>
                )}

                {/* Existing Reaction Counts */}
                {activeReactions.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {activeReactions.map((opt) => {
                      const list = msg.reactions?.[opt.key] || [];
                      const reacted = list.includes(senderId);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => handleMessageReactionToggle(msg, opt.key)}
                          data-reaction-count
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                            reacted
                              ? 'bg-[#2563eb]/25 border-[#3b82f6]/80 text-[#dbeafe]'
                              : 'bg-[#091224] border-[#1f3157] hover:border-[#334f87] text-[#9bb1d4]'
                          }`}
                        >
                          <span>{opt.emoji}</span>
                          <span>{list.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Expandable GIF Picker Drawer */}
      {gifDrawerOpen && gifsAllowed && !composerDisabled && (
        <div
          data-gif-drawer
          className="border-t border-[#1e3258] bg-[#091224] p-2.5 space-y-2 shrink-0 max-h-[235px] overflow-y-auto"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(['all', 'cricket', 'football', 'hype'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setGifCategory(cat)}
                  className={`px-2 py-1 rounded-md text-[10px] font-semibold capitalize transition-colors cursor-pointer ${
                    gifCategory === cat
                      ? 'bg-[#2563eb] text-white'
                      : 'bg-[#121f3a] text-[#8fa6cb] hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setGifDrawerOpen(false)}
              aria-label="Close GIF picker"
              className="p-1 rounded-md text-[#8fa6cb] hover:text-white hover:bg-[#14223e] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#60779e] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={gifQuery}
              onChange={(e) => setGifQuery(e.target.value)}
              placeholder="Search goal, six, hype, save..."
              aria-label="Search sports GIFs"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-[11px] text-white placeholder-[#60779e] outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {filteredGifs.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => handleSendGifImmediate(gif.url)}
                data-gif-option={gif.id}
                title={gif.label}
                className="group relative rounded-lg overflow-hidden border border-[#22355a] hover:border-[#3b82f6] bg-[#060b16] aspect-[16/9] cursor-pointer transition-transform active:scale-[0.98]"
              >
                <img
                  src={gif.url}
                  alt={gif.label}
                  loading="lazy"
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>

          {customGifAllowed && (
            <div className="flex items-center gap-1.5 pt-1 border-t border-[#182745]">
              <input
                type="url"
                value={customGifUrl}
                onChange={(e) => setCustomGifUrl(e.target.value)}
                placeholder="Paste Giphy / Tenor GIF URL"
                aria-label="Custom GIF URL"
                className="flex-1 min-w-0 h-7 px-2.5 rounded-md bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-[11px] text-white placeholder-[#60779e] outline-none"
              />
              <button
                type="button"
                disabled={!customGifUrl.trim()}
                onClick={() => handleSendGifImmediate(customGifUrl)}
                className="h-7 px-2.5 rounded-md bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer shrink-0"
              >
                Use GIF
              </button>
            </div>
          )}
        </div>
      )}

      {/* Composer Footer */}
      <div className="p-2.5 bg-[#0c1528] border-t border-[#1d2e52] space-y-2 shrink-0">
        {statusError && (
          <div
            data-chat-error
            className="text-[11px] text-[#fbbf24] bg-[#78350f]/25 border border-[#f59e0b]/30 rounded-md px-2.5 py-1"
          >
            {statusError}
          </div>
        )}

        {isBanned ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#7f1d1d]/25 border border-[#ef4444]/40 text-[11px] text-[#fecaca]">
            <Ban className="w-3.5 h-3.5 shrink-0" />
            <span>
              Muted from live chat: {selfBan?.reason || 'Rules violation'}
            </span>
          </div>
        ) : isLockedForUser ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#14223e] border border-[#263c68] text-[11px] text-[#93c5fd]">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>Live chat is temporarily locked by an admin.</span>
          </div>
        ) : (
          <>
            {/* Reply Context Strip */}
            {replyingTo && (
              <div
                data-reply-preview
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#081020] border border-[#243963]"
              >
                <div className="min-w-0 flex items-center gap-1.5 text-[11px]">
                  <CornerUpLeft className="w-3 h-3 text-[#60a5fa] shrink-0" />
                  <span className="font-semibold text-[#93c5fd] shrink-0">
                    Replying to {replyingTo.author}:
                  </span>
                  <span className="text-[#8fa6cb] truncate">{replyingTo.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="p-0.5 text-[#8fa6cb] hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Pending Attached GIF Preview */}
            {pendingGifUrl && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#081020] border border-[#243963]">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pendingGifUrl}
                    alt="Attached GIF"
                    referrerPolicy="no-referrer"
                    className="w-12 h-7 rounded object-cover border border-[#2b4270] shrink-0"
                  />
                  <span className="text-[11px] text-[#93c5fd] truncate">
                    GIF ready to send
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingGifUrl(null)}
                  aria-label="Remove attached GIF"
                  className="p-0.5 text-[#8fa6cb] hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {QUICK_COMPOSER_REACTIONS.map((emoji) => (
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
                {config.slowModeSeconds > 3 && !adminState.isAdmin && (
                  <span className="text-[10px] font-mono text-[#7d95bc] px-1.5 shrink-0">
                    {config.slowModeSeconds}s slow
                  </span>
                )}
              </div>

              {gifsAllowed && (
                <button
                  type="button"
                  onClick={() => setGifDrawerOpen((prev) => !prev)}
                  data-gif-toggle
                  aria-label="Toggle GIF picker"
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-bold tracking-wide transition-colors cursor-pointer shrink-0 ${
                    gifDrawerOpen
                      ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                      : 'bg-[#14223e] hover:bg-[#1b2e54] border-[#253a66] text-[#93c5fd]'
                  }`}
                >
                  <ImageIcon className="w-3 h-3" />
                  <span>GIF</span>
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={280}
                placeholder={
                  replyingTo
                    ? `Reply to ${replyingTo.author}...`
                    : pendingGifUrl
                    ? 'Add a caption (optional)...'
                    : 'No links or abuse · Message live fans...'
                }
                aria-label="Live chat message"
                data-chat-input
                className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#060c18] border border-[#22355a] focus:border-[#3b82f6] text-xs text-white placeholder-[#60779e] outline-none"
              />
              <button
                type="submit"
                disabled={!draft.trim() && !pendingGifUrl}
                data-chat-send
                className="h-9 px-3.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-45 disabled:hover:bg-[#2563eb] text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </>
        )}
      </div>

      {/* Admin Moderation Console Modal */}
      <AdminModerationModal
        open={adminModalOpen}
        onClose={() => setAdminModalOpen(false)}
        adminState={adminState}
        config={config}
        activeRoom={room}
        activeRoomLabel={roomLabel}
        onNotify={onNotify}
      />
    </div>
  );
};
