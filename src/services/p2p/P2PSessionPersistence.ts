import { nowIso } from '../../core/utils/date';
import { localAppStorageStore, sessionAppStorageStore } from '../../core/persistence/appBrowserStorage';
import { createShortRoomCode, normalizeSessionRoomId } from '../../domain/p2p/sessionLinks';
import type { P2PInviteDraftState, P2PSessionRole } from '../P2PSessionService';

export interface PersistedP2PSession {
  protocol?: 'roomstep';
  version: 1;
  role: P2PSessionRole;
  roomId: string;
  participantName: string;
  participantId?: string;
  transportPeerId?: string;
  actorIds?: string[];
  connectionMode?: 'p2p' | 'server';
  preloadRoomMedia?: boolean;
  updatedAt: string;
}

export function initialInviteDraftState(): P2PInviteDraftState {
  const persisted = localAppStorageStore.getState().p2p?.inviteDraft;
  const persistedRoomId = persisted?.roomId ? normalizeSessionRoomId(persisted.roomId, '') : '';
  // Never reopen an old server/P2P room or reuse its invitation for a new protocol.
  const roomId = persisted?.protocol === 'roomstep' && /^[A-Z0-9]{6}$/.test(persistedRoomId)
    ? persistedRoomId : createShortRoomCode();
  if (persistedRoomId && roomId !== persistedRoomId) {
    persistInviteDraft({ roomId });
  }
  return {
    roomId,
    inviteUrl: '',
    roomCodeRefreshBlockedUntil: readSessionNumber()
  };
}

export function readActiveSession(): PersistedP2PSession | null {
  const tab = sessionAppStorageStore.getState().p2p?.activeSession;
  const session = tab === undefined ? localAppStorageStore.getState().p2p?.activeSession : tab;
  if (!session || session.version !== 1 || !session.role || !session.roomId) {
    return null;
  }
  return session;
}

export function shouldResumeActiveSession(role: P2PSessionRole): boolean {
  const active = readActiveSession();
  const resumeRoomId = sessionAppStorageStore.getState().p2p?.resumeRoomId;
  return active?.protocol === 'roomstep' && active.role === role && Boolean(resumeRoomId && resumeRoomId === active.roomId);
}

export function forgetActiveSession(): void {
  const active = readActiveSession();
  // A different tab may have saved a newer identity since this tab opened.
  const shared = localAppStorageStore.reload().p2p?.activeSession;
  if (active && shared && workspaceSessionKey(active) === workspaceSessionKey(shared)) {
    localAppStorageStore.update((state) => ({ p2p: { ...state.p2p, activeSession: null } }));
  }
  sessionAppStorageStore.update((state) => ({
    p2p: {
      ...state.p2p,
      activeSession: null,
      // Only explicit disconnect forgets the player intent. Reconnect keeps
      // it, so links in this tab remain scoped while the transport is down.
      workspaceRole: state.p2p?.workspaceRole === 'player' ? undefined : state.p2p?.workspaceRole,
      resumeRoomId: undefined
    }
  }));
}

export function persistActiveSession(input: {
  role: P2PSessionRole;
  roomId: string;
  participantName?: string;
  participantId?: string;
  transportPeerId?: string;
  actorIds?: string[];
  connectionMode?: 'p2p' | 'server';
  preloadRoomMedia?: boolean;
}): void {
  const activeSession: PersistedP2PSession = {
    version: 1,
    protocol: 'roomstep',
    role: input.role,
    roomId: input.roomId,
    participantName: input.participantName?.trim() || (input.role === 'gm' ? 'Мастер' : 'Игрок'),
    ...(input.participantId?.trim() ? { participantId: input.participantId.trim() } : {}),
    ...(input.transportPeerId?.trim() ? { transportPeerId: input.transportPeerId.trim() } : {}),
    ...(input.actorIds ? { actorIds: input.actorIds.filter(Boolean) } : {}),
    ...(input.connectionMode ? { connectionMode: input.connectionMode } : {}),
    ...(input.role === 'gm' && typeof input.preloadRoomMedia === 'boolean' ? { preloadRoomMedia: input.preloadRoomMedia } : {}),
    updatedAt: nowIso()
  };
  localAppStorageStore.reload();
  localAppStorageStore.update((state) => ({ p2p: { ...state.p2p, activeSession } }));
  sessionAppStorageStore.update((state) => ({
    p2p: {
      ...state.p2p,
      activeSession,
      workspaceSessionKey: input.role === 'gm' ? workspaceSessionKey(activeSession) : undefined,
      resumeRoomId: input.roomId
    }
  }));
}

export function persistInviteDraft(draft: Pick<P2PInviteDraftState, 'roomId'>): void {
  localAppStorageStore.update((state) => ({
    p2p: {
      ...state.p2p,
      inviteDraft: {
        protocol: 'roomstep',
        roomId: draft.roomId
      }
    }
  }));
}

export function persistRoomCodeRefreshBlockedUntil(value: number): void {
  sessionAppStorageStore.update((state) => ({
    p2p: {
      ...state.p2p,
      roomCodeRefreshBlockedUntil: value > Date.now() ? value : undefined
    }
  }));
}

function readSessionNumber(): number {
  const value = sessionAppStorageStore.getState().p2p?.roomCodeRefreshBlockedUntil ?? 0;
  return Number.isFinite(value) && value > Date.now() ? value : 0;
}

/** Only the explicit GM choice for this saved session may override a player resume. */
export function readWorkspaceRole(): P2PSessionRole | undefined {
  const intent = sessionAppStorageStore.getState().p2p;
  if (intent?.workspaceRole === 'gm' && intent.workspaceSessionKey !== workspaceSessionKey()) return undefined;
  return intent?.workspaceRole;
}

export function persistWorkspaceRole(role: P2PSessionRole): void {
  sessionAppStorageStore.update((state) => ({ p2p: {
    ...state.p2p,
    activeSession: readActiveSession(),
    workspaceRole: role,
    workspaceSessionKey: role === 'gm' ? workspaceSessionKey() : undefined
  } }));
}

function workspaceSessionKey(session = readActiveSession()): string {
  return JSON.stringify(session ? [session.role, session.roomId, session.participantId, session.transportPeerId, session.updatedAt] : null);
}
