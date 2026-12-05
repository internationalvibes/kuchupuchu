import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  AdminInviteRecord,
  AdminRecord,
  AdminRoleType,
  ChatBanRecord,
  ChatGlobalConfig,
  ModerationLogEntry,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'eshmarai2055@gmail.com';

export const DEFAULT_CHAT_CONFIG: ChatGlobalConfig = {
  locked: false,
  slowModeSeconds: 3,
  allowGifs: true,
  allowCustomGifUrls: true,
  blockedWords: [],
  pinnedText: '',
  pinnedAuthor: '',
  updatedAt: 0,
  updatedByUid: '',
};

export interface AdminSessionState {
  authReady: boolean;
  user: User | null;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  role: AdminRoleType | null;
  authMethod: 'google' | 'passcode' | null;
  passcodeConfigured: boolean | null;
  pendingInviteRole: 'admin' | 'moderator' | null;
}

// Held strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryPasscodeProof: string | null = null;
let cachedPasscodeConfigured: boolean | null = null;
let cachedGoogleState: {
  authReady: boolean;
  user: User | null;
  role: AdminRoleType | null;
  isSuper: boolean;
  pendingInviteRole: 'admin' | 'moderator' | null;
} = {
  authReady: false,
  user: null,
  role: null,
  isSuper: false,
  pendingInviteRole: null,
};

const sessionListeners = new Set<(state: AdminSessionState) => void>();

function buildSessionState(): AdminSessionState {
  const googleAdmin = cachedGoogleState.role !== null;
  const passcodeAdmin = inMemoryPasscodeProof !== null;
  const effectiveRole: AdminRoleType | null =
    cachedGoogleState.role ?? (passcodeAdmin ? 'super_admin' : null);

  return {
    authReady: cachedGoogleState.authReady,
    user: cachedGoogleState.user,
    isAdmin: googleAdmin || passcodeAdmin,
    isSuperAdmin:
      cachedGoogleState.isSuper ||
      cachedGoogleState.role === 'super_admin' ||
      passcodeAdmin,
    role: effectiveRole,
    authMethod: googleAdmin ? 'google' : passcodeAdmin ? 'passcode' : null,
    passcodeConfigured: cachedPasscodeConfigured,
    pendingInviteRole: cachedGoogleState.pendingInviteRole,
  };
}

function notifySessionListeners(): void {
  const snap = buildSessionState();
  for (const listener of sessionListeners) {
    listener(snap);
  }
}

export function isPasscodeAdminActive(): boolean {
  return inMemoryPasscodeProof !== null;
}

export function getPasscodeProof(): string | null {
  return inMemoryPasscodeProof;
}

export function isGoogleAdminActive(): boolean {
  return Boolean(auth.currentUser && cachedGoogleState.role !== null);
}

