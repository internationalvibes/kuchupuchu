import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import * as dashjs from 'dashjs';
import {
  AlertTriangle,
  Columns2,
  Eye,
  LayoutGrid,
  Maximize2,
  Plus,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MatchItem, MultiViewSlot, StreamSource } from '../types';
import {
  BRAND_LOGO_URL,
  detectProtocol,
  eventName,
  getMatchSlug,
  patchMpdForClearKey,
  toClearKeyBase64Url,
  validStreams,
} from '../utils/sports';
import {
  isClearKeyEmeAvailable,
  markServerFailed,
  markServerWorking,
  pickDefaultServerIndex,
  resolveStreamSecret,
} from '../utils/streamVault';
import { formatWatchCount } from '../utils/watchCounter';

interface MultiViewModalProps {
  open: boolean;
  slots: MultiViewSlot[];
  playableLiveMatches: MatchItem[];
  watchMap: Record<string, number>;
  focusedSlotId: string | null;
  onFocusSlotAudio: (slotId: string | null) => void;
  onChangeSlotMatch: (slotId: string, match: MatchItem) => void;
  onAddSlot: () => void;
  onRemoveSlot: (slotId: string) => void;
  onApplyPresetCount: (targetCount: number) => void;
  onExpandMatch: (match: MatchItem) => void;
  onClose: () => void;
  onNotify: (message: string) => void;
}

interface MultiViewTileProps {
  slot: MultiViewSlot;
  slotNumber: number;
  playableLiveMatches: MatchItem[];
  watchingCount: number;
  isAudioActive: boolean;
  canRemove: boolean;
  onToggleAudio: () => void;
  onChangeMatch: (match: MatchItem) => void;
  onExpand: () => void;
  onRemove: () => void;
}

