import React, { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  History,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Pin,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AdminInviteRecord,
  AdminRecord,
  ChatBanRecord,
  ChatGlobalConfig,
  ModerationLogEntry,
} from '../types';
import {
  addAdminByUid,
  AdminSessionState,
  changeAdminPasscode,
  claimPendingAdminInvite,
  clearRoomMessagesAsAdmin,
  inviteAdminByEmail,
  refreshPasscodeVaultStatus,
  revokeAdminInvite,
  revokeAdminRole,
  setupFirstAdminPasscode,
  signInAdminWithGoogle,
  signOutAdmin,
  subscribeAdminsAndInvites,
  subscribeChatBansList,
  subscribeModerationLogs,
  unbanChatSender,
  unlockAdminWithPasscode,
  updateGlobalChatConfig,
} from '../utils/adminModeration';

function maskInviteIdentifier(email: string): string {
  const local = email.split('@')[0] || '';
  if (local.length <= 2) return 'Invited user';
  return `${local.slice(0, 2)}***`;
}

interface AdminModerationModalProps {
  open: boolean;
  onClose: () => void;
  adminState: AdminSessionState;
  config: ChatGlobalConfig;
  activeRoom: string;
  activeRoomLabel: string;
  onNotify?: (msg: string) => void;
}

type AdminTab = 'controls' | 'bans' | 'admins' | 'logs';