function generateId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw}`.slice(0, 48);
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Secure crypto hashing is unavailable in this browser.');
}

async function computeClientProof(passcode: string): Promise<string> {
  return sha256Hex(`sportssnap_v1:${passcode.trim()}`);
}

function getActorUidForWrite(): string {
  if (isGoogleAdminActive() && auth.currentUser) {
    return auth.currentUser.uid;
  }
  if (inMemoryPasscodeProof) {
    return 'passcode_admin';
  }
  throw new Error('Admin access required.');
}

function attachPasscodeProof(
  batch: WriteBatch,
  proofId: string,
  targetId: string
): void {
  if (isGoogleAdminActive()) return;
  if (!inMemoryPasscodeProof) {
    throw new Error('Admin access required.');
  }
  batch.set(doc(db, 'admin_proofs', proofId.slice(0, 140)), {
    proof: inMemoryPasscodeProof,
    targetId: targetId.slice(0, 160),
    createdAt: serverTimestamp(),
  });
}

async function writeModLog(
  action: string,
  targetId: string,
  detail: string
): Promise<void> {
  const isGoogle = isGoogleAdminActive();
  if (!isGoogle && !inMemoryPasscodeProof) return;

  const logId = generateId('log');
  const path = `moderation_logs/${logId}`;
  const actorUid = isGoogle && auth.currentUser ? auth.currentUser.uid : 'passcode_admin';
  const actorName =
    isGoogle && auth.currentUser
      ? (auth.currentUser.displayName || 'Admin').slice(0, 60)
      : 'Admin';

  try {
    const batch = writeBatch(db);
    if (!isGoogle) {
      attachPasscodeProof(batch, `log_${logId}`, logId);
    }
    batch.set(doc(db, 'moderation_logs', logId), {
      id: logId,
      action: action.slice(0, 40),
      targetId: targetId.slice(0, 160),
      detail: detail.slice(0, 200),
      actorUid,
      actorName,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function refreshPasscodeVaultStatus(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admin_vault_meta', 'status'));
    const configured = snap.exists() && snap.data().configured === true;
    cachedPasscodeConfigured = configured;
    notifySessionListeners();
    return configured;
  } catch {
    return cachedPasscodeConfigured ?? false;
  }
}

export async function setupFirstAdminPasscode(passcode: string): Promise<void> {
  const clean = passcode.trim();
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('Passcode must be 4–64 characters long.');
  }
  const proof = await computeClientProof(clean);
  const passHash = await sha256Hex(proof);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admin_vault', 'passcode'), {
      passHash,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'admin_vault_meta', 'status'), {
      configured: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    inMemoryPasscodeProof = proof;
    cachedPasscodeConfigured = true;
    notifySessionListeners();
    await writeModLog('setup_passcode', 'vault', 'Admin passcode configured');
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      cachedPasscodeConfigured = true;
      notifySessionListeners();
      throw new Error('Admin passcode is already configured. Enter your passcode to unlock.');
    }
    handleFirestoreError(error, OperationType.WRITE, 'admin_vault/passcode');
  }
}

export async function unlockAdminWithPasscode(passcode: string): Promise<void> {
  const clean = passcode.trim();
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('Enter a valid passcode (4–64 characters).');
  }
  const proof = await computeClientProof(clean);
  const verifyId = generateId('verify');

  try {
    await setDoc(doc(db, 'admin_proofs', verifyId), {
      proof,
      targetId: 'verify',
      createdAt: serverTimestamp(),
    });
    inMemoryPasscodeProof = proof;
    cachedPasscodeConfigured = true;
    notifySessionListeners();
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      throw new Error('Incorrect Admin Passcode.');
    }
    handleFirestoreError(error, OperationType.WRITE, `admin_proofs/${verifyId}`);
  }
}

export async function changeAdminPasscode(newPasscode: string): Promise<void> {
  const clean = newPasscode.trim();
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('New passcode must be 4–64 characters long.');
  }
  const isGoogle = isGoogleAdminActive();
  if (!isGoogle && !inMemoryPasscodeProof) {
    throw new Error('Unlock Admin first before changing passcode.');
  }

  const newProof = await computeClientProof(clean);
  const newPassHash = await sha256Hex(newProof);

  try {
    const batch = writeBatch(db);
    if (!isGoogle && inMemoryPasscodeProof) {
      batch.set(doc(db, 'admin_proofs', 'vault_passcode'), {
        proof: inMemoryPasscodeProof,
        targetId: 'vault_passcode',
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'admin_vault', 'passcode'), {
      passHash: newPassHash,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'admin_vault_meta', 'status'), {
      configured: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    if (inMemoryPasscodeProof) {
      inMemoryPasscodeProof = newProof;
    }
    cachedPasscodeConfigured = true;
    notifySessionListeners();
    await writeModLog('change_passcode', 'vault', 'Admin passcode updated');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'admin_vault/passcode');
  }
}

export async function signInAdminWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Account sign-in is not authorized on this domain. Use Admin Passcode above for instant access on any site.'
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Sign-in popup was blocked by your browser. Allow popups or use Admin Passcode above.'
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Sign-in was canceled. You can also unlock with Admin Passcode above.');
    }
    throw err instanceof Error ? err : new Error('Authentication failed. Use Admin Passcode above.');
  }
}

export async function signOutAdmin(): Promise<void> {
  inMemoryPasscodeProof = null;
  notifySessionListeners();
  if (auth.currentUser) {
    await signOut(auth);
  }
}

export async function claimPendingAdminInvite(): Promise<AdminRoleType | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) return null;
  const emailKey = user.email.toLowerCase();
  const inviteRef = doc(db, 'admin_invites', emailKey);
  try {
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) return null;
    const data = inviteSnap.data();
    const role: 'admin' | 'moderator' =
      data.role === 'admin' ? 'admin' : 'moderator';
    await setDoc(doc(db, 'admins', user.uid), {
      uid: user.uid,
      email: emailKey,
      displayName: (user.displayName || emailKey.split('@')[0] || 'Moderator').slice(0, 60),
      role,
      addedByUid: user.uid,
      createdAt: serverTimestamp(),
    });
    await deleteDoc(inviteRef);
    return role;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${user.uid}`);
  }
}

