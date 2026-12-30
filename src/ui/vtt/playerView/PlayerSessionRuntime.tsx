/** @jsxImportSource preact */
import { useEffect, useRef } from 'preact/hooks';
import { useStream } from '../../../core/hooks/useStream';
import type { PlayerViewCharacterSummary } from '../../../domain/tabletop/playerView';
import { p2pSessionService } from '../../../services/serviceRegistry';
import { shouldResumeActiveSession } from '../../../services/p2p/P2PSessionPersistence';
import type { TableViewRole } from './types';

interface PlayerSessionRuntimeProps {
  displayedCharacter: PlayerViewCharacterSummary | null;
  gameGmName: string;
  playerCharacterId: string | null;
  role: TableViewRole;
  selectedPlayerName?: string;
  selectedPlayerSeatId: string | null;
  sessionRoomId?: string;
}

export function PlayerSessionRuntime({
  displayedCharacter,
  gameGmName,
  playerCharacterId,
  role,
  selectedPlayerName,
  selectedPlayerSeatId,
  sessionRoomId
}: PlayerSessionRuntimeProps) {
  const p2pSession = useStream(p2pSessionService.session$);
  const autoP2PRestoreKey = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    if (role === 'gm') {
      const key = `gm:restore:${gameGmName}`;
      if (autoP2PRestoreKey.current === key || !shouldResumeActiveSession('gm')) return;
      autoP2PRestoreKey.current = key;
      void p2pSessionService.restoreActiveSession('gm', gameGmName).catch(() => undefined);
      return;
    }

    if (!sessionRoomId) {
      const key = `player:restore:${selectedPlayerName ?? 'anonymous'}`;
      if (autoP2PRestoreKey.current === key) return;
      autoP2PRestoreKey.current = key;
      void p2pSessionService.restoreActiveSession('player', selectedPlayerName).catch(() => undefined);
      return;
    }
    const session = p2pSessionService.session$.get();
    if (session.connected && session.role === 'player' && session.roomId === sessionRoomId) {
      return;
    }
    const key = `player:room:${sessionRoomId}`;
    if (autoP2PRestoreKey.current === key) return;
    autoP2PRestoreKey.current = key;
    void p2pSessionService.startPlayerRoom({
      roomId: sessionRoomId,
      participantId: selectedPlayerSeatId ?? undefined,
      actorIds: playerCharacterId ? [playerCharacterId] : [],
      participantName: selectedPlayerName
    }).catch(() => undefined);
  }, [gameGmName, p2pSession.connected, p2pSession.role, p2pSession.status, playerCharacterId, role, selectedPlayerName, selectedPlayerSeatId, sessionRoomId]);

  useEffect(() => {
    if (role !== 'player' || !sessionRoomId) return;
    const retryOnNetworkChange = () => {
      const session = p2pSessionService.session$.get();
      if (session.role === 'player' && session.roomId === sessionRoomId && !session.connected && session.status === 'error') {
        void p2pSessionService.retryPlayerRoom(sessionRoomId).catch(() => undefined);
      }
    };
    // Android may change Wi-Fi to cellular while remaining navigator.onLine.
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    window.addEventListener('online', retryOnNetworkChange);
    connection?.addEventListener('change', retryOnNetworkChange);
    return () => {
      window.removeEventListener('online', retryOnNetworkChange);
      connection?.removeEventListener('change', retryOnNetworkChange);
    };
  }, [role, sessionRoomId]);

  useEffect(() => {
    if (role !== 'player') {
      return;
    }
    p2pSessionService.setPlayerActorContext({
      participantId: selectedPlayerSeatId,
      actorId: displayedCharacter?.id,
      // Audit history must name the person/seat that made the change, not the
      // fictional character. Rolls and presence still carry actorName separately.
      actorName: selectedPlayerName
    });
  }, [displayedCharacter?.id, role, selectedPlayerName, selectedPlayerSeatId]);

  const canPublishPresence = p2pSession.connected && p2pSession.status === 'connected';
  useEffect(() => {
    if (role !== 'player' || !canPublishPresence || !selectedPlayerSeatId) {
      return;
    }
    const publish = () => {
      void p2pSessionService.publishPresence({
        requesterId: selectedPlayerSeatId,
        actorId: displayedCharacter?.id ?? '',
        actorName: displayedCharacter?.name ?? '',
        playerName: selectedPlayerName ?? '',
        connected: true,
      });
    };
    publish();
    // Retry this small seat claim periodically in a Roomstep session as well,
    // so a missed first claim or a GM reload doesn't leave a device unnamed.
    const intervalId = window.setInterval(publish, p2pSession.transportMode === 'p2p' ? 3000 : 15000);
    return () => window.clearInterval(intervalId);
  }, [displayedCharacter?.id, displayedCharacter?.name, canPublishPresence, p2pSession.peerId, p2pSession.transportMode, role, selectedPlayerName, selectedPlayerSeatId]);

  return null;
}