export const AdminModerationModal: React.FC<AdminModerationModalProps> = ({
  open,
  onClose,
  adminState,
  config,
  activeRoom,
  activeRoomLabel,
  onNotify,
}) => {
  const [tab, setTab] = useState<AdminTab>('controls');
  const [bans, setBans] = useState<ChatBanRecord[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [invites, setInvites] = useState<AdminInviteRecord[]>([]);
  const [logs, setLogs] = useState<ModerationLogEntry[]>([]);

  const [pinnedDraft, setPinnedDraft] = useState(config.pinnedText);
  const [newWord, setNewWord] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'moderator'>('moderator');
  const [manualUid, setManualUid] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualRole, setManualRole] = useState<'admin' | 'moderator'>('moderator');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeConfirm, setPasscodeConfirm] = useState('');
  const [newPasscodeDraft, setNewPasscodeDraft] = useState('');

  useEffect(() => {
    setPinnedDraft(config.pinnedText);
  }, [config.pinnedText, open]);

  useEffect(() => {
    if (open && !adminState.isAdmin) {
      void refreshPasscodeVaultStatus();
    }
  }, [open, adminState.isAdmin]);

  useEffect(() => {
    if (!open || !adminState.isAdmin) {
      setBans([]);
      setAdmins([]);
      setInvites([]);
      setLogs([]);
      return;
    }
    const unsubBans = subscribeChatBansList(true, setBans);
    const unsubAdmins = subscribeAdminsAndInvites(
      adminState.authMethod === 'google',
      setAdmins,
      setInvites
    );
    const unsubLogs = subscribeModerationLogs(true, setLogs);
    return () => {
      unsubBans();
      unsubAdmins();
      unsubLogs();
    };
  }, [open, adminState.isAdmin, adminState.authMethod]);

  if (!open) return null;

  const notify = (msg: string) => {
    setErrorMsg(null);
    onNotify?.(msg);
  };

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      if (adminState.passcodeConfigured === false) {
        if (passcodeInput.trim() !== passcodeConfirm.trim()) {
          setErrorMsg('Passcodes do not match.');
          setBusy(false);
          return;
        }
        await setupFirstAdminPasscode(passcodeInput);
        setPasscodeInput('');
        setPasscodeConfirm('');
        notify('Admin passcode created and unlocked.');
      } else {
        await unlockAdminWithPasscode(passcodeInput);
        setPasscodeInput('');
        notify('Admin controls unlocked.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Passcode check failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await changeAdminPasscode(newPasscodeDraft);
      setNewPasscodeDraft('');
      notify('Admin passcode updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update passcode.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await signInAdminWithGoogle();
      notify('Signed in.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimInvite = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const role = await claimPendingAdminInvite();
      if (role) {
        notify(`Admin access activated (${role}).`);
        window.location.reload();
      } else {
        setErrorMsg('No active invite found for this email.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to claim invite.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyUid = async () => {
    if (!adminState.user?.uid) return;
    try {
      await navigator.clipboard.writeText(adminState.user.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      setErrorMsg('Could not copy UID.');
    }
  };

  const handleSaveConfig = async (patch: Partial<ChatGlobalConfig>, msg: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateGlobalChatConfig(patch, config);
      notify(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBlockedWord = async (e: React.FormEvent) => {
    e.preventDefault();
    const word = newWord.trim().toLowerCase();
    if (word.length < 2 || word.length > 40) {
      setErrorMsg('Blocked word must be 2–40 characters.');
      return;
    }
    const nextWords = Array.from(new Set([...config.blockedWords, word]));
    setNewWord('');
    await handleSaveConfig({ blockedWords: nextWords }, `Blocked word "${word}" added.`);
  };

  const handleRemoveBlockedWord = async (word: string) => {
    const nextWords = config.blockedWords.filter((w) => w !== word);
    await handleSaveConfig({ blockedWords: nextWords }, `Removed "${word}" from blocklist.`);
  };

  const handleClearRoom = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setBusy(true);
    setConfirmClear(false);
    setErrorMsg(null);
    try {
      const removed = await clearRoomMessagesAsAdmin(activeRoom);
      notify(`Cleared ${removed} message(s) in ${activeRoomLabel}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clear room.');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await inviteAdminByEmail(inviteEmail, inviteRole);
      setInviteEmail('');
      notify('Admin invite saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to invite admin.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddByUid = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await addAdminByUid(manualUid, manualEmail, manualName, manualRole);
      setManualUid('');
      setManualEmail('');
      setManualName('');
      notify('Admin role granted by UID.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to grant role.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#030712]/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Live Chat Admin & Moderation Console"
      data-admin-modal
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-[#081020] border border-[#243b6b] shadow-[0_24px_64px_rgba(2,6,18,0.85)] overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-[#0e1930] to-[#0a1326] border-b border-[#1d2e52] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#2563eb]/20 border border-[#3b82f6]/40 text-[#60a5fa] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Chat Security & Admin Console
              </h3>
              <p className="text-[11px] text-[#8fa6cb] truncate">
                {adminState.isAdmin
                  ? `Active: ${adminState.authMethod === 'passcode' ? 'Passcode Admin' : adminState.user?.displayName || 'Admin'} (${adminState.role})`
                  : 'Tight anti-spam, URL & profanity filters active'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(adminState.user || adminState.isAdmin) && (
              <button
                type="button"
                onClick={() => void signOutAdmin()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#121f3a] hover:bg-[#1a2c52] border border-[#243963] text-xs text-[#dbeafe] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{adminState.authMethod === 'passcode' ? 'Lock Admin' : 'Sign Out'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Console"
              className="p-1.5 rounded-lg bg-[#121f3a] hover:bg-[#1b2d52] text-[#8fa6cb] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-[#7f1d1d]/30 border border-[#ef4444]/40 text-[#fecaca]">
              {errorMsg}
            </div>
          )}

          {!adminState.isAdmin ? (
            <div className="space-y-4">
              {/* Primary Easy Method: Admin Passcode */}
              <form
                onSubmit={handlePasscodeSubmit}
                data-admin-passcode-form
                className="p-4 rounded-xl bg-[#0d172c] border border-[#254073] space-y-3"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <KeyRound className="w-4 h-4 text-[#60a5fa]" />
                  <span>
                    {adminState.passcodeConfigured === false
                      ? 'Set Up Admin Passcode'
                      : 'Unlock with Admin Passcode'}
                  </span>
                </div>
                <p className="text-[#9bb1d4] leading-relaxed">
                  {adminState.passcodeConfigured === false
                    ? 'Create a private admin passcode (4+ characters) for instant one-step moderation on any site or device—no account popup needed.'
                    : 'Enter your admin passcode to unlock moderation controls: delete spam, mute users, lock chat, set slow mode, and pin announcements.'}
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    required
                    minLength={4}
                    maxLength={64}
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder={
                      adminState.passcodeConfigured === false
                        ? 'Create passcode (min 4 chars)'
                        : 'Enter admin passcode...'
                    }
                    data-admin-passcode-input
                    className="flex-1 h-9 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                  />
                  {adminState.passcodeConfigured === false && (
                    <input
                      type="password"
                      required
                      minLength={4}
                      maxLength={64}
                      value={passcodeConfirm}
                      onChange={(e) => setPasscodeConfirm(e.target.value)}
                      placeholder="Confirm passcode"
                      data-admin-passcode-confirm
                      className="flex-1 h-9 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    data-admin-passcode-submit
                    className="h-9 px-4 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {adminState.passcodeConfigured === false ? 'Save & Unlock' : 'Unlock Admin'}
                  </button>
                </div>
              </form>

              {/* Secondary Optional Account Sign-In */}
              {!adminState.user ? (
                <div className="p-4 rounded-xl bg-[#0a1222] border border-[#1a2b4d] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-[#dbeafe]">
                      <Shield className="w-3.5 h-3.5 text-[#60a5fa]" />
                      <span>Optional Account Sign-In</span>
                    </div>
                    <p className="text-[11px] text-[#7d95bc] mt-0.5">
                      Alternative sign-in for authorized site owner accounts.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSignIn}
                    data-admin-google-signin
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#14223e] hover:bg-[#1c2f54] border border-[#243963] text-white font-semibold text-xs cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign In</span>
                  </button>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#0a1222] border border-[#1a2b4d] space-y-3">
                  <div className="text-sm font-bold text-white">
                    Signed in as {adminState.user.displayName || 'Guest Account'}
                  </div>
                  <p className="text-[#9bb1d4] leading-relaxed">
                    This account does not have an Admin or Moderator role assigned. You can unlock immediately using the Admin Passcode above.
                  </p>

                  {adminState.pendingInviteRole && (
                    <div className="p-3 rounded-lg bg-[#1d4ed8]/20 border border-[#3b82f6]/50 flex items-center justify-between gap-3">
                      <span className="text-[#dbeafe]">
                        You have a pending invite for{' '}
                        <strong className="uppercase">{adminState.pendingInviteRole}</strong> access!
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleClaimInvite}
                        className="px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer shrink-0"
                      >
                        Activate Role
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#060c18] border border-[#1f325a]">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[#60779e]">
                        Your Account ID
                      </div>
                      <div className="font-mono text-[11px] text-[#dbeafe] truncate">
                        {adminState.user.uid}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyUid}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#14223e] hover:bg-[#1c2f54] border border-[#243963] text-[#93c5fd] cursor-pointer shrink-0"
                    >
                      {copiedUid ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUid ? 'Copied' : 'Copy ID'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Admin Tabs */}
              <div className="flex items-center gap-1.5 border-b border-[#192847] pb-2.5 overflow-x-auto">
                {[
                  { id: 'controls' as const, label: 'Room Rules', icon: Lock },
                  { id: 'bans' as const, label: `Banned (${bans.length})`, icon: Ban },
                  { id: 'admins' as const, label: adminState.authMethod === 'google' ? `Access (${admins.length})` : 'Access & Passcode', icon: UserCheck },
                  { id: 'logs' as const, label: 'Mod Log', icon: History },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                        active
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#0f1a31] text-[#8fa6cb] hover:text-white border border-[#1d2e52]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: ROOM RULES & CONTROLS */}
              {tab === 'controls' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleSaveConfig(
                          { locked: !config.locked },
                          config.locked ? 'Chat unlocked.' : 'Chat locked for all fans.'
                        )
                      }
                      className={`flex items-center justify-between p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                        config.locked
                          ? 'bg-[#7f1d1d]/25 border-[#ef4444]/50 text-[#fecaca]'
                          : 'bg-[#0d172c] border-[#1e3159] hover:border-[#3b82f6]/60 text-white'
                      }`}
                    >
                      <div>
                        <div className="font-bold flex items-center gap-1.5">
                          {config.locked ? (
                            <Lock className="w-3.5 h-3.5 text-[#f87171]" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5 text-[#60a5fa]" />
                          )}
                          <span>{config.locked ? 'Chat Locked' : 'Chat Open'}</span>
                        </div>
                        <div className="text-[11px] text-[#8fa6cb] mt-0.5">
                          {config.locked
                            ? 'Only admins can post right now'
                            : 'Toggle read-only emergency lock'}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#060c18] border border-[#243963]">
                        {config.locked ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <div className="p-3.5 rounded-xl bg-[#0d172c] border border-[#1e3159] space-y-2">
                      <div className="font-bold text-white">Slow Mode Cooldown</div>
                      <div className="flex items-center gap-1.5">
                        {[3, 10, 30, 60].map((secs) => (
                          <button
                            key={secs}
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleSaveConfig(
                                { slowModeSeconds: secs },
                                `Slow mode set to ${secs}s.`
                              )
                            }
                            className={`flex-1 py-1 rounded-md font-mono text-[11px] border cursor-pointer ${
                              config.slowModeSeconds === secs
                                ? 'bg-[#2563eb] border-[#3b82f6] text-white font-bold'
                                : 'bg-[#060c18] border-[#21345c] text-[#8fa6cb] hover:text-white'
                            }`}
                          >
                            {secs}s
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* GIF Policy Toggles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleSaveConfig(
                          { allowGifs: !config.allowGifs },
                          config.allowGifs ? 'GIFs disabled for fans.' : 'Sports GIFs enabled.'
                        )
                      }
                      className="flex items-center justify-between p-3 rounded-xl bg-[#0d172c] border border-[#1e3159] hover:border-[#3b82f6]/50 cursor-pointer"
                    >
                      <span className="font-semibold text-white">Allow Sports GIFs</span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                          config.allowGifs
                            ? 'bg-[#2563eb]/25 text-[#93c5fd]'
                            : 'bg-[#7f1d1d]/30 text-[#fca5a5]'
                        }`}
                      >
                        {config.allowGifs ? 'ENABLED' : 'BLOCKED'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleSaveConfig(
                          { allowCustomGifUrls: !config.allowCustomGifUrls },
                          config.allowCustomGifUrls
                            ? 'External Giphy/Tenor GIF URLs disabled.'
                            : 'External Giphy/Tenor GIF URLs enabled.'
                        )
                      }
                      className="flex items-center justify-between p-3 rounded-xl bg-[#0d172c] border border-[#1e3159] hover:border-[#3b82f6]/50 cursor-pointer"
                    >
                      <span className="font-semibold text-white">Allow Giphy/Tenor URLs</span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                          config.allowCustomGifUrls
                            ? 'bg-[#2563eb]/25 text-[#93c5fd]'
                            : 'bg-[#7f1d1d]/30 text-[#fca5a5]'
                        }`}
                      >
                        {config.allowCustomGifUrls ? 'ENABLED' : 'BUNDLED ONLY'}
                      </span>
                    </button>
                  </div>

                  {/* Pinned Broadcast Announcement */}
                  <div className="p-3.5 rounded-xl bg-[#0d172c] border border-[#1e3159] space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-white">
                      <Pin className="w-3.5 h-3.5 text-[#60a5fa]" />
                      <span>Pinned Chat Announcement</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={220}
                        value={pinnedDraft}
                        onChange={(e) => setPinnedDraft(e.target.value)}
                        placeholder="Pin match notice or chat rules..."
                        className="flex-1 h-8 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleSaveConfig(
                            {
                              pinnedText: pinnedDraft,
                              pinnedAuthor: adminState.user?.displayName || 'Admin',
                            },
                            pinnedDraft.trim() ? 'Pinned banner updated.' : 'Pinned banner cleared.'
                          )
                        }
                        className="h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer shrink-0"
                      >
                        Save
                      </button>
                      {config.pinnedText && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPinnedDraft('');
                            void handleSaveConfig({ pinnedText: '' }, 'Pinned banner cleared.');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[#14223e] hover:bg-[#1d3158] text-[#93c5fd] cursor-pointer shrink-0"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Custom Blocked Words */}
                  <div className="p-3.5 rounded-xl bg-[#0d172c] border border-[#1e3159] space-y-2.5">
                    <div>
                      <div className="font-bold text-white">Custom Blocked Words Filter</div>
                      <p className="text-[11px] text-[#8fa6cb]">
                        Runs alongside built-in server-side URL & profanity rules.
                      </p>
                    </div>
                    <form onSubmit={handleAddBlockedWord} className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={40}
                        value={newWord}
                        onChange={(e) => setNewWord(e.target.value)}
                        placeholder="Add spam keyword or bad word..."
                        className="flex-1 h-8 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy || !newWord.trim()}
                        className="h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-45 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add</span>
                      </button>
                    </form>
                    {config.blockedWords.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {config.blockedWords.map((word) => (
                          <span
                            key={word}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#060c18] border border-[#223660] text-[#dbeafe]"
                          >
                            <span>{word}</span>
                            <button
                              type="button"
                              onClick={() => void handleRemoveBlockedWord(word)}
                              aria-label={`Remove ${word}`}
                              className="text-[#7d95bc] hover:text-[#f87171] cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Clear Active Room */}
                  <div className="p-3.5 rounded-xl bg-[#0d172c] border border-[#1e3159] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">
                        Clear Room: {activeRoomLabel}
                      </div>
                      <div className="text-[11px] text-[#8fa6cb]">
                        Deletes up to 100 recent messages in this room.
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {confirmClear && (
                        <button
                          type="button"
                          onClick={() => setConfirmClear(false)}
                          className="h-8 px-2.5 rounded-lg bg-[#14223e] text-[#93c5fd] cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleClearRoom}
                        className="h-8 px-3 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{confirmClear ? 'Confirm Clear' : 'Purge Room'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: BANNED USERS */}
              {tab === 'bans' && (
                <div className="space-y-2.5">
                  {bans.length === 0 ? (
                    <div className="py-10 text-center text-[#7d95bc]">
                      No muted or banned users right now. Click the Ban icon on any chat message to mute a spammer.
                    </div>
                  ) : (
                    bans.map((ban) => {
                      const expired = ban.expiresAt !== null && ban.expiresAt <= Date.now();
                      return (
                        <div
                          key={ban.senderId}
                          className="p-3 rounded-xl bg-[#0d172c] border border-[#1e3159] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-white truncate">
                                {ban.author}
                              </span>
                              <span className="font-mono text-[10px] text-[#60779e] truncate">
                                {ban.senderId}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#9bb1d4] mt-0.5 truncate">
                              {ban.reason} ·{' '}
                              {ban.expiresAt === null
                                ? 'Permanent'
                                : expired
                                ? 'Expired'
                                : `Until ${new Date(ban.expiresAt).toLocaleString()}`}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void unbanChatSender(ban.senderId, ban.author).then(() =>
                                notify(`Unbanned ${ban.author}.`)
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#14223e] hover:bg-[#1e3461] border border-[#2a457a] text-[#93c5fd] font-semibold cursor-pointer shrink-0"
                          >
                            Unban
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB 3: ACCESS & PASSCODE */}
              {tab === 'admins' && (
                <div className="space-y-4">
                  {/* Change Admin Passcode (available to all unlocked admins) */}
                  <form
                    onSubmit={handleChangePasscode}
                    className="p-3.5 rounded-xl bg-[#0d172c] border border-[#254073] space-y-2.5"
                  >
                    <div className="font-bold text-white flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#60a5fa]" />
                      <span>Update Admin Passcode</span>
                    </div>
                    <p className="text-[11px] text-[#8fa6cb]">
                      Share your passcode only with trusted moderators. Updating it immediately invalidates the old passcode everywhere.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        required
                        minLength={4}
                        maxLength={64}
                        value={newPasscodeDraft}
                        onChange={(e) => setNewPasscodeDraft(e.target.value)}
                        placeholder="New admin passcode (min 4 chars)"
                        className="flex-1 h-8 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy || newPasscodeDraft.trim().length < 4}
                        className="h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-45 text-white font-semibold cursor-pointer shrink-0"
                      >
                        Update
                      </button>
                    </div>
                  </form>

                  {adminState.authMethod === 'google' && (
                    <>
                      <form
                        onSubmit={handleInviteEmail}
                        className="p-3.5 rounded-xl bg-[#0d172c] border border-[#1e3159] space-y-2.5"
                      >
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <UserPlus className="w-3.5 h-3.5 text-[#60a5fa]" />
                          <span>Invite New Admin / Moderator</span>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="email"
                            required
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder="moderator@example.com"
                            className="flex-1 h-8 px-3 rounded-lg bg-[#060c18] border border-[#21345c] focus:border-[#3b82f6] text-white outline-none"
                          />
                          <select
                            value={inviteRole}
                            onChange={(e) =>
                              setInviteRole(e.target.value as 'admin' | 'moderator')
                            }
                            className="h-8 px-2.5 rounded-lg bg-[#060c18] border border-[#21345c] text-white outline-none"
                          >
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                          <button
                            type="submit"
                            disabled={busy || !inviteEmail.trim()}
                            className="h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer"
                          >
                            Send Invite
                          </button>
                        </div>
                      </form>

                      {/* Active Admins List */}
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#8fa6cb]">
                          Active Admins ({admins.length})
                        </div>
                        {admins.map((adm) => (
                          <div
                            key={adm.uid}
                            className="p-3 rounded-xl bg-[#0d172c] border border-[#1e3159] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-white truncate">
                                  {adm.displayName}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-[#2563eb]/25 border border-[#3b82f6]/40 text-[10px] font-mono uppercase text-[#93c5fd]">
                                  {adm.role}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#8fa6cb] font-mono truncate">
                                ID: {adm.uid}
                              </div>
                            </div>
                            {adm.role !== 'super_admin' &&
                              adm.uid !== adminState.user?.uid && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void revokeAdminRole(adm.uid).then(() =>
                                      notify(`Removed ${adm.displayName || 'admin'}.`)
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-md bg-[#7f1d1d]/30 hover:bg-[#7f1d1d]/50 border border-[#ef4444]/40 text-[#fecaca] cursor-pointer shrink-0"
                                >
                                  Revoke
                                </button>
                              )}
                          </div>
                        ))}
                      </div>

                      {/* Pending Invites */}
                      {invites.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-[#8fa6cb]">
                            Pending Invites ({invites.length})
                          </div>
                          {invites.map((inv) => (
                            <div
                              key={inv.email}
                              className="p-2.5 rounded-lg bg-[#091224] border border-[#1c2d52] flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="text-white font-medium">
                                  {maskInviteIdentifier(inv.email)}
                                </span>
                                <span className="ml-2 text-[10px] font-mono uppercase text-[#60a5fa]">
                                  {inv.role}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void revokeAdminInvite(inv.email).then(() =>
                                    notify('Canceled pending invite.')
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#14223e] text-[#93c5fd] hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Manual Add by ID */}
                      <form
                        onSubmit={handleAddByUid}
                        className="p-3.5 rounded-xl bg-[#091224] border border-[#1a2b4d] space-y-2"
                      >
                        <div className="font-semibold text-[#dbeafe]">
                          Grant Directly by Account ID
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            value={manualUid}
                            onChange={(e) => setManualUid(e.target.value)}
                            placeholder="Account ID"
                            className="h-8 px-2.5 rounded bg-[#060c18] border border-[#21345c] text-white outline-none"
                          />
                          <input
                            type="email"
                            required
                            value={manualEmail}
                            onChange={(e) => setManualEmail(e.target.value)}
                            placeholder="Account email"
                            className="h-8 px-2.5 rounded bg-[#060c18] border border-[#21345c] text-white outline-none"
                          />
                          <input
                            type="text"
                            required
                            value={manualName}
                            onChange={(e) => setManualName(e.target.value)}
                            placeholder="Display name"
                            className="h-8 px-2.5 rounded bg-[#060c18] border border-[#21345c] text-white outline-none"
                          />
                          <div className="flex gap-2">
                            <select
                              value={manualRole}
                              onChange={(e) =>
                                setManualRole(e.target.value as 'admin' | 'moderator')
                              }
                              className="flex-1 h-8 px-2 rounded bg-[#060c18] border border-[#21345c] text-white outline-none"
                            >
                              <option value="moderator">Moderator</option>
                              <option value="admin">Admin</option>
                            </select>
                            <button
                              type="submit"
                              disabled={busy}
                              className="h-8 px-3 rounded bg-[#1e3a8a] hover:bg-[#2563eb] text-white font-semibold cursor-pointer"
                            >
                              Grant
                            </button>
                          </div>
                        </div>
                      </form>
                    </>
                  )}
                </div>
              )}

              {/* TAB 4: MODERATION LOG */}
              {tab === 'logs' && (
                <div className="space-y-2">
                  {logs.length === 0 ? (
                    <div className="py-10 text-center text-[#7d95bc]">
                      No moderation events logged yet.
                    </div>
                  ) : (
                    logs.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-2.5 rounded-lg bg-[#0d172c] border border-[#1d3057] flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#16274a] text-[#93c5fd]">
                              {entry.action}
                            </span>
                            <span className="font-semibold text-white truncate">
                              {entry.actorName}
                            </span>
                          </div>
                          <div className="text-[#9bb1d4] mt-1">{entry.detail}</div>
                        </div>
                        <span className="font-mono text-[10px] text-[#60779e] shrink-0">
                          {new Date(entry.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