let authUnsub: (() => void) | null = null;

function ensureAuthSubscription(): void {
  if (authUnsub) return;
  void refreshPasscodeVaultStatus();

  authUnsub = onAuthStateChanged(auth, async (user) => {
    if (!user) {
      cachedGoogleState = {
        authReady: true,
        user: null,
        role: null,
        isSuper: false,
        pendingInviteRole: null,
      };
      notifySessionListeners();
      return;
    }

    const emailLower = (user.email || '').toLowerCase();
    const isSuper =
      user.emailVerified === true &&
      emailLower === BOOTSTRAPPED_SUPER_ADMIN_EMAIL;

    let role: AdminRoleType | null = isSuper ? 'super_admin' : null;
    let pendingInviteRole: 'admin' | 'moderator' | null = null;

    try {
      const adminRef = doc(db, 'admins', user.uid);
      const snap = await getDoc(adminRef);
      if (snap.exists()) {
        const docRole = snap.data().role;
        if (
          docRole === 'super_admin' ||
          docRole === 'admin' ||
          docRole === 'moderator'
        ) {
          role = docRole;
        }
      } else if (isSuper) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: emailLower,
          displayName: (user.displayName || 'Site Owner').slice(0, 60),
          role: 'super_admin',
          addedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        role = 'super_admin';
      } else if (user.emailVerified && emailLower) {
        const invSnap = await getDoc(doc(db, 'admin_invites', emailLower));
        if (invSnap.exists()) {
          const r = invSnap.data().role;
          pendingInviteRole = r === 'admin' ? 'admin' : 'moderator';
        }
      }
    } catch {
      // Keep resolved bootstrapped role when Firestore doc lookup fails
    }

    cachedGoogleState = {
      authReady: true,
      user,
      role,
      isSuper,
      pendingInviteRole,
    };
    notifySessionListeners();
  });
}

export function subscribeAdminSession(
  listener: (state: AdminSessionState) => void
): () => void {
  sessionListeners.add(listener);
  listener(buildSessionState());
  ensureAuthSubscription();
  return () => {
    sessionListeners.delete(listener);
  };
}

