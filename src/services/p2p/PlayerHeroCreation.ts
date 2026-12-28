import { Store } from '../../core/store/Store';
import { createId } from '../../core/utils/id';
import { nowIso } from '../../core/utils/date';
import type { Character } from '../../domain/rules/types';
import type { TableParticipant } from '../../domain/tabletop/types';
import { isPlayerCharacterCreateMessage, type PlayerCharacterCreateMessage } from '../SyncService';
import { wizardDraftKey } from '../WizardDraft';

export interface CreationScope {
  roomId: string;
  gameId: string;
  participantId: string;
}

export function creationDraftKey({ roomId, gameId, participantId }: CreationScope) {
  return wizardDraftKey(gameId, { role: 'player', id: participantId }) + ':' + roomId;
}

// The canonical sheet ID acts as a receipt, including after either browser reloads.
// Never use a player-supplied draft.id or accept a match on the hero's name.
export function createdHeroId(requestId: string) {
  return /^first-hero_[a-z0-9]{1,16}_[a-z0-9]{1,12}$/.test(requestId) ? 'pc_' + requestId : undefined;
}

interface PendingCreation {
  message: PlayerCharacterCreateMessage;
  form: string;
  paused: boolean;
}

interface CreationStatus {
  key: string;
  requestId: string;
  paused: boolean;
}

function readPending(key: string, scope: CreationScope): PendingCreation | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const value = JSON.parse(raw);
  const message = value?.message;
  if (!isPlayerCharacterCreateMessage(message) || !createdHeroId(message.requestId)
    || message.gameId !== scope.gameId || message.roomId !== scope.roomId || message.participantId !== scope.participantId
    || typeof value.form !== 'string' || typeof value.paused !== 'boolean') throw Error('Invalid pending creation');
  return value;
}

export class PlayerHeroCreation {
  private status = new Store<CreationStatus | null>(null);
  readonly status$ = this.status.toStream();
  private lastAttempt?: { id: string; at: number };

  detach() {
    this.status.set(null);
    this.lastAttempt = undefined;
  }

  enqueue(scope: CreationScope, form: string, draft: Partial<Character>, participantName?: string) {
    const key = creationDraftKey(scope);
    const pending: PendingCreation = {
      form, paused: false,
      message: {
        ...scope, type: 'playerCharacterCreate', requestId: createId('first-hero'),
        participantName, draft, createdAt: nowIso()
      }
    };
    // Quota, private browsing, or another tab changing this form must block the send.
    try {
      if (!form || localStorage.getItem(key) !== form || localStorage.getItem(key + ':pending')) return false;
      localStorage.setItem(key + ':pending', JSON.stringify(pending));
      return true;
    } catch { return false; }
  }

  // Only an explicit user decision can retire an unconfirmed request. Keep the form.
  stopRetrying(status: CreationStatus) {
    try {
      const key = status.key + ':pending';
      if (JSON.parse(localStorage.getItem(key) ?? 'null')?.message?.requestId !== status.requestId) return false;
      localStorage.removeItem(key);
      this.detach();
      return true;
    } catch { return false; }
  }

  reconcile(scope: CreationScope, seat: TableParticipant | undefined, entities: Record<string, Character>,
    authoritative: boolean, canSend: boolean): PlayerCharacterCreateMessage | null {
    const key = creationDraftKey(scope);
    const outbox = key + ':pending';
    const pending = readPending(outbox, scope);
    if (!pending) {
      if (this.status.get()) this.detach();
      return null;
    }
    const { message, form } = pending;
    const id = createdHeroId(message.requestId)!;
    const current = localStorage.getItem(key);
    if (authoritative && seat?.role === 'player' && seat.actorIds.includes(id) && entities[id]?.id === id) {
      if (current === form) localStorage.removeItem(key);
      if (readPending(outbox, scope)?.message.requestId === message.requestId) localStorage.removeItem(outbox);
      this.detach();
      return null;
    }
    if (!pending.paused && (seat?.role !== 'player' || seat.actorIds.some(actor => actor !== id) || current !== form)) {
      pending.paused = true;
      localStorage.setItem(outbox, JSON.stringify(pending));
    }
    const previous = this.status.get();
    if (previous?.requestId !== message.requestId || previous.paused !== pending.paused)
      this.status.set({ key, requestId: message.requestId, paused: pending.paused });
    if (!canSend || pending.paused || seat?.actorIds.length) return null;
    const at = Date.now();
    if (this.lastAttempt?.id === message.requestId && at - this.lastAttempt.at < 10000) return null;
    this.lastAttempt = { id: message.requestId, at };
    return message;
  }
}
