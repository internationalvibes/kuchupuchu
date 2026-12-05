import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  Eye,
  LayoutGrid,
  List,
  Menu,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  MatchItem,
  MultiViewSlot,
  SortOption,
  SportTab,
  StatusFilter,
  ViewMode,
} from './types';
import {
  BRAND_LOGO_URL,
  categoryPriorityRank,
  eventName,
  getMatchSlug,
  isCricket,
  isFootball,
  isLive,
  matchStatus,
  shareMatch,
  sportTabOf,
  streamsOf,
  teamA,
  teamB,
  timeText,
  validStreams,
} from './utils/sports';
import { fetchProtectedFeed } from './utils/streamVault';
import { installStrictPrivacyShield } from './utils/privacyShield';
import {
  formatWatchCount,
  setWatchingMatch,
  subscribeWatchCounts,
  WatchCountsState,
} from './utils/watchCounter';
import { GLOBAL_CHAT_ROOM } from './utils/liveChat';
import { TeamLogo } from './components/TeamLogo';
import { SportsSnapPlayer } from './components/SportsSnapPlayer';
import { ChatRoomOption, LiveChatPanel } from './components/LiveChatPanel';
import { MultiViewModal } from './components/MultiViewModal';

const STATUS_NAV: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'All Matches' },
  { key: 'LIVE', label: 'Live Now' },
  { key: 'UPCOMING', label: 'Upcoming' },
  { key: 'ENDED', label: 'Finished' },
];

const SPORT_TABS: { key: SportTab; label: string }[] = [
  { key: 'CRICKET', label: 'Cricket' },
  { key: 'FOOTBALL', label: 'Football' },
  { key: 'OTHERS', label: 'Others' },
];