export async function updateGlobalChatConfig(
  next: Partial<
    Pick<
      ChatGlobalConfig,
      | 'locked'
      | 'slowModeSeconds'
      | 'allowGifs'
      | 'allowCustomGifUrls'
      | 'blockedWords'
      | 'pinnedText'
      | 'pinnedAuthor'
    >
  >,
  current: ChatGlobalConfig
): Promise<void> {
  const actorUid = getActorUidForWrite();
  const slowMode = Math.min(
    120,
    Math.max(3, Math.round(next.slowModeSeconds ?? current.slowModeSeconds ?? 3))
  );
  const blockedWords = (next.blockedWords ?? current.blockedWords ?? [])
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 2 && w.length <= 40)
    .slice(0, 100);

  const payload = {
    locked: next.locked ?? current.locked,
    slowModeSeconds: slowMode,
    allowGifs: next.allowGifs ?? current.allowGifs,
    allowCustomGifUrls: next.allowCustomGifUrls ?? current.allowCustomGifUrls,
    blockedWords: Array.from(new Set(blockedWords)),
    pinnedText: (next.pinnedText ?? current.pinnedText ?? '').trim().slice(0, 220),
    pinnedAuthor: (
      next.pinnedAuthor ??
      current.pinnedAuthor ??
      auth.currentUser?.displayName ??
      'Admin'
    )
      .trim()
      .slice(0, 24),
    updatedAt: serverTimestamp(),
    updatedByUid: actorUid,
  };

  try {
    const batch = writeBatch(db);
    attachPasscodeProof(batch, 'cfg_global', 'global');
    batch.set(doc(db, 'chat_config', 'global'), payload);
    await batch.commit();
    await writeModLog(
      'update_config',
      'global',
      `Locked:${payload.locked} Slow:${payload.slowModeSeconds}s GIFs:${payload.allowGifs}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'chat_config/global');
  }
}

export async function deleteChatMessageAsAdmin(
  roomId: string,
  messageId: string,
  author: string
): Promise<void> {
  const path = `chat_rooms/${roomId}/messages/${messageId}`;
  try {
    const batch = writeBatch(db);
    attachPasscodeProof(batch, `del_${messageId}`, messageId);
    batch.delete(doc(db, 'chat_rooms', roomId, 'messages', messageId));
    await batch.commit();
    await writeModLog(
      'delete_message',
      messageId,
      `Deleted message by ${author.slice(0, 24)} in ${roomId}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearRoomMessagesAsAdmin(roomId: string): Promise<number> {
  const path = `chat_rooms/${roomId}/messages`;
  try {
    const q = query(collection(db, 'chat_rooms', roomId, 'messages'), limit(99));
    const snap = await getDocs(q);
    if (snap.empty) return 0;
    const batch = writeBatch(db);
    attachPasscodeProof(batch, `purge_${roomId}`, roomId);
    snap.forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
    await writeModLog(
      'clear_room',
      roomId,
      `Cleared ${snap.size} messages in ${roomId}`
    );
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function banChatSender(
  senderId: string,
  author: string,
  reason: string,
  durationMinutes: number | null
): Promise<void> {
  const actorUid = getActorUidForWrite();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(senderId)) {
    throw new Error('Invalid user sender ID.');
  }

  const cleanReason = reason.trim().slice(0, 140) || 'Chat rules violation (spam/abuse/URL)';
  const expiresAt =
    durationMinutes && durationMinutes > 0
      ? Timestamp.fromMillis(Date.now() + durationMinutes * 60_000)
      : null;

  const path = `chat_bans/${senderId}`;
  try {
    const batch = writeBatch(db);
    attachPasscodeProof(batch, `ban_${senderId}`, senderId);
    batch.set(doc(db, 'chat_bans', senderId), {
      senderId,
      author: author.trim().slice(0, 24) || 'Fan',
      reason: cleanReason,
      bannedByUid: actorUid,
      expiresAt,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await writeModLog(
      'ban_user',
      senderId,
      `${author.slice(0, 24)} (${durationMinutes ? `${durationMinutes}m` : 'Permanent'}): ${cleanReason}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function unbanChatSender(
  senderId: string,
  author?: string
): Promise<void> {
  const path = `chat_bans/${senderId}`;
  try {
    const batch = writeBatch(db);
    attachPasscodeProof(batch, `unban_${senderId}`, senderId);
    batch.delete(doc(db, 'chat_bans', senderId));
    await batch.commit();
    await writeModLog(
      'unban_user',
      senderId,
      `Unbanned ${author ? author.slice(0, 24) : senderId}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function inviteAdminByEmail(
  email: string,
  role: 'admin' | 'moderator'
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isGoogleAdminActive()) {
    throw new Error('Verified account sign-in required for email invites.');
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  const path = `admin_invites/${cleanEmail}`;
  try {
    await setDoc(doc(db, 'admin_invites', cleanEmail), {
      email: cleanEmail,
      role,
      invitedByUid: user.uid,
      createdAt: serverTimestamp(),
    });
    await writeModLog('invite_admin', 'invite', `Invited as ${role}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addAdminByUid(
  uid: string,
  email: string,
  displayName: string,
  role: 'admin' | 'moderator'
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isGoogleAdminActive()) {
    throw new Error('Verified account sign-in required for Account ID grants.');
  }
  const cleanUid = uid.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(cleanUid)) {
    throw new Error('Enter a valid Account ID.');
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      email: cleanEmail,
      displayName: displayName.trim().slice(0, 60) || 'Moderator',
      role,
      addedByUid: user.uid,
      createdAt: serverTimestamp(),
    });
    await writeModLog(
      'add_admin',
      cleanUid,
      `Added ${displayName.trim().slice(0, 40) || 'Moderator'} as ${role}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeAdminRole(uid: string): Promise<void> {
  const path = `admins/${uid}`;
  try {
    await deleteDoc(doc(db, 'admins', uid));
    await writeModLog('revoke_admin', uid, 'Revoked admin access');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function revokeAdminInvite(emailKey: string): Promise<void> {
  const path = `admin_invites/${emailKey}`;
  try {
    await deleteDoc(doc(db, 'admin_invites', emailKey));
    await writeModLog('revoke_invite', 'invite', 'Canceled pending invite');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeChatBansList(
  enabled: boolean,
  listener: (bans: ChatBanRecord[]) => void
): () => void {
  if (!enabled) {
    listener([]);
    return () => {};
  }
  const q = query(collection(db, 'chat_bans'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: ChatBanRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        list.push({
          senderId: typeof d.senderId === 'string' ? d.senderId : docSnap.id,
          author: typeof d.author === 'string' ? d.author : 'Fan',
          reason: typeof d.reason === 'string' ? d.reason : 'Banned',
          bannedByUid: typeof d.bannedByUid === 'string' ? d.bannedByUid : '',
          expiresAt:
            d.expiresAt && typeof d.expiresAt.toMillis === 'function'
              ? d.expiresAt.toMillis()
              : null,
          createdAt:
            d.createdAt && typeof d.createdAt.toMillis === 'function'
              ? d.createdAt.toMillis()
              : Date.now(),
        });
      });
      list.sort((a, b) => b.createdAt - a.createdAt);
      listener(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'chat_bans');
      } catch {
        // Logged cleanly
      }
    }
  );
}

export function subscribeAdminsAndInvites(
  enabled: boolean,
  onAdmins: (list: AdminRecord[]) => void,
  onInvites: (list: AdminInviteRecord[]) => void
): () => void {
  if (!enabled || !isGoogleAdminActive()) {
    onAdmins([]);
    onInvites([]);
    return () => {};
  }
  const unsubAdmins = onSnapshot(
    query(collection(db, 'admins'), limit(50)),
    (snap) => {
      const list: AdminRecord[] = [];
      snap.forEach((dSnap) => {
        const d = dSnap.data();
        list.push({
          uid: typeof d.uid === 'string' ? d.uid : dSnap.id,
          email: typeof d.email === 'string' ? d.email : '',
          displayName: typeof d.displayName === 'string' ? d.displayName : 'Admin',
          role:
            d.role === 'super_admin' || d.role === 'admin' || d.role === 'moderator'
              ? d.role
              : 'moderator',
          addedByUid: typeof d.addedByUid === 'string' ? d.addedByUid : '',
          createdAt:
            d.createdAt && typeof d.createdAt.toMillis === 'function'
              ? d.createdAt.toMillis()
              : Date.now(),
        });
      });
      onAdmins(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'admins');
      } catch {
        // Logged cleanly
      }
    }
  );

  const unsubInvites = onSnapshot(
    query(collection(db, 'admin_invites'), limit(50)),
    (snap) => {
      const list: AdminInviteRecord[] = [];
      snap.forEach((dSnap) => {
        const d = dSnap.data();
        list.push({
          email: typeof d.email === 'string' ? d.email : dSnap.id,
          role: d.role === 'admin' ? 'admin' : 'moderator',
          invitedByUid: typeof d.invitedByUid === 'string' ? d.invitedByUid : '',
          createdAt:
            d.createdAt && typeof d.createdAt.toMillis === 'function'
              ? d.createdAt.toMillis()
              : Date.now(),
        });
      });
      onInvites(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'admin_invites');
      } catch {
        // Logged cleanly
      }
    }
  );

  return () => {
    unsubAdmins();
    unsubInvites();
  };
}

export function subscribeModerationLogs(
  enabled: boolean,
  listener: (logs: ModerationLogEntry[]) => void
): () => void {
  if (!enabled) {
    listener([]);
    return () => {};
  }
  const q = query(
    collection(db, 'moderation_logs'),
    orderBy('createdAt', 'desc'),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ModerationLogEntry[] = [];
      snap.forEach((dSnap) => {
        const d = dSnap.data();
        list.push({
          id: typeof d.id === 'string' ? d.id : dSnap.id,
          action: typeof d.action === 'string' ? d.action : 'action',
          targetId: typeof d.targetId === 'string' ? d.targetId : '',
          detail: typeof d.detail === 'string' ? d.detail : '',
          actorUid: typeof d.actorUid === 'string' ? d.actorUid : '',
          actorName: typeof d.actorName === 'string' ? d.actorName : 'Admin',
          createdAt:
            d.createdAt && typeof d.createdAt.toMillis === 'function'
              ? d.createdAt.toMillis()
              : Date.now(),
        });
      });
      listener(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'moderation_logs');
      } catch {
        // Logged cleanly
      }
    }
  );
}
