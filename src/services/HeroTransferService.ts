import { Store, batchStoreUpdates } from '../core/store/Store';
import { charactersStore, gameStore, sceneTableStore } from '../stores/gameStores';
import { isHeroTransfer, prepareHero, type HeroAnswer, type HeroOffer, type PreparedHero } from '../domain/rules/heroTransfer';
import type { CharacterService } from './CharacterService';
import type { SceneTableService } from './SceneTableService';
import type { SyncService } from './SyncService';
import type { CreationScope } from './p2p/PlayerHeroCreation';
import type { P2PSessionState } from './P2PSessionService';
import type { Character } from '../domain/rules/types';
import { toastService } from './ToastService';

export interface IncomingHero {
  offer: HeroOffer;
  peer: string;
  hero: PreparedHero;
  expires: number;
}
type Decision = HeroAnswer['decision'];
type Status = Decision | 'sending' | 'ready' | 'unavailable';
interface Pending { offer: HeroOffer; actor: string; expires: number }
const offerLifetime = 30 * 60_000;
const outbox = 'daggerheart:hero-offer:v1';
const scopeMatches = (a: CreationScope, b: CreationScope) =>
  a.roomId === b.roomId && a.gameId === b.gameId && a.participantId === b.participantId;

function emptySeat(id: string) {
  const seat = sceneTableStore.get().participants[id];
  return seat?.role === 'player' && seat.actorIds.length === 0;
}

// A preview is never inserted into the world or its public snapshots.
export class HeroTransferService {
  private readonly queue = new Store<IncomingHero[]>([]);
  private readonly status = new Store<Status>('unavailable');
  readonly queue$ = this.queue.toStream();
  readonly status$ = this.status.toStream();
  private enabled = false;
  private pending?: Pending;
  private lastSent = 0;
  private generation = 0;
  private decisions = new Map<string, Decision>();

  constructor(
    private sync: SyncService,
    private seats: SceneTableService,
    private characters: CharacterService | undefined,
    private session: () => P2PSessionState,
    private scope: () => CreationScope | null,
    private gm: () => string | null,
    private currentPeer: (peer: string) => boolean,
    private publish: () => void
  ) {}

  bind() {
    return this.sync.subscribeHeroTransfers((message, _, context) => {
      const peer = context?.sourcePeerId;
      if (!peer || !context?.verifiedSourcePeerId) return;
      if (message.type === 'heroOffer') {
        if (this.currentPeer(peer)) void this.receive(message, peer);
      } else if (this.session().role === 'player' && peer === this.gm()
          && this.pending?.offer.requestId === message.requestId && scopeMatches(message, this.pending.offer)) {
        if (message.decision === 'pending' || message.decision === 'accepted') {
          // Only the GM snapshot proves assignment. Keep retrying until it arrives.
          this.status.set(message.decision);
        } else this.finish(message.decision);
      }
    });
  }

  reset(forget: boolean) {
    this.generation++;
    if (forget && this.pending) this.finish('unavailable');
    this.pending = undefined;
    this.lastSent = 0;
    this.enabled = false;
    this.decisions.clear();
    this.queue.set([]);
    this.status.set('unavailable');
  }

  offer(hero: PreparedHero) {
    const scope = this.scope();
    if (!this.enabled || !scope || !this.session().connected || this.pending || hero.gameId !== scope.gameId
      || !emptySeat(scope.participantId)) throw Error('Место изменилось. Проверьте подключение и выберите свободное место.');
    const pending: Pending = {
      offer: { ...scope, type: 'heroOffer', requestId: crypto.randomUUID(), file: hero.file },
      actor: hero.character.id, expires: Date.now() + offerLifetime
    };
    // Tab-scoped outbox, independent of the builder draft and the original hero.
    try { sessionStorage.setItem(outbox, JSON.stringify(pending)); }
    catch { throw Error('Не удалось сохранить заявку в этой вкладке. Передайте мастеру файл.'); }
    this.pending = pending;
    this.lastSent = 0;
    this.status.set('sending');
    this.reconcile();
  }

  private finish(status: Status) {
    try { sessionStorage.removeItem(outbox); } catch { /* optional storage */ }
    this.pending = undefined;
    this.status.set(status);
  }