export default function App() {
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [totalCountMeta, setTotalCountMeta] = useState<number | null>(null);
  const [liveCountMeta, setLiveCountMeta] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sportTab, setSportTab] = useState<SportTab | 'ALL'>('CRICKET');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortOption, setSortOption] = useState<SortOption>('default');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

  const [activeMatch, setActiveMatch] = useState<MatchItem | null>(null);
  const [multiViewOpen, setMultiViewOpen] = useState<boolean>(false);
  const [multiViewSlots, setMultiViewSlots] = useState<MultiViewSlot[]>([]);
  const [multiViewAudioSlotId, setMultiViewAudioSlotId] = useState<string | null>(null);
  const [chatRoom, setChatRoom] = useState<string>(GLOBAL_CHAT_ROOM);
  const [privacyLocked, setPrivacyLocked] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [watchCounts, setWatchCounts] = useState<WatchCountsState>({
    totalOnline: 0,
    totalWatching: 0,
    matches: {},
  });

  const searchInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const handledShareSlugRef = useRef<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2800);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const feed = await fetchProtectedFeed();
      setMatches(feed.matches);
      setTotalCountMeta(feed.totalMatches);
      setLiveCountMeta(feed.liveMatch);
      setLastUpdated(feed.lastUpdateTime);

      if (!handledShareSlugRef.current) {
        handledShareSlugRef.current = true;
        const sharedSlug = new URLSearchParams(window.location.search).get('match');
        if (sharedSlug) {
          const found = feed.matches.find((m) => getMatchSlug(m) === sharedSlug);
          if (found) {
            setSportTab(sportTabOf(found));
            if (isLive(found) && validStreams(found).length > 0) {
              setActiveMatch(found);
            } else {
              showToast(
                `${found.event_name || eventName(found)} · ${timeText(found)}`
              );
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sports feed');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Strict privacy shield: blocks right-click, copy/select, inspect shortcuts, and DevTools
  useEffect(() => {
    return installStrictPrivacyShield(showToast, (isOpen) => {
      setPrivacyLocked(isOpen);
      if (isOpen) {
        setActiveMatch(null);
        setMultiViewOpen(false);
      }
    });
  }, [showToast]);

  // Subscribe to real-time live watch counts from server
  useEffect(() => {
    return subscribeWatchCounts(setWatchCounts);
  }, []);

  // Report currently watched match slug to server presence tracker
  useEffect(() => {
    if (privacyLocked) {
      setWatchingMatch(null);
      return;
    }
    if (activeMatch) {
      setWatchingMatch(getMatchSlug(activeMatch));
    } else if (multiViewOpen && multiViewSlots.length > 0) {
      const focused = multiViewSlots.find((s) => s.slotId === multiViewAudioSlotId);
      const primary = focused?.match || multiViewSlots[0].match;
      setWatchingMatch(getMatchSlug(primary));
    } else {
      setWatchingMatch(null);
    }
  }, [activeMatch, multiViewOpen, multiViewSlots, multiViewAudioSlotId, privacyLocked]);

  // '/' shortcut focuses search when player is closed, Escape closes mobile drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
        return;
      }
      if (activeMatch) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeMatch, mobileMenuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  // Summary counts
  const summary = useMemo(() => {
    const liveMatches = matches.filter(isLive).length;
    const upcomingMatches = matches.filter(
      (m) => matchStatus(m) === 'UPCOMING'
    ).length;
    const totalChannels = matches.reduce(
      (acc, m) => acc + validStreams(m).length,
      0
    );
    return {
      total: totalCountMeta ?? matches.length,
      live: liveCountMeta ?? liveMatches,
      upcoming: upcomingMatches,
      channels: totalChannels,
    };
  }, [matches, totalCountMeta, liveCountMeta]);

  // Sport category directory sorted by priority: Cricket -> Football -> Others alphabetically
  const categories = useMemo(() => {
    const map = new Map<string, { total: number; live: number }>();
    for (const m of matches) {
      const cat = m.Category || 'Other';
      const entry = map.get(cat) || { total: 0, live: 0 };
      entry.total += 1;
      if (isLive(m)) entry.live += 1;
      map.set(cat, entry);
    }
    return Array.from(map.entries())
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => {
        const rankDiff = categoryPriorityRank(a.name) - categoryPriorityRank(b.name);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name);
      });
  }, [matches]);

  // Base list matching status + search (used to compute live/total counts on Cricket / Football / Others tabs)
  const baseMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      const statusOk =
        statusFilter === 'ALL' || matchStatus(m) === statusFilter;
      if (!statusOk) return false;
      if (!q) return true;
      const haystack = [
        m.event_name,
        eventName(m),
        teamA(m),
        teamB(m),
        m.Category,
        ...streamsOf(m).map((s) => s.channel_name),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [matches, statusFilter, searchQuery]);

  const tabStats = useMemo(() => {
    const stats: Record<SportTab, { total: number; live: number }> = {
      CRICKET: { total: 0, live: 0 },
      FOOTBALL: { total: 0, live: 0 },
      OTHERS: { total: 0, live: 0 },
    };
    for (const m of baseMatches) {
      const tab = sportTabOf(m);
      stats[tab].total += 1;
      if (isLive(m)) stats[tab].live += 1;
    }
    return stats;
  }, [baseMatches]);

  // Filtered + priority-sorted matches
  const filteredMatches = useMemo(() => {
    const list = baseMatches.filter((m) => {
      const tabOk = sportTab === 'ALL' || sportTabOf(m) === sportTab;
      const catOk =
        categoryFilter === 'ALL' || (m.Category || 'Other') === categoryFilter;
      return tabOk && catOk;
    });

    const sorted = [...list];
    if (sortOption === 'live') {
      sorted.sort((a, b) => {
        const liveDiff = Number(isLive(b)) - Number(isLive(a));
        if (liveDiff !== 0) return liveDiff;
        return categoryPriorityRank(a.Category) - categoryPriorityRank(b.Category);
      });
    } else if (sortOption === 'name') {
      sorted.sort((a, b) =>
        String(a.event_name || '').localeCompare(String(b.event_name || ''))
      );
    } else {
      sorted.sort(
        (a, b) =>
          categoryPriorityRank(a.Category) - categoryPriorityRank(b.Category)
      );
    }
    return sorted;
  }, [baseMatches, sportTab, categoryFilter, sortOption]);

  // Featured live stream for top bar CTA (1st Cricket, 2nd Football, then Others)
  const playableLiveMatches = useMemo(() => {
    return matches
      .filter((m) => isLive(m) && validStreams(m).length > 0)
      .sort(
        (a, b) =>
          categoryPriorityRank(a.Category) - categoryPriorityRank(b.Category)
      );
  }, [matches]);

  const featuredLiveMatch = useMemo(() => {
    if (!playableLiveMatches.length) return null;
    return (
      playableLiveMatches.find((m) => isCricket(m)) ||
      playableLiveMatches.find((m) => isFootball(m)) ||
      playableLiveMatches[0]
    );
  }, [playableLiveMatches]);

  const multiViewSlugs = useMemo(
    () => new Set(multiViewSlots.map((s) => getMatchSlug(s.match))),
    [multiViewSlots]
  );

  const makeSlot = useCallback((m: MatchItem): MultiViewSlot => {
    return {
      slotId: `mv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      match: m,
    };
  }, []);

  const handleToggleMultiViewMatch = useCallback(
    (m: MatchItem) => {
      if (!isLive(m) || validStreams(m).length === 0) {
        showToast('Only live playable matches can be added to Multi-View');
        return;
      }
      const slug = getMatchSlug(m);
      setMultiViewSlots((prev) => {
        const exists = prev.some((s) => getMatchSlug(s.match) === slug);
        if (exists) {
          const next = prev.filter((s) => getMatchSlug(s.match) !== slug);
          showToast(`Removed from Multi-View (${next.length}/4)`);
          return next;
        }
        if (prev.length >= 4) {
          showToast('Multi-View supports up to 4 screens at once');
          return prev;
        }
        const next = [...prev, makeSlot(m)];
        showToast(`Added to Multi-View (${next.length}/4)`);
        return next;
      });
    },
    [makeSlot, showToast]
  );

  const handleOpenMultiView = useCallback(
    (seedMatch?: MatchItem) => {
      if (!playableLiveMatches.length) {
        showToast('No live playable streams available for Multi-View');
        return;
      }
      setActiveMatch(null);

      setMultiViewSlots((prev) => {
        let next = [...prev];
        if (seedMatch && validStreams(seedMatch).length > 0) {
          const seedSlug = getMatchSlug(seedMatch);
          if (!next.some((s) => getMatchSlug(s.match) === seedSlug)) {
            next = [makeSlot(seedMatch), ...next].slice(0, 4);
          }
        }
        if (next.length === 0) {
          const initial = playableLiveMatches.slice(0, 2);
          next = initial.map((m) => makeSlot(m));
        } else if (seedMatch && next.length === 1 && playableLiveMatches.length > 1) {
          const second = playableLiveMatches.find(
            (m) => getMatchSlug(m) !== getMatchSlug(next[0].match)
          );
          if (second) next = [...next, makeSlot(second)];
        }
        return next;
      });

      setMultiViewOpen(true);
    },
    [makeSlot, playableLiveMatches, showToast]
  );

  const handleAddMultiViewSlot = useCallback(() => {
    if (!playableLiveMatches.length) return;
    setMultiViewSlots((prev) => {
      if (prev.length >= 4) return prev;
      const used = new Set(prev.map((s) => getMatchSlug(s.match)));
      const candidate =
        playableLiveMatches.find((m) => !used.has(getMatchSlug(m))) ||
        playableLiveMatches[prev.length % playableLiveMatches.length];
      return [...prev, makeSlot(candidate)];
    });
  }, [makeSlot, playableLiveMatches]);

  const handleRemoveMultiViewSlot = useCallback((slotId: string) => {
    setMultiViewSlots((prev) => prev.filter((s) => s.slotId !== slotId));
    setMultiViewAudioSlotId((cur) => (cur === slotId ? null : cur));
  }, []);

  const handleChangeMultiViewSlotMatch = useCallback(
    (slotId: string, nextMatch: MatchItem) => {
      setMultiViewSlots((prev) =>
        prev.map((s) => (s.slotId === slotId ? { ...s, match: nextMatch } : s))
      );
    },
    []
  );

  const handleApplyMultiViewPreset = useCallback(
    (targetCount: number) => {
      if (!playableLiveMatches.length) return;
      const clamped = Math.max(1, Math.min(4, targetCount));
      setMultiViewSlots((prev) => {
        if (prev.length > clamped) {
          return prev.slice(0, clamped);
        }
        const next = [...prev];
        const used = new Set(next.map((s) => getMatchSlug(s.match)));
        while (next.length < clamped) {
          const unused = playableLiveMatches.find(
            (m) => !used.has(getMatchSlug(m))
          );
          const pick =
            unused ||
            (next.length < playableLiveMatches.length
              ? playableLiveMatches[next.length]
              : null);
          if (!pick) break;
          used.add(getMatchSlug(pick));
          next.push(makeSlot(pick));
        }
        return next;
      });
    },
    [makeSlot, playableLiveMatches]
  );

  const chatRoomOptions = useMemo<ChatRoomOption[]>(() => {
    const options: ChatRoomOption[] = [
      { id: GLOBAL_CHAT_ROOM, label: 'All Sports Lounge' },
    ];
    const seen = new Set<string>([GLOBAL_CHAT_ROOM]);
    const liveSorted = matches
      .filter(isLive)
      .sort(
        (a, b) =>
          categoryPriorityRank(a.Category) - categoryPriorityRank(b.Category)
      );
    for (const m of liveSorted) {
      const slug = getMatchSlug(m);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      options.push({
        id: slug,
        label: m.event_name || eventName(m),
        isLive: true,
      });
    }
    return options;
  }, [matches]);

  const activeChatRoomLabel = useMemo(() => {
    const found = chatRoomOptions.find((r) => r.id === chatRoom);
    return found ? found.label : 'All Sports Lounge';
  }, [chatRoomOptions, chatRoom]);

  const handleOpenMatch = useCallback(
    (m: MatchItem) => {
      if (!isLive(m)) {
        const st = matchStatus(m);
        showToast(
          st === 'UPCOMING'
            ? `Scheduled · ${timeText(m)}`
            : 'This broadcast has ended'
        );
        return;
      }
      const streams = validStreams(m);
      if (!streams.length) {
        showToast('No playable feeds available for this match yet');
        return;
      }
      setActiveMatch(m);
    },
    [showToast]
  );

  const handleShareMatch = useCallback(
    (m: MatchItem) => {
      shareMatch(m, showToast);
    },
    [showToast]
  );

  const handleSelectSportTab = (tab: SportTab) => {
    setSportTab(tab);
    setCategoryFilter('ALL');
  };

  const handleSelectDirectoryCategory = (catName: string) => {
    if (catName === 'ALL') {
      setSportTab('ALL');
      setCategoryFilter('ALL');
      return;
    }
    const lower = catName.toLowerCase();
    if (lower === 'cricket') {
      setSportTab('CRICKET');
      setCategoryFilter('ALL');
    } else if (lower === 'football') {
      setSportTab('FOOTBALL');
      setCategoryFilter('ALL');
    } else {
      setSportTab('OTHERS');
      setCategoryFilter(catName);
    }
  };

  const resetFilters = () => {
    setStatusFilter('ALL');
    setSportTab('CRICKET');
    setCategoryFilter('ALL');
    setSearchQuery('');
    setSortOption('default');
  };

  const hasActiveFilters =
    statusFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    searchQuery.trim() !== '' ||
    sortOption !== 'default';

  const cricketRows = useMemo(
    () => filteredMatches.filter(isCricket),
    [filteredMatches]
  );
  const footballRows = useMemo(
    () => filteredMatches.filter(isFootball),
    [filteredMatches]
  );
  const otherRows = useMemo(
    () => filteredMatches.filter((m) => !isCricket(m) && !isFootball(m)),
    [filteredMatches]
  );

  const activeTabLabel =
    sportTab === 'CRICKET'
      ? 'Cricket'
      : sportTab === 'FOOTBALL'
        ? 'Football'
        : sportTab === 'OTHERS'
          ? categoryFilter !== 'ALL'
            ? categoryFilter
            : 'Other Sports'
          : 'All Sports';

  return (
    <div className="min-h-screen flex flex-col bg-transparent text-[#f1f6ff]">
      {/* Top Bar Contract: Zone 1 Brand (with mobile Hamburger) — Zone 2 4 Nav Links — Zone 3 1 Primary CTA */}
      <header className="sticky top-0 z-30 bg-[#060b16]/90 backdrop-blur-xl border-b border-[#1c2b4a]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 lg:h-16 flex items-center justify-between gap-3 lg:gap-8">
          {/* Zone 1: Mobile Hamburger + Brand Logo */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              data-mobile-menu-btn
              aria-label="Open menu and sort controls"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-menu-drawer"
              className="lg:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] -ml-1 rounded-lg text-[#dbeafe] hover:text-white hover:bg-[#111c33] active:bg-[#172544] transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                resetFilters();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#3b82f6] rounded"
              aria-label="Sports Snap Home"
            >
              <img
                src={BRAND_LOGO_URL}
                alt="Sports Snap"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                  const fb = e.currentTarget.nextElementSibling as HTMLElement | null;
                  if (fb) fb.style.display = 'inline-flex';
                }}
                className="h-7 sm:h-9 w-auto object-contain"
              />
              <span
                style={{ display: 'none' }}
                className="items-center gap-2"
              >
                <span className="inline-flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-lg bg-[#2563eb] text-white shadow-[0_0_16px_rgba(37,99,235,0.45)]">
                  <svg
                    viewBox="0 0 24 24"
                    className="w-4 h-4 fill-current"
                    aria-hidden="true"
                  >
                    <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
                  </svg>
                </span>
                <span className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Sports Snap
                </span>
              </span>
            </a>
          </div>

          {/* Zone 2: 4 Single-line Navigation Links (Desktop lg+) */}
          <nav
            className="hidden lg:flex items-center gap-7"
            aria-label="Primary status navigation"
          >
            {STATUS_NAV.map((item) => {
              const active = statusFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={`relative py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-white'
                      : 'text-[#8fa6cb] hover:text-[#e2ecff]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#3b82f6] shadow-[0_0_12px_rgba(59,130,246,0.75)]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            {featuredLiveMatch ? (
              <button
                type="button"
                onClick={() => handleOpenMatch(featuredLiveMatch)}
                className="px-3 sm:px-4 py-2 min-h-[40px] rounded-lg bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] hover:from-[#3b82f6] hover:to-[#2563eb] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 sm:gap-2 shadow-[0_4px_18px_-2px_rgba(37,99,235,0.55)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Watch Live</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={loadData}
                className="px-3 sm:px-4 py-2 min-h-[40px] rounded-lg border border-[#22355a] bg-[#0f1a30] hover:bg-[#172544] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 sm:gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                />
                <span>Refresh Feeds</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Hamburger Slide-Out Drawer (below lg) */}
      {mobileMenuOpen && (
        <div
          id="mobile-menu-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile menu, sort order and directory"
          data-mobile-menu-drawer
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <div
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
            className="fixed inset-0 bg-[#030712]/80 backdrop-blur-sm"
          />

          <div className="relative z-10 w-[min(86vw,340px)] h-full bg-[#081020] border-r border-[#1c2b4a] shadow-[0_24px_60px_rgba(2,6,18,0.85)] flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="px-4 h-14 border-b border-[#182644] flex items-center justify-between gap-3 shrink-0 bg-[#0a1326]">
              <span className="font-display text-lg font-bold tracking-tight text-white">
                Menu &amp; Filters
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                data-mobile-menu-close
                className="min-h-[44px] min-w-[44px] -mr-1.5 rounded-lg inline-flex items-center justify-center text-[#8fa6cb] hover:text-white hover:bg-[#13213c] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Scrollable Content */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
              {/* 1. Sort Order & Layout View */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#8fa6cb]">
                    Sort Order
                  </span>
                  <div className="inline-flex rounded-lg bg-[#0b1324] border border-[#1c2b4a] p-0.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Mobile grid view"
                      className={`min-h-[36px] min-w-[40px] px-2.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        viewMode === 'grid'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#8fa6cb] hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      <span>Grid</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="Mobile list view"
                      className={`min-h-[36px] min-w-[40px] px-2.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        viewMode === 'list'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#8fa6cb] hover:text-white'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span>List</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5" role="group" aria-label="Sort matches">
                  {(
                    [
                      { value: 'default', label: 'Recommended order' },
                      { value: 'live', label: 'Live matches first' },
                      { value: 'name', label: 'Alphabetical (A–Z)' },
                    ] as const
                  ).map((opt) => {
                    const active = sortOption === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        data-mobile-sort-option={opt.value}
                        onClick={() => setSortOption(opt.value)}
                        className={`min-h-[44px] px-3.5 rounded-lg border text-sm font-medium flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#132242] border-[#3b82f6] text-white'
                            : 'bg-[#0b1324] border-[#1c2b4a] text-[#8fa6cb] hover:text-white'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-4 h-4 text-[#60a5fa]" />}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Match Status */}
              <section className="pt-4 border-t border-[#182644] space-y-2.5">
                <div className="text-xs font-semibold text-[#8fa6cb]">
                  Match Status
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {STATUS_NAV.map((item) => {
                    const active = statusFilter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-mobile-status={item.key}
                        onClick={() => {
                          setStatusFilter(item.key);
                          setMobileMenuOpen(false);
                        }}
                        className={`min-h-[44px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                            : 'bg-[#0b1324] border-[#1c2b4a] text-[#8fa6cb] hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 3. Sports Directory */}
              <section className="pt-4 border-t border-[#182644] space-y-2">
                <div className="text-xs font-semibold text-[#8fa6cb]">
                  Sports Directory
                </div>
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectDirectoryCategory('ALL');
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                      sportTab === 'ALL' && categoryFilter === 'ALL'
                        ? 'bg-[#132242] text-white border border-[#2b467a]'
                        : 'text-[#8fa6cb] hover:text-white hover:bg-[#0e182e] border border-transparent'
                    }`}
                  >
                    <span>All Sports</span>
                    <span className="font-mono text-xs tabular-nums text-[#8fa6cb]">
                      {matches.length}
                    </span>
                  </button>

                  {categories.map((cat) => {
                    const lower = cat.name.toLowerCase();
                    const active =
                      (lower === 'cricket' && sportTab === 'CRICKET') ||
                      (lower === 'football' && sportTab === 'FOOTBALL') ||
                      (lower !== 'cricket' &&
                        lower !== 'football' &&
                        categoryFilter === cat.name);
                    return (
                      <button
                        key={cat.name}
                        type="button"
                        onClick={() => {
                          handleSelectDirectoryCategory(cat.name);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#132242] text-white border border-[#2b467a]'
                            : 'text-[#8fa6cb] hover:text-white hover:bg-[#0e182e] border border-transparent'
                        }`}
                      >
                        <span className="truncate">{cat.name}</span>
                        <span className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                          {cat.live > 0 && (
                            <span className="text-[#f87171]">{cat.live} live</span>
                          )}
                          <span className="text-[#60779e]">{cat.total}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 4. Feed Summary */}
              <section className="pt-4 border-t border-[#182644] space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#8fa6cb]">
                  <span>Feed Summary</span>
                  <button
                    type="button"
                    onClick={loadData}
                    className="min-h-[36px] px-2 text-[#60a5fa] hover:underline font-medium cursor-pointer"
                  >
                    Sync
                  </button>
                </div>
                <dl className="divide-y divide-[#15213b] text-xs">
                  <div className="py-2 flex justify-between">
                    <dt className="text-[#8fa6cb]">Total Fixtures</dt>
                    <dd className="font-mono tabular-nums text-white font-semibold">
                      {loading ? '—' : summary.total}
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between">
                    <dt className="text-[#8fa6cb]">Live Broadcasts</dt>
                    <dd className="font-mono tabular-nums text-[#f87171] font-semibold">
                      {loading ? '—' : summary.live}
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between">
                    <dt className="text-[#8fa6cb]">Upcoming</dt>
                    <dd className="font-mono tabular-nums text-white font-semibold">
                      {loading ? '—' : summary.upcoming}
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between">
                    <dt className="text-[#8fa6cb]">Playable Channels</dt>
                    <dd className="font-mono tabular-nums text-[#60a5fa] font-semibold">
                      {loading ? '—' : summary.channels}
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between">
                    <dt className="text-[#8fa6cb]">Live Watchers</dt>
                    <dd className="font-mono tabular-nums text-[#38bdf8] font-semibold">
                      {formatWatchCount(watchCounts.totalWatching)}
                    </dd>
                  </div>
                </dl>
                {lastUpdated && (
                  <p className="text-[11px] text-[#60779e]">Updated {lastUpdated}</p>
                )}
              </section>
            </div>

            {/* Drawer Footer Actions */}
            <div className="p-4 border-t border-[#182644] bg-[#0a1326] flex items-center gap-2 shrink-0">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    resetFilters();
                    setMobileMenuOpen(false);
                  }}
                  className="flex-1 min-h-[44px] rounded-lg border border-[#22355a] bg-[#0f1a30] text-xs font-semibold text-[#93c5fd] cursor-pointer"
                >
                  Reset All
                </button>
              )}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="flex-1 min-h-[44px] rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-semibold text-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace: Sidebar Rail (Desktop lg+) + Clean Search & Content Viewport */}
      <div className="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 py-4 lg:py-6 grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4 lg:gap-8">
        {/* Left Navigation & Filter Rail (on mobile, only clean Search bar shows inline; Directory/Sort/Summary move to Hamburger Menu) */}
        <aside className="space-y-6">
          {/* Search Input */}
          <div className="flex items-center gap-2">
            <label htmlFor="match-search" className="sr-only">
              Search teams, leagues, or channels
            </label>
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#60779e] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                id="match-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search teams, leagues…"
                className="w-full h-11 pl-10 pr-9 rounded-lg bg-[#0b1324] border border-[#1c2b4a] text-sm text-white placeholder-[#60779e] focus:outline-none focus:border-[#3b82f6] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8fa6cb] hover:text-white p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Desktop-only Sidebar Controls (moved into Hamburger Menu on mobile < lg) */}
          <div className="hidden lg:block space-y-6">
            {/* Sports Directory */}
            <div>
              <div className="text-xs font-semibold text-[#8fa6cb] mb-2.5 px-1">
                Sports Directory
              </div>
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectDirectoryCategory('ALL')}
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    sportTab === 'ALL' && categoryFilter === 'ALL'
                      ? 'bg-[#132242] text-white border border-[#2b467a]'
                      : 'text-[#8fa6cb] hover:text-white hover:bg-[#0e182e] border border-transparent'
                  }`}
                >
                  <span>All Sports</span>
                  <span className="font-mono text-xs tabular-nums text-[#8fa6cb]">
                    {matches.length}
                  </span>
                </button>

                {categories.map((cat) => {
                  const lower = cat.name.toLowerCase();
                  const active =
                    (lower === 'cricket' && sportTab === 'CRICKET') ||
                    (lower === 'football' && sportTab === 'FOOTBALL') ||
                    (lower !== 'cricket' &&
                      lower !== 'football' &&
                      categoryFilter === cat.name);
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => handleSelectDirectoryCategory(cat.name)}
                      className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#132242] text-white border border-[#2b467a]'
                          : 'text-[#8fa6cb] hover:text-white hover:bg-[#0e182e] border border-transparent'
                      }`}
                    >
                      <span className="truncate">{cat.name}</span>
                      <span className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                        {cat.live > 0 && (
                          <span className="text-[#f87171]">{cat.live} live</span>
                        )}
                        <span className="text-[#60779e]">{cat.total}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sort & View Controls */}
            <div className="pt-4 border-t border-[#182644] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sort-select"
                  className="text-xs font-semibold text-[#8fa6cb]"
                >
                  Sort Order
                </label>
                <div className="inline-flex rounded-lg bg-[#0b1324] border border-[#1c2b4a] p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Grid view"
                    title="Grid view"
                    className={`p-1.5 rounded-md transition-colors ${
                      viewMode === 'grid'
                        ? 'bg-[#172544] text-white'
                        : 'text-[#60779e] hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="Compact list view"
                    title="Compact list view"
                    className={`p-1.5 rounded-md transition-colors ${
                      viewMode === 'list'
                        ? 'bg-[#172544] text-white'
                        : 'text-[#60779e] hover:text-white'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <select
                id="sort-select"
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value as SortOption)}
                className="w-full h-10 px-3 rounded-lg bg-[#0b1324] border border-[#1c2b4a] text-sm text-white focus:outline-none focus:border-[#3b82f6] cursor-pointer"
              >
                <option value="default" className="bg-[#0b1324]">Recommended order</option>
                <option value="live" className="bg-[#0b1324]">Live matches first</option>
                <option value="name" className="bg-[#0b1324]">Alphabetical (A–Z)</option>
              </select>
            </div>

            {/* Unboxed Tabular Summary */}
            <div className="pt-4 border-t border-[#182644] space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#8fa6cb]">
                <span>Feed Summary</span>
                <button
                  type="button"
                  onClick={loadData}
                  className="text-[#60a5fa] hover:underline font-medium cursor-pointer"
                >
                  Sync
                </button>
              </div>
              <dl className="divide-y divide-[#15213b] text-xs">
                <div className="py-2 flex justify-between">
                  <dt className="text-[#8fa6cb]">Total Fixtures</dt>
                  <dd className="font-mono tabular-nums text-white font-semibold">
                    {loading ? '—' : summary.total}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#8fa6cb]">Live Broadcasts</dt>
                  <dd className="font-mono tabular-nums text-[#f87171] font-semibold">
                    {loading ? '—' : summary.live}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#8fa6cb]">Upcoming</dt>
                  <dd className="font-mono tabular-nums text-white font-semibold">
                    {loading ? '—' : summary.upcoming}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#8fa6cb]">Playable Channels</dt>
                  <dd className="font-mono tabular-nums text-[#60a5fa] font-semibold">
                    {loading ? '—' : summary.channels}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#8fa6cb]">Live Watchers</dt>
                  <dd
                    data-total-watching
                    className="font-mono tabular-nums text-[#38bdf8] font-semibold"
                  >
                    {formatWatchCount(watchCounts.totalWatching)}
                  </dd>
                </div>
              </dl>
              {lastUpdated && (
                <p className="text-[11px] text-[#60779e] pt-1">
                  Updated {lastUpdated}
                </p>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="min-w-0 space-y-5 lg:space-y-6">
          {/* Primary Priority Tabs: Cricket (1st), Football (2nd), Others (3rd) */}
          <div
            role="tablist"
            aria-label="Sport category tabs"
            className="grid grid-cols-3 gap-1.5 sm:gap-2 p-1 sm:p-1.5 rounded-xl bg-[#0b1324] border border-[#1c2b4a]"
          >
            {SPORT_TABS.map((tab) => {
              const active = sportTab === tab.key;
              const stats = tabStats[tab.key];
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectSportTab(tab.key)}
                  className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-0.5 sm:gap-2 px-3 sm:px-5 py-2 sm:py-3 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap min-w-0 ${
                    active
                      ? 'bg-gradient-to-b from-[#3b82f6] to-[#2563eb] text-white shadow-[0_6px_20px_-4px_rgba(37,99,235,0.6)]'
                      : 'text-[#8fa6cb] hover:text-white hover:bg-[#111c33]'
                  }`}
                >
                  <span className="font-display text-base sm:text-lg font-bold tracking-tight">
                    {tab.label}
                  </span>
                  <span
                    className={`flex items-center gap-1.5 sm:gap-2 font-mono text-[11px] sm:text-xs tabular-nums ${
                      active ? 'text-white/90' : 'text-[#60779e]'
                    }`}
                  >
                    {stats.live > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          active ? 'text-white' : 'text-[#f87171]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            active ? 'bg-white' : 'bg-[#ef4444]'
                          }`}
                        />
                        {stats.live}
                      </span>
                    )}
                    <span>{loading ? '—' : stats.total}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Section Header */}
          <div className="flex flex-wrap items-baseline justify-between gap-2.5 sm:gap-4 border-b border-[#182644] pb-3">
            <div>
              <h2 className="font-display text-xl sm:text-3xl font-bold tracking-tight text-white">
                {statusFilter === 'LIVE'
                  ? 'Live Broadcasts'
                  : statusFilter === 'UPCOMING'
                    ? 'Upcoming Fixtures'
                    : statusFilter === 'ENDED'
                      ? 'Finished Events'
                      : 'All Fixtures'}
                {` · ${activeTabLabel}`}
              </h2>
              <p className="text-sm text-[#8fa6cb] mt-0.5">
                Select any live fixture to open the Sports Snap player and controls panel.
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-[#8fa6cb]">
              <span>
                {filteredMatches.length} fixture
                {filteredMatches.length === 1 ? '' : 's'}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-[#60a5fa] hover:underline font-sans font-medium cursor-pointer"
                >
                  Reset filters
                </button>
              )}
              <button
                type="button"
                onClick={() => handleOpenMultiView()}
                data-open-multiview
                disabled={playableLiveMatches.length === 0}
                className="h-8 px-3 rounded-lg border border-[#22355a] bg-[#0f1a30] hover:border-[#3b82f6]/70 hover:bg-[#14223e] hover:text-white disabled:opacity-45 text-[#dbeafe] font-sans text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5 text-[#60a5fa]" />
                <span>
                  Multi-View
                  {multiViewSlots.length > 0 ? ` (${multiViewSlots.length}/4)` : ''}
                </span>
              </button>
            </div>
          </div>

          {/* Loading Skeletons */}
          {loading && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-52 rounded-xl border border-[#1a2845] bg-[#0b1324] animate-pulse p-5 flex flex-col justify-between"
                >
                  <div className="h-3 w-32 bg-[#162340] rounded" />
                  <div className="flex items-center justify-between gap-4">
                    <div className="w-11 h-11 rounded-full bg-[#162340]" />
                    <div className="w-8 h-3 bg-[#162340] rounded" />
                    <div className="w-11 h-11 rounded-full bg-[#162340]" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-4 w-3/4 bg-[#162340] rounded" />
                    <div className="h-3 w-1/2 bg-[#162340] rounded" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Error State */}
          {!loading && error && (
            <div className="rounded-xl border border-[#1c2b4a] bg-[#0b1324] p-10 text-center space-y-3">
              <h3 className="font-display text-xl font-bold text-white">
                Unable to reach sports data feed
              </h3>
              <p className="text-sm text-[#8fa6cb] max-w-md mx-auto">{error}</p>
              <button
                type="button"
                onClick={loadData}
                className="mt-2 px-5 py-2.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Try Again
              </button>
            </div>
          )}

          {/* Empty State */}
          {!loading && !error && filteredMatches.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#22355a] bg-[#0a1222] p-12 text-center space-y-3">
              <h3 className="font-display text-xl font-bold text-white">
                No matching fixtures
              </h3>
              <p className="text-sm text-[#8fa6cb] max-w-md mx-auto">
                Adjust your search keywords, sport category, or status filter to see available matches.
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-2 px-4 py-2 rounded-lg border border-[#243963] bg-[#111c33] hover:bg-[#172544] text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  Clear All Filters
                </button>
              )}
            </div>
          )}

          {/* Match Sections (Priority: Cricket -> Football -> Other Sports) */}
          {!loading && !error && filteredMatches.length > 0 && (
            <div className="space-y-8">
              {sportTab === 'ALL' ? (
                <>
                  {cricketRows.length > 0 && (
                    <MatchGroup
                      title="Cricket"
                      count={cricketRows.length}
                      matches={cricketRows}
                      viewMode={viewMode}
                      watchMap={watchCounts.matches}
                      multiViewSlugs={multiViewSlugs}
                      onSelect={handleOpenMatch}
                      onShare={handleShareMatch}
                      onToggleMulti={handleToggleMultiViewMatch}
                    />
                  )}
                  {footballRows.length > 0 && (
                    <MatchGroup
                      title="Football"
                      count={footballRows.length}
                      matches={footballRows}
                      viewMode={viewMode}
                      watchMap={watchCounts.matches}
                      multiViewSlugs={multiViewSlugs}
                      onSelect={handleOpenMatch}
                      onShare={handleShareMatch}
                      onToggleMulti={handleToggleMultiViewMatch}
                    />
                  )}
                  {otherRows.length > 0 && (
                    <MatchGroup
                      title="Other Sports"
                      count={otherRows.length}
                      matches={otherRows}
                      viewMode={viewMode}
                      watchMap={watchCounts.matches}
                      multiViewSlugs={multiViewSlugs}
                      onSelect={handleOpenMatch}
                      onShare={handleShareMatch}
                      onToggleMulti={handleToggleMultiViewMatch}
                    />
                  )}
                </>
              ) : (
                <MatchGroup
                  title={activeTabLabel}
                  count={filteredMatches.length}
                  matches={filteredMatches}
                  viewMode={viewMode}
                  watchMap={watchCounts.matches}
                  multiViewSlugs={multiViewSlugs}
                  onSelect={handleOpenMatch}
                  onShare={handleShareMatch}
                  onToggleMulti={handleToggleMultiViewMatch}
                  hideHeader
                />
              )}
            </div>
          )}

          {/* Real-Time Live Chat Section */}
          <section
            id="liveChatSection"
            aria-label="Live Fan Chat"
            className="mt-10 pt-8 border-t border-[#182644] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white inline-flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-[#60a5fa]" />
                  <span>Live Fan Chat</span>
                </h2>
                <p className="text-xs sm:text-sm text-[#8fa6cb] mt-0.5">
                  Chat in real time in the sports lounge or jump into any live match room.
                </p>
              </div>
              <span className="text-xs font-mono text-[#60a5fa]">
                {formatWatchCount(watchCounts.totalOnline)} online
              </span>
            </div>

            <LiveChatPanel
              room={chatRoom}
              roomLabel={activeChatRoomLabel}
              availableRooms={chatRoomOptions}
              onRoomChange={setChatRoom}
              onNotify={showToast}
            />
          </section>
        </main>
      </div>

      {/* Minimalist Footer */}
      <footer className="border-t border-[#182644] mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#60779e]">
          <div className="flex items-center gap-2.5">
            <img
              src={BRAND_LOGO_URL}
              alt="Sports Snap"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
                const fb = e.currentTarget.nextElementSibling as HTMLElement | null;
                if (fb) fb.style.display = 'inline';
              }}
              className="h-6 w-auto object-contain opacity-90"
            />
            <span style={{ display: 'none' }} className="font-semibold text-[#8fa6cb]">
              Sports Snap
            </span>
          </div>
          <span>Live & Upcoming Global Sports Directory</span>
        </div>
      </footer>

      {/* Advanced Sports Snap Player Modal */}
      {!privacyLocked && (
        <SportsSnapPlayer
          match={activeMatch}
          watchingCount={
            activeMatch ? watchCounts.matches[getMatchSlug(activeMatch)] || 0 : 0
          }
          onClose={() => setActiveMatch(null)}
          onOpenMultiView={(m) => handleOpenMultiView(m)}
          onNotify={showToast}
        />
      )}

      {/* Multi-View Control Room Modal */}
      {!privacyLocked && (
        <MultiViewModal
          open={multiViewOpen}
          slots={multiViewSlots}
          playableLiveMatches={playableLiveMatches}
          watchMap={watchCounts.matches}
          focusedSlotId={multiViewAudioSlotId}
          onFocusSlotAudio={setMultiViewAudioSlotId}
          onChangeSlotMatch={handleChangeMultiViewSlotMatch}
          onAddSlot={handleAddMultiViewSlot}
          onRemoveSlot={handleRemoveMultiViewSlot}
          onApplyPresetCount={handleApplyMultiViewPreset}
          onExpandMatch={(m) => {
            setMultiViewOpen(false);
            setActiveMatch(m);
          }}
          onClose={() => setMultiViewOpen(false)}
          onNotify={showToast}
        />
      )}

      {/* Privacy Lockout Overlay when Developer Tools open */}
      {privacyLocked && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-[100] bg-[#060b16]/98 backdrop-blur-lg flex items-center justify-center p-6 text-center"
        >
          <div className="max-w-md rounded-xl border border-[#22355a] bg-[#0b1324] p-8 space-y-4 shadow-2xl">
            <ShieldAlert className="w-11 h-11 text-[#3b82f6] mx-auto" />
            <h2 className="font-display text-2xl font-bold text-white tracking-tight">
              Protected Stream Notice
            </h2>
            <p className="text-sm text-[#8fa6cb] leading-relaxed">
              Developer tools and source inspection are restricted on Sports Snap.
              Close developer tools to resume watching live fixtures.
            </p>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-lg bg-[#111c33] border border-[#263c68] text-sm font-medium text-white shadow-xl"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

interface MatchGroupProps {
  title: string;
  count: number;
  matches: MatchItem[];
  viewMode: ViewMode;
  watchMap: Record<string, number>;
  multiViewSlugs: Set<string>;
  onSelect: (m: MatchItem) => void;
  onShare: (m: MatchItem) => void;
  onToggleMulti: (m: MatchItem) => void;
  hideHeader?: boolean;
}

const MatchGroup: React.FC<MatchGroupProps> = ({
  title,
  count,
  matches,
  viewMode,
  watchMap,
  multiViewSlugs,
  onSelect,
  onShare,
  onToggleMulti,
  hideHeader = false,
}) => {
  return (
    <section className="space-y-4">
      {!hideHeader && (
        <div className="flex items-center gap-3">
          <h3 className="font-display text-xl font-bold text-white tracking-tight">
            {title}
          </h3>
          <span className="text-xs font-mono tabular-nums text-[#60779e]">
            {count}
          </span>
          <div className="h-px flex-1 bg-[#182644]" />
        </div>
      )}

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {matches.map((m, idx) => (
            <MatchCard
              key={`${m.event_name || 'match'}-${idx}`}
              match={m}
              watching={watchMap[getMatchSlug(m)] || 0}
              inMultiView={multiViewSlugs.has(getMatchSlug(m))}
              onSelect={onSelect}
              onShare={onShare}
              onToggleMulti={onToggleMulti}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-[#1c2b4a] bg-[#0b1324] divide-y divide-[#15213b] overflow-hidden">
          {matches.map((m, idx) => (
            <MatchListRow
              key={`${m.event_name || 'row'}-${idx}`}
              match={m}
              watching={watchMap[getMatchSlug(m)] || 0}
              inMultiView={multiViewSlugs.has(getMatchSlug(m))}
              onSelect={onSelect}
              onShare={onShare}
              onToggleMulti={onToggleMulti}
            />
          ))}
        </div>
      )}
    </section>
  );
};

const MatchCard: React.FC<{
  match: MatchItem;
  watching: number;
  inMultiView: boolean;
  onSelect: (m: MatchItem) => void;
  onShare: (m: MatchItem) => void;
  onToggleMulti: (m: MatchItem) => void;
}> = ({ match, watching, inMultiView, onSelect, onShare, onToggleMulti }) => {
  const status = matchStatus(match);
  const live = status === 'LIVE';
  const streams = live ? validStreams(match) : [];
  const playable = live && streams.length > 0;
  const info = match.eventInfo || {};
  const a = teamA(match);
  const b = teamB(match);
  const slug = getMatchSlug(match);

  return (
    <article
      onClick={() => onSelect(match)}
      className={`group rounded-xl border border-[#1c2b4a] bg-[#0b1324] p-4 sm:p-5 flex flex-col justify-between gap-3.5 sm:gap-4 transition-all duration-150 ${
        playable
          ? 'cursor-pointer hover:border-[#3b82f6]/65 hover:bg-[#0f1a30] hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-14px_rgba(37,99,235,0.45)]'
          : 'opacity-80 cursor-default'
      }`}
    >
      {/* Top 1-line unboxed metadata kicker (Zero-Pill Rule) */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0 text-[#8fa6cb]">
          {live ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#f87171] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444]" />
              LIVE
            </span>
          ) : (
            <span className="font-medium text-[#8fa6cb] shrink-0">
              {status === 'UPCOMING' ? 'Upcoming' : 'Ended'}
            </span>
          )}
          <span aria-hidden="true">·</span>
          <span className="truncate">{match.Category || 'Sports'}</span>
          {(live || watching > 0) && (
            <>
              <span aria-hidden="true">·</span>
              <span
                data-watch-slug={slug}
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[11px] text-[#60a5fa] shrink-0"
                title="Live Watchers"
              >
                <Eye className="w-3 h-3" />
                <span>{formatWatchCount(watching)}</span>
              </span>
            </>
          )}
        </div>
        <span className="font-mono tabular-nums text-[11px] text-[#60779e] shrink-0">
          {timeText(match)}
        </span>
      </div>

      {/* Matchup Crest Row */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 py-1">
        <div className="flex flex-col items-center gap-2 min-w-0">
          <TeamLogo
            primary={info.teamAFlag}
            fallback={info.event_logo}
            teamName={a}
            size="md"
          />
          <span
            title={a}
            className="text-xs font-semibold text-[#e2ecff] text-center truncate w-full"
          >
            {a}
          </span>
        </div>

        <span className="font-mono text-[11px] font-semibold text-[#60779e] px-1">
          VS
        </span>

        <div className="flex flex-col items-center gap-2 min-w-0">
          <TeamLogo
            primary={info.teamBFlag}
            fallback={info.event_logo}
            teamName={b || a}
            size="md"
          />
          <span
            title={b || eventName(match)}
            className="text-xs font-semibold text-[#e2ecff] text-center truncate w-full"
          >
            {b || '—'}
          </span>
        </div>
      </div>

      {/* Event Title & Action Footer */}
      <div className="pt-3 border-t border-[#162340] flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-white truncate">
            {match.event_name || eventName(match)}
          </h4>
          <p className="text-xs text-[#8fa6cb] truncate mt-0.5">
            {eventName(match)}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {playable ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#60a5fa] group-hover:text-[#93c5fd] whitespace-nowrap mr-1">
              <Play className="w-3 h-3 fill-current" />
              <span>
                {streams.length} server{streams.length === 1 ? '' : 's'}
              </span>
            </span>
          ) : (
            <span className="text-[11px] font-mono text-[#60779e] whitespace-nowrap">
              {live ? 'No feed' : status === 'UPCOMING' ? 'Scheduled' : 'Closed'}
            </span>
          )}
          {playable && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMulti(match);
              }}
              data-toggle-multiview={slug}
              title={inMultiView ? 'Remove from Multi-View' : 'Add to Multi-View'}
              aria-label={inMultiView ? 'Remove from Multi-View' : 'Add to Multi-View'}
              className={`h-7 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
                inMultiView
                  ? 'border-[#3b82f6]/70 bg-[#2563eb]/20 text-[#93c5fd]'
                  : 'border-[#22355a] bg-[#111c33] hover:border-[#3b82f6]/60 hover:text-white text-[#8fa6cb]'
              }`}
            >
              {inMultiView ? (
                <Check className="w-3 h-3" />
              ) : (
                <Plus className="w-3 h-3" />
              )}
              <span>Multi</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onShare(match);
            }}
            title="Share match"
            aria-label={`Share ${match.event_name || eventName(match)}`}
            className="h-7 w-7 rounded-md border border-[#22355a] bg-[#111c33] hover:border-[#3b82f6]/60 hover:text-white text-[#8fa6cb] grid place-items-center transition-colors cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
};

const MatchListRow: React.FC<{
  match: MatchItem;
  watching: number;
  inMultiView: boolean;
  onSelect: (m: MatchItem) => void;
  onShare: (m: MatchItem) => void;
  onToggleMulti: (m: MatchItem) => void;
}> = ({ match, watching, inMultiView, onSelect, onShare, onToggleMulti }) => {
  const status = matchStatus(match);
  const live = status === 'LIVE';
  const streams = live ? validStreams(match) : [];
  const playable = live && streams.length > 0;
  const info = match.eventInfo || {};
  const a = teamA(match);
  const slug = getMatchSlug(match);

  return (
    <div
      onClick={() => onSelect(match)}
      className={`px-4 py-3 flex items-center justify-between gap-4 transition-colors ${
        playable
          ? 'cursor-pointer hover:bg-[#111c33]'
          : 'opacity-75 cursor-default'
      }`}
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <TeamLogo
          primary={info.teamAFlag}
          fallback={info.event_logo}
          teamName={a}
          size="sm"
        />
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">
            {match.event_name || eventName(match)}
          </div>
          <div className="flex items-center gap-2 text-xs text-[#8fa6cb] truncate">
            {live ? (
              <span className="inline-flex items-center gap-1 font-semibold text-[#f87171]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444]" />
                LIVE
              </span>
            ) : (
              <span>{status === 'UPCOMING' ? 'Upcoming' : 'Ended'}</span>
            )}
            <span aria-hidden="true">·</span>
            <span>{match.Category || 'Sports'}</span>
            {(live || watching > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  data-watch-slug={slug}
                  className="inline-flex items-center gap-1 font-mono tabular-nums text-[#60a5fa]"
                >
                  <Eye className="w-3 h-3" />
                  <span>{formatWatchCount(watching)} watching</span>
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="truncate">{eventName(match)}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span className="hidden sm:inline font-mono text-xs tabular-nums text-[#60779e] mr-1">
          {timeText(match)}
        </span>
        {playable ? (
          <button
            type="button"
            className="px-3 py-1.5 rounded-md bg-[#2563eb]/20 border border-[#3b82f6]/50 text-[#93c5fd] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>
              Watch ({streams.length})
            </span>
          </button>
        ) : (
          <span className="text-xs font-mono text-[#60779e] w-20 text-right">
            {live ? 'No feed' : status === 'UPCOMING' ? 'Scheduled' : 'Closed'}
          </span>
        )}
        {playable && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMulti(match);
            }}
            data-toggle-multiview={slug}
            title={inMultiView ? 'Remove from Multi-View' : 'Add to Multi-View'}
            aria-label={inMultiView ? 'Remove from Multi-View' : 'Add to Multi-View'}
            className={`h-8 px-2.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
              inMultiView
                ? 'border-[#3b82f6]/70 bg-[#2563eb]/20 text-[#93c5fd]'
                : 'border-[#22355a] bg-[#111c33] hover:border-[#3b82f6]/60 hover:text-white text-[#8fa6cb]'
            }`}
          >
            {inMultiView ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Multi</span>
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onShare(match);
          }}
          title="Share match"
          aria-label={`Share ${match.event_name || eventName(match)}`}
          className="h-8 w-8 rounded-md border border-[#22355a] bg-[#111c33] hover:border-[#3b82f6]/60 hover:text-white text-[#8fa6cb] grid place-items-center transition-colors cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
