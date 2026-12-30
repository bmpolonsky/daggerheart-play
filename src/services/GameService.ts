import { normalizeContentAccess, contentAccessForGame } from '../domain/content/access';
import { clamp, toSafeInteger } from '../core/utils/clamp';
import { nowIso } from '../core/utils/date';
import { createGameHandout } from '../domain/rules/factories';
import type { GameHandout, GameState, SpotlightSide } from '../domain/rules/types';
import { DEFAULT_MAX_FEAR } from '../domain/rules/constants';
import { batchStoreUpdates } from '../core/store/Store';
import type { FeedService } from './FeedService';
import { normalizeHandoutFeed } from '../domain/rules/handouts';
import { feedStore, gameStore } from '../stores/gameStores';

export class GameService {
  readonly game$ = gameStore.toStream();

  updateGame(patch: Partial<Pick<GameState, 'name' | 'gmName' | 'sessionTitle' | 'sceneTitle' | 'safetyNotes' | 'tableNotes'>>): void {
    gameStore.update((state) => ({ ...state, ...patch, updatedAt: nowIso() }));
  }

  addHandout(input?: Partial<GameHandout>): GameHandout {
    const handout = createGameHandout(input);
    gameStore.update((state) => ({
      ...state,
      handouts: [...(state.handouts ?? []), handout],
      updatedAt: nowIso()
    }));
    return handout;
  }

  updateHandout(id: string, patch: Partial<Pick<GameHandout, 'title' | 'body' | 'imageUrl' | 'visibleToPlayers'>>): void {
    batchStoreUpdates(() => {
      if (patch.visibleToPlayers !== undefined) this.freezeLegacyHandoutAccess();
      if (patch.visibleToPlayers === false) {
        feedStore.update(feed => feed.map(entry => entry.type === 'handout' && entry.handout.id === id
          ? { ...entry, sharedSnapshot: false }
          : entry));
      }
      gameStore.update((state) => ({
        ...state,
        handouts: (state.handouts ?? []).map((handout) => (
          handout.id === id ? { ...handout, ...patch, updatedAt: nowIso() } : handout
        )),
        presentedHandoutId: patch.visibleToPlayers === false && state.presentedHandoutId === id ? null : state.presentedHandoutId,
        updatedAt: nowIso()
      }));
    });
  }

  removeHandout(id: string): void {
    this.freezeLegacyHandoutAccess();
    gameStore.update((state) => ({
      ...state,
      handouts: (state.handouts ?? []).filter((handout) => handout.id !== id),
      presentedHandoutId: state.presentedHandoutId === id ? null : state.presentedHandoutId,
      updatedAt: nowIso()
    }));
  }

  shareHandout(id: string, feedService: Pick<FeedService, 'addHandout'>): boolean {
    const handout = gameStore.get().handouts.find((item) => item.id === id);
    if (!handout) return false;
    batchStoreUpdates(() => {
      this.freezeLegacyHandoutAccess();
      gameStore.update((state) => ({
        ...state,
        presentedHandoutId: null,
        handouts: (state.handouts ?? []).map((item) => (
          item.id === id ? { ...item, visibleToPlayers: true, updatedAt: nowIso() } : item
        )),
        updatedAt: nowIso()
      }));
      const { id: handoutId, title, body, imageUrl } = handout;
      feedService.addHandout('Мастер', { id: handoutId, title, body, imageUrl }, { title: 'Раздатка', sharedSnapshot: true });
    });
    return true;
  }

  private freezeLegacyHandoutAccess(): void {
    const feed = feedStore.get();
    if (feed.some(entry => entry.type === 'handout' && entry.sharedSnapshot === undefined)) {
      feedStore.set(normalizeHandoutFeed(feed, gameStore.get().handouts));
    }
  }

  updateSettings(patch: Partial<Pick<GameState, 'autoApplyRollConsequences' | 'showLegacyActionTokens' | 'showCoins' | 'includeVoidContent' | 'contentAccess'>>): void {
    gameStore.update((state) => {
      const contentAccess = patch.contentAccess !== undefined
        ? normalizeContentAccess(patch.contentAccess)
        : patch.includeVoidContent !== undefined ? normalizeContentAccess(patch.includeVoidContent) : contentAccessForGame(state);
      return { ...state, ...patch, contentAccess, includeVoidContent: contentAccess === 'all', updatedAt: nowIso() };
    });
  }

  setFear(value: number): void {
    gameStore.update((state) => ({
      ...state,
      fear: clamp(toSafeInteger(value, 0), 0, Math.min(state.maxFear, DEFAULT_MAX_FEAR)),
      updatedAt: nowIso()
    }));
  }

  gainFear(amount = 1): void {
    gameStore.update((state) => ({
      ...state,
      fear: clamp(state.fear + Math.max(0, toSafeInteger(amount, 0)), 0, Math.min(state.maxFear, DEFAULT_MAX_FEAR)),
      updatedAt: nowIso()
    }));
  }

  spendFear(amount = 1): boolean {
    const safeAmount = Math.max(0, toSafeInteger(amount, 0));
    const state = gameStore.get();
    if (state.fear < safeAmount) {
      return false;
    }
    gameStore.update((current) => ({
      ...current,
      fear: clamp(current.fear - safeAmount, 0, current.maxFear),
      updatedAt: nowIso()
    }));
    return true;
  }

  setMaxFear(maxFear: number): void {
    const safeMax = clamp(toSafeInteger(maxFear, DEFAULT_MAX_FEAR), 0, DEFAULT_MAX_FEAR);
    gameStore.update((state) => ({
      ...state,
      maxFear: safeMax,
      fear: clamp(state.fear, 0, safeMax),
      updatedAt: nowIso()
    }));
  }

  setStartingFearForPlayerCount(playerCount: number): void {
    this.setFear(clamp(toSafeInteger(playerCount, 0), 0, DEFAULT_MAX_FEAR));
  }

  setSpotlight(spotlight: SpotlightSide): void {
    gameStore.update((state) => ({ ...state, spotlight, updatedAt: nowIso() }));
  }

  passSpotlight(): void {
    gameStore.update((state) => ({
      ...state,
      spotlight: state.spotlight === 'players' ? 'gm' : 'players',
      updatedAt: nowIso()
    }));
  }

  setActionTokensPerScene(value: number): void {
    gameStore.update((state) => ({
      ...state,
      actionTokensPerScene: clamp(toSafeInteger(value, 3), 0, 12),
      updatedAt: nowIso()
    }));
  }

  startScene(sceneTitle?: string): void {
    gameStore.update((state) => ({
      ...state,
      sceneTitle: sceneTitle ?? state.sceneTitle,
      spotlight: 'players',
      updatedAt: nowIso()
    }));
  }
}