  reconcile(advertised?: boolean) {
    if (advertised !== undefined) this.enabled = advertised;
    const scope = this.scope();
    if (!this.enabled || !scope) {
      if (!this.enabled && this.status.get() !== 'unavailable') this.finish('unavailable');
      return;
    }
    if (this.pending && !scopeMatches(scope, this.pending.offer)) this.finish('ready');
    if (!this.pending) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(outbox) ?? 'null') as Pending | null;
        if (saved && isHeroTransfer(saved.offer) && saved.offer.type === 'heroOffer'
            && scopeMatches(scope, saved.offer) && saved.expires > Date.now()) {
          this.pending = saved;
          this.status.set('sending');
        }
      } catch { /* A new offer can still be selected. */ }
    }
    if (!this.pending) {
      if (this.status.get() === 'unavailable') this.status.set('ready');
      return;
    }
    const { actor, offer, expires } = this.pending;
    if (!emptySeat(scope.participantId)) {
      const seat = sceneTableStore.get().participants[scope.participantId];
      const accepted = seat?.actorIds.includes(actor) && charactersStore.get().entities[actor];
      this.finish(accepted ? 'ready' : 'occupied');
      toastService.show(accepted ? 'Мастер принял героя.' : 'Место уже занято. Локальный герой сохранён.', accepted ? 'success' : 'warning');
      return;
    }
    if (Date.now() > expires) { this.finish('invalid'); return; }
    const target = this.gm();
    if (!target || !this.session().connected || Date.now() - this.lastSent < 10_000) return;
    this.lastSent = Date.now();
    void this.sync.publishHeroTransfer(offer, target).catch(() => { /* recovery polling retries the same ID */ });
  }

  private key(offer: HeroOffer) {
    return JSON.stringify([offer.gameId, offer.roomId, offer.participantId, offer.requestId]);
  }

  private reply(offer: HeroOffer, peer: string, decision: Decision) {
    const { gameId, roomId, participantId, requestId } = offer;
    if (decision !== 'pending') {
      this.decisions.set(this.key(offer), decision);
      if (this.decisions.size > 100) this.decisions.delete(this.decisions.keys().next().value!);
      try { sessionStorage.setItem('daggerheart:hero-decisions:v1', JSON.stringify([...this.decisions])); } catch { /* in-memory receipts remain */ }
    }
    void this.sync.publishHeroTransfer({ type: 'heroAnswer', decision, gameId, roomId, participantId, requestId }, peer)
      .catch(() => { /* answer the next retry */ });
    if (decision === 'accepted' || decision === 'occupied') this.publish();
  }

  private replayed(offer: HeroOffer, peer: string) {
    const queue = this.queue.get();
    const item = queue.find(i => this.key(i.offer) === this.key(offer));
    if (!item) return false;
    if (item.offer.file !== offer.file) return true;
    if (peer !== item.peer) this.queue.set(queue.map(i => i === item ? { ...i, peer } : i));
    this.reply(offer, peer, 'pending');
    return true;
  }

  private async receive(offer: HeroOffer, peer: string) {
    if (offer.gameId !== gameStore.get().id || offer.roomId !== this.session().roomId) return;
    const generation = this.generation;
    const key = this.key(offer);
    if (!this.decisions.size) {
      try { this.decisions = new Map(JSON.parse(sessionStorage.getItem('daggerheart:hero-decisions:v1') ?? '[]')); }
      catch { /* no saved decisions */ }
    }
    // An old preview must not block a fresh offer or become an assignment
    // after the player has timed out and is preparing another hero.
    for (const item of this.queue.get()) {
      if (item.expires <= Date.now()) this.review(item, false);
    }
    const previous = this.decisions.get(key);
    if (previous && previous !== 'accepted') return this.reply(offer, peer, previous);
    // A reconnect may rotate the transport peer. Rebind only an exact replay
    // of the private request, never a new sheet under an open confirmation.
    if (this.replayed(offer, peer)) return;
    let hero: PreparedHero;
    try { hero = await prepareHero(offer.file, offer.gameId); }
    catch {
      if (generation === this.generation) this.reply(offer, peer, 'invalid');
      return;
    }
    if (generation !== this.generation || !this.currentPeer(peer) || offer.gameId !== gameStore.get().id) return;
    const decided = this.decisions.get(key);
    if (decided && decided !== 'accepted') return this.reply(offer, peer, decided);
    if (this.replayed(offer, peer)) return;
    const seat = sceneTableStore.get().participants[offer.participantId];
    if (charactersStore.get().entities[hero.character.id])
      return this.reply(offer, peer, seat?.actorIds.includes(hero.character.id) ? 'accepted' : 'duplicate');
    if (decided === 'accepted') return this.reply(offer, peer, 'invalid');
    if (!emptySeat(offer.participantId)) return this.reply(offer, peer, 'occupied');
    const queue = this.queue.get();
    const existing = queue.find(item => item.peer === peer);
    if (existing && this.key(existing.offer) !== key) return this.reply(offer, peer, 'invalid');
    if (!existing) this.queue.set([...queue, { offer, peer, hero, expires: Date.now() + offerLifetime }]);
    this.reply(offer, peer, 'pending');
  }

  review(item: IncomingHero, approve: boolean, importedCharacter?: Character) {
    if (!this.queue.get().includes(item)) return;
    const { peer, hero, offer } = item;
    let decision: Decision = 'declined';
    if (item.expires <= Date.now()) {
      decision = 'invalid';
      if (approve) toastService.show('Срок заявки истёк. Попросите игрока отправить героя ещё раз.', 'warning');
    } else if (approve) {
      if (offer.roomId !== this.session().roomId || offer.gameId !== gameStore.get().id || !this.currentPeer(peer)) {
        toastService.show('Игрок отключился. Дождитесь повторного подключения.', 'warning');
        return;
      }
      if (!emptySeat(offer.participantId)) decision = 'occupied';
      else if (charactersStore.get().entities[hero.character.id]) decision = 'duplicate';
      else {
        this.importCopy(importedCharacter ? { ...hero, character: importedCharacter } : hero, offer.participantId);
        decision = 'accepted';
      }
    }
    this.queue.set(this.queue.get().filter(row => row !== item));
    this.reply(offer, peer, decision);
    if (decision === 'duplicate' || decision === 'occupied') toastService.show('Герой уже добавлен или место занято. Замены не было.', 'warning');
    return decision;
  }

  importCopy(hero: PreparedHero, seatId?: string) {
    const { character } = hero;
    const service = this.characters;
    if (!service || this.session().role === 'player' || gameStore.get().id !== hero.gameId) throw Error('Откройте исходную игру мастера.');
    if (Object.hasOwn(charactersStore.get().entities, character.id)) throw Error('Этот герой уже есть в игре.');
    if (seatId && !emptySeat(seatId)) throw Error('Место уже занято. Выберите другое.');
    // No await between the final checks and assignment.
    batchStoreUpdates(() => {
      service.createCharacter({ ...character, createdAt: undefined, updatedAt: undefined });
      if (seatId) this.seats.updatePlayerSeat(seatId, { characterId: character.id });
      else this.seats.createPlayerSeat({ name: character.name, characterId: character.id });
    });
    return character.id;
  }
}
