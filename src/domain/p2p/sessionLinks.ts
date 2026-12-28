import { sessionAppStorageStore } from '../../core/persistence/appBrowserStorage';
import type { P2PNetworkSettings } from './networkSettings';
import type { SessionConnectionMode } from './serverSession';

export interface PlayerInviteUrlInput {
  origin: string;
  basePath?: string;
  roomId: string;
  networkSettings?: P2PNetworkSettings;
  connectionMode?: SessionConnectionMode;
}

export interface PlayerSessionParams {
  roomId: string;
  connectionMode?: SessionConnectionMode;
}

export function parseShortRoomCode(value: string): string | null {
  const code = value.trim();
  return /^[a-zA-Z0-9]{6}$/.test(code) ? code.toUpperCase() : null;
}

export function createShortRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => (value % 36).toString(36)).join('').toUpperCase();
}

export function createFallbackRoomId(): string {
  return `daggerheart-${Date.now().toString(36)}`;
}

export function normalizeSessionRoomId(roomId: string, fallback = createFallbackRoomId()): string {
  return (roomId.trim() || fallback).toUpperCase();
}

export function buildHeroPreparationUrl(input: Pick<PlayerInviteUrlInput, 'origin' | 'basePath'>): string {
  const link = new URL(baseRootPath(input.basePath), input.origin);
  link.hash = '/local-player';
  return link.toString();
}

export function buildPlayerInviteUrl(input: PlayerInviteUrlInput): string {
  const roomId = buildPlayerInviteRoomCode(input.roomId, input.networkSettings);
  const invite = new URL(baseRootPath(input.basePath), input.origin);
  invite.hash = `/join/${encodeURIComponent(roomId)}`;
  return invite.toString();
}

export function buildPlayerInviteRoomCode(roomId: string, networkSettings?: P2PNetworkSettings): string {
  void networkSettings;
  return normalizeLogicalRoomId(roomId);
}

export function rebasePlayerInviteRoomCode(roomId: string, networkSettings: P2PNetworkSettings): string {
  return buildPlayerInviteRoomCode(normalizeLogicalRoomId(roomId), networkSettings);
}

export function parsePlayerSessionLocation(pathname: string, basePath = '', hash = ''): PlayerSessionParams | null {
  const normalized = sessionRoutePath(pathname, basePath, hash);
  const match = normalized.match(/^\/join\/([^/]+)$/);
  return match?.[1] ? parsePlayerInviteRoomCode(decodeURIComponent(match[1])) : null;
}

export function parsePlayerInviteRoomCode(value: string): PlayerSessionParams | null {
  const roomId = normalizeLogicalRoomId(value, '');
  if (!roomId) return null;
  return { roomId };
}

export function inferBasePathFromWorkspacePath(pathname: string): string {
  return pathname.replace(/\/(?:game|join)(?:\/[^/]+)?\/?$/, '').replace(/\/$/, '');
}

export function readStoredPlayerSeatId(roomId: string): string | null {
  if (!roomId) return null;
  return sessionAppStorageStore.getState().p2p?.seats?.[roomId] ?? null;
}

export function writeStoredPlayerSeatId(roomId: string, seatId: string): void {
  if (!roomId || !seatId) return;
  sessionAppStorageStore.update((state) => ({
    p2p: {
      ...state.p2p,
      seats: {
        ...state.p2p?.seats,
        [roomId]: seatId
      }
    }
  }));
}

function baseRootPath(basePath = ''): string {
  const normalized = basePath.replace(/\/+$/, '');
  return normalized ? `${normalized}/` : '/';
}

function stripBasePath(pathname: string, basePath = ''): string {
  const normalizedBase = basePath.replace(/\/+$/, '');
  if (!normalizedBase || !pathname.startsWith(normalizedBase)) return pathname;
  const stripped = pathname.slice(normalizedBase.length);
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

function sessionRoutePath(pathname: string, basePath: string, hash: string): string {
  const hashPath = hash.replace(/^#/, '');
  if (hashPath.startsWith('/')) return hashPath.replace(/\/+$/, '') || '/';
  return stripBasePath(pathname, basePath).replace(/\/+$/, '') || '/';
}

export function normalizeLogicalRoomId(roomId: string, fallback = createFallbackRoomId()): string {
  return normalizeSessionRoomId(roomId, fallback);
}