const MultiViewTile: React.FC<MultiViewTileProps> = ({
  slot,
  slotNumber,
  playableLiveMatches,
  watchingCount,
  isAudioActive,
  canRemove,
  onToggleAudio,
  onChangeMatch,
  onExpand,
  onRemove,
}) => {
  const match = slot.match;
  const sources = useMemo(() => validStreams(match), [match]);
  const matchSlug = getMatchSlug(match);

  const [activeIndex, setActiveIndex] = useState(() =>
    pickDefaultServerIndex(sources)
  );
  const [isBuffering, setIsBuffering] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const ttmlRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<dashjs.MediaPlayerClass | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const autoDiscoverRef = useRef<boolean>(true);
  const triedAutoRef = useRef<Set<number>>(new Set());
  const playbackConfirmedRef = useRef<boolean>(false);

  const activeSource: StreamSource | undefined = sources[activeIndex];

  useEffect(() => {
    const defIdx = pickDefaultServerIndex(sources);
    setActiveIndex(defIdx);
    setStreamError(null);
    setReloadNonce(0);
    autoDiscoverRef.current = true;
    triedAutoRef.current = new Set([defIdx]);
    playbackConfirmedRef.current = false;
  }, [match, sources]);

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  const destroyEngines = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try {
        dashRef.current.reset();
      } catch {
        // ignore reset error
      }
      dashRef.current = null;
    }
    if (ttmlRef.current) {
      ttmlRef.current.innerHTML = '';
    }
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }, []);

  const advanceServer = useCallback(
    (failedTokenId: string): boolean => {
      markServerFailed(failedTokenId);
      if (!autoDiscoverRef.current || sources.length <= 1) return false;
      const nextIdx = sources.findIndex((_, i) => !triedAutoRef.current.has(i));
      if (nextIdx < 0) {
        autoDiscoverRef.current = false;
        return false;
      }
      triedAutoRef.current.add(nextIdx);
      setActiveIndex(nextIdx);
      return true;
    },
    [sources]
  );

  const confirmWorking = useCallback(() => {
    clearWatchdog();
    playbackConfirmedRef.current = true;
    autoDiscoverRef.current = false;
    setIsBuffering(false);
    setStreamError(null);
    if (activeSource?.tokenId) {
      markServerWorking(activeSource.tokenId);
    }
  }, [activeSource, clearWatchdog]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSource) return;

    const secret = resolveStreamSecret(activeSource.tokenId);
    if (!secret) {
      if (!advanceServer(activeSource.tokenId)) {
        setIsBuffering(false);
        setStreamError('Protected stream feed unavailable.');
      }
      return;
    }

    const url = secret.stream_url;
    const protocol = detectProtocol(activeSource);
    const hasClearKey = Boolean(secret.kid && secret.key);

    clearWatchdog();
    destroyEngines();
    playbackConfirmedRef.current = false;
    setIsBuffering(true);
    setStreamError(null);

    if (autoDiscoverRef.current && sources.length > 1) {
      const tokenForTimeout = activeSource.tokenId;
      watchdogRef.current = window.setTimeout(() => {
        if (!playbackConfirmedRef.current) {
          advanceServer(tokenForTimeout);
        }
      }, 7000);
    }

    // Keep muted synced cleanly for multi-stream autoplay stability
    video.muted = !isAudioActive;
    video.volume = 0.85;

    if (protocol === 'DASH') {
      if (hasClearKey && !isClearKeyEmeAvailable()) {
        clearWatchdog();
        if (advanceServer(activeSource.tokenId)) return;
        setIsBuffering(false);
        setStreamError(
          'ClearKey DASH requires HTTPS or localhost. Choose an HLS server above.'
        );
        return;
      }

      try {
        const player = dashjs.MediaPlayer().create();
        dashRef.current = player;
        player.updateSettings({
          streaming: {
            delay: { liveDelay: 6 },
            gaps: {
              jumpGaps: true,
              jumpLargeGaps: true,
              smallGapLimit: 2.5,
              enableStallFix: true,
            },
            text: {
              defaultEnabled: false,
            },
            ...(hasClearKey
              ? { protection: { ignoreEmeEncryptedEvent: true } }
              : {}),
          },
        });

        player.initialize(video, undefined as unknown as string, true);
        if (ttmlRef.current) {
          try {
            player.attachTTMLRenderingDiv(ttmlRef.current);
          } catch {
            // ignore TTML attach errors
          }
        }

        if (hasClearKey && secret.kid && secret.key) {
          const kidHex = secret.kid;
          const keyHex = secret.key;
          player.addResponseInterceptor(async (response) => {
            let xmlText = '';
            if (typeof response.data === 'string') {
              xmlText = response.data;
            } else if (response.data instanceof ArrayBuffer) {
              xmlText = new TextDecoder('utf-8').decode(response.data);
            }
            if (xmlText && xmlText.includes('<MPD')) {
              const patched = patchMpdForClearKey(xmlText, kidHex);
              response.data =
                response.data instanceof ArrayBuffer
                  ? new TextEncoder().encode(patched).buffer
                  : patched;
            }
            return response;
          });

          player.setProtectionData({
            'org.w3.clearkey': {
              priority: 0,
              clearkeys: {
                [toClearKeyBase64Url(kidHex)]: toClearKeyBase64Url(keyHex),
              },
            },
          });
        }

        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          setIsBuffering(false);
        });

        player.on(dashjs.MediaPlayer.events.ERROR, () => {
          if (advanceServer(activeSource.tokenId)) return;
          setIsBuffering(false);
          setStreamError('Unable to play this DASH server. Try another server.');
        });

        player.attachSource(url);
      } catch {
        if (advanceServer(activeSource.tokenId)) return;
        setIsBuffering(false);
        setStreamError('DASH engine failed to initialize.');
      }
    } else if (protocol === 'HLS' && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 20,
      });
      hlsRef.current = hls;
      hls.loadSource(url);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false);
        video.play().catch(() => {});
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (autoDiscoverRef.current && sources.length > 1) {
          if (advanceServer(activeSource.tokenId)) return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        setIsBuffering(false);
        setStreamError('Server connection failed. Try another server.');
      });
    } else {
      video.src = url;
      video.play().catch(() => {});
    }

    return () => {
      clearWatchdog();
      destroyEngines();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match, activeSource, reloadNonce]);

  // Update mute state independently without reloading stream
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !isAudioActive;
    if (isAudioActive && v.paused) {
      v.play().catch(() => {});
    }
  }, [isAudioActive]);

  const handleMatchSelect = (slug: string) => {
    const found = playableLiveMatches.find((m) => getMatchSlug(m) === slug);
    if (found) onChangeMatch(found);
  };

  return (
    <div
      data-multiview-tile={slot.slotId}
      className={`flex flex-col rounded-xl bg-[#091020] border overflow-hidden min-h-0 transition-colors ${
        isAudioActive
          ? 'border-[#3b82f6]/90 shadow-[0_0_0_1px_rgba(59,130,246,0.3)]'
          : 'border-[#1c2b4a] hover:border-[#2c4474]'
      }`}
    >
      {/* Tile Control Bar */}
      <div className="px-3 py-2 bg-[#0f1a30] border-b border-[#1c2b4a] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-[11px] font-mono tabular-nums font-semibold text-[#8fa6cb] shrink-0">
            #{slotNumber}
          </span>

          <select
            aria-label={`Screen ${slotNumber} match`}
            value={matchSlug}
            onChange={(e) => handleMatchSelect(e.target.value)}
            className="min-w-0 flex-1 max-w-[230px] h-7 px-2 rounded-md bg-[#070d1a] border border-[#22355a] text-xs font-medium text-white outline-none focus:border-[#3b82f6] truncate cursor-pointer"
          >
            {playableLiveMatches.map((m, idx) => {
              const s = getMatchSlug(m);
              return (
                <option
                  key={`${s}-${idx}`}
                  value={s}
                  className="bg-[#0b1324] text-white"
                >
                  {m.event_name || eventName(m)}
                </option>
              );
            })}
          </select>

          <select
            aria-label={`Screen ${slotNumber} server`}
            value={activeIndex}
            onChange={(e) => {
              autoDiscoverRef.current = false;
              setActiveIndex(Number(e.target.value));
            }}
            className="hidden sm:block h-7 max-w-[125px] px-2 rounded-md bg-[#070d1a] border border-[#22355a] text-[11px] font-mono text-[#dbeafe] outline-none focus:border-[#3b82f6] truncate cursor-pointer"
          >
            {sources.map((src, idx) => (
              <option
                key={`${src.tokenId}-${idx}`}
                value={idx}
                className="bg-[#0b1324] text-white"
              >
                {src.channel_name || `Server ${idx + 1}`}
              </option>
            ))}
          </select>

          <span
            className="hidden xl:inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#60a5fa] shrink-0"
            title="Live Watchers"
          >
            <Eye className="w-3 h-3" />
            <span>{formatWatchCount(watchingCount)}</span>
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleAudio}
            data-multiview-audio
            title={isAudioActive ? 'Mute this screen' : 'Listen to this screen'}
            aria-label={isAudioActive ? 'Mute screen' : 'Unmute screen'}
            className={`h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              isAudioActive
                ? 'bg-[#2563eb] text-white shadow-sm'
                : 'bg-[#14223e] hover:bg-[#1b2e54] text-[#dbeafe]'
            }`}
          >
            {isAudioActive ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">
              {isAudioActive ? 'Audio' : 'Muted'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              autoDiscoverRef.current = false;
              setReloadNonce((n) => n + 1);
            }}
            title="Reload stream"
            aria-label="Reload screen"
            className="h-7 w-7 rounded-md bg-[#14223e] hover:bg-[#1b2e54] text-[#dbeafe] grid place-items-center transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onExpand}
            title="Open in full Sports Snap player"
            aria-label="Expand to full player"
            className="h-7 w-7 rounded-md bg-[#14223e] hover:bg-[#1b2e54] text-[#dbeafe] grid place-items-center transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          {canRemove && (
            <button
              type="button"
              onClick={onRemove}
              title="Remove screen"
              aria-label="Remove screen"
              className="h-7 w-7 rounded-md bg-[#14223e] hover:bg-[#ef4444]/25 hover:text-[#f87171] text-[#8fa6cb] grid place-items-center transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Video Stage */}
      <div
        onDoubleClick={onExpand}
        className="relative flex-1 bg-black flex items-center justify-center min-h-[190px] sm:min-h-[220px] select-none overflow-hidden"
      >
        <video
          ref={videoRef}
          playsInline
          muted={!isAudioActive}
          controlsList="nodownload noplaybackrate"
          onContextMenu={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          onClick={onToggleAudio}
          onPlaying={confirmWorking}
          onCanPlay={() => setIsBuffering(false)}
          onWaiting={() => setIsBuffering(true)}
          className="w-full h-full object-contain cursor-pointer"
        />
        <div
          ref={ttmlRef}
          className="pointer-events-none [&_*]:pointer-events-none"
          aria-hidden="true"
        />

        {/* Subtle Corner Watermark */}
        <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 opacity-80">
          <img
            src={BRAND_LOGO_URL}
            alt="Sports Snap"
            referrerPolicy="no-referrer"
            className="h-5 w-auto object-contain drop-shadow"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
          <span className="text-[10px] font-mono text-white/75 bg-black/50 px-1.5 py-0.5 rounded">
            {activeSource ? detectProtocol(activeSource) : 'LIVE'}
          </span>
        </div>

        {/* Buffering Spinner */}
        {isBuffering && !streamError && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 px-4 text-center">
            <div className="w-7 h-7 rounded-full border-2 border-white/20 border-t-[#3b82f6] animate-spin" />
            <span className="text-[11px] text-white/80">
              Loading server… change server above if stalled
            </span>
          </div>
        )}

        {/* Stream Error Overlay */}
        {streamError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#060b16]/90 p-4 text-center">
            <AlertTriangle className="w-6 h-6 text-[#f59e0b]" />
            <p className="text-xs text-[#dbeafe] max-w-[260px]">{streamError}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  autoDiscoverRef.current = false;
                  setReloadNonce((n) => n + 1);
                }}
                className="px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
              {sources.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    autoDiscoverRef.current = false;
                    setActiveIndex((prev) => (prev + 1) % sources.length);
                  }}
                  className="px-3 py-1.5 rounded-md border border-[#243963] bg-[#111c33] text-white text-xs font-medium cursor-pointer"
                >
                  Next Server
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const MultiViewModal: React.FC<MultiViewModalProps> = ({
  open,
  slots,
  playableLiveMatches,
  watchMap,
  focusedSlotId,
  onFocusSlotAudio,
  onChangeSlotMatch,
  onAddSlot,
  onRemoveSlot,
  onApplyPresetCount,
  onExpandMatch,
  onClose,
  onNotify,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const gridColsClass =
    slots.length <= 1
      ? 'grid-cols-1'
      : 'grid-cols-1 md:grid-cols-2';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sports Snap Multi-View Theater"
      data-multiview-modal
      className="fixed inset-0 z-50 bg-[#040812]/95 backdrop-blur-md p-2 sm:p-4 flex flex-col"
    >
      <div className="flex-1 min-h-0 w-full max-w-[1540px] mx-auto bg-[#0b1324] border border-[#1c2b4a] rounded-xl overflow-hidden flex flex-col shadow-2xl">
        {/* Multi-View Header */}
        <header className="px-4 py-2.5 bg-[#0f1a30] border-b border-[#1c2b4a] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Sports Snap"
              referrerPolicy="no-referrer"
              className="h-7 w-auto object-contain shrink-0"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <span className="text-[#2c4474]" aria-hidden="true">
              /
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                Multi-View Control Room
              </h2>
              <p className="text-[11px] text-[#8fa6cb] font-mono tabular-nums">
                {slots.length}/4 active screens · Click a video or Audio to solo sound
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Layout Presets */}
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#070d1a] border border-[#1c2b4a]">
              <button
                type="button"
                onClick={() => onApplyPresetCount(2)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  slots.length <= 2
                    ? 'bg-[#172544] text-white'
                    : 'text-[#8fa6cb] hover:text-white'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>2 Screens</span>
              </button>
              <button
                type="button"
                onClick={() => onApplyPresetCount(4)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  slots.length >= 3
                    ? 'bg-[#172544] text-white'
                    : 'text-[#8fa6cb] hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>4 Screens</span>
              </button>
            </div>

            {slots.length < 4 && playableLiveMatches.length > 0 && (
              <button
                type="button"
                onClick={onAddSlot}
                data-multiview-add
                className="h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Screen</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onFocusSlotAudio(null);
                onNotify('All Multi-View screens muted');
              }}
              className="h-8 px-2.5 rounded-lg border border-[#22355a] bg-[#14223e] text-[#dbeafe] hover:text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Mute All</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Close Multi-View (Esc)"
              aria-label="Close Multi-View"
              className="h-8 w-8 rounded-lg border border-[#22355a] bg-[#14223e] text-[#dbeafe] hover:text-white hover:bg-[#ef4444]/20 hover:border-[#ef4444]/50 transition-colors grid place-items-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Multi-Screen Grid */}
        <div
          className={`flex-1 min-h-0 overflow-y-auto p-3 grid gap-3 auto-rows-fr ${gridColsClass}`}
        >
          {slots.length === 0 ? (
            <div className="col-span-full flex flex-col items-center justify-center text-center p-10 text-[#8fa6cb]">
              <LayoutGrid className="w-8 h-8 text-[#2e4675] mb-2" />
              <p className="text-sm font-semibold text-white">
                No live streams selected
              </p>
              <p className="text-xs mt-1">
                Add up to 4 live matches to watch simultaneously.
              </p>
              {playableLiveMatches.length > 0 && (
                <button
                  type="button"
                  onClick={onAddSlot}
                  className="mt-4 px-4 py-2 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold cursor-pointer"
                >
                  Load Live Stream
                </button>
              )}
            </div>
          ) : (
            slots.map((slot, idx) => (
              <MultiViewTile
                key={slot.slotId}
                slot={slot}
                slotNumber={idx + 1}
                playableLiveMatches={playableLiveMatches}
                watchingCount={watchMap[getMatchSlug(slot.match)] || 0}
                isAudioActive={focusedSlotId === slot.slotId}
                canRemove={slots.length > 1}
                onToggleAudio={() =>
                  onFocusSlotAudio(
                    focusedSlotId === slot.slotId ? null : slot.slotId
                  )
                }
                onChangeMatch={(nextMatch) =>
                  onChangeSlotMatch(slot.slotId, nextMatch)
                }
                onExpand={() => onExpandMatch(slot.match)}
                onRemove={() => onRemoveSlot(slot.slotId)}
              />
            ))
          )}
        </div>

        {/* Bottom-Center Sports Snap Brand Footer */}
        <div className="px-4 py-1.5 bg-[#070d1a] border-t border-[#1c2b4a] flex items-center justify-center shrink-0">
          <span className="font-display text-sm font-bold tracking-[0.22em] uppercase text-white/90">
            Sports Snap · Multi-View
          </span>
        </div>
      </div>
    </div>
  );
};
