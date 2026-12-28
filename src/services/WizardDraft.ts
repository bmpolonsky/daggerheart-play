import type { CharacterChangeActor } from '../domain/rules/types';

export function wizardDraftKey(game: string, actor: Pick<CharacterChangeActor, 'role' | 'id'>, hero?: string) {
  return 'dh:wizard:1:' + JSON.stringify([game, actor.role, actor.id, hero ?? null]);
}

export function localLevelDraftKey(hero: string) {
  return wizardDraftKey('local-player', { role: 'player', id: 'local-player' }, hero);
}

// Store only form inputs. Readiness, derived stats, content and permissions
// are always computed again from the live game, even after restoring a draft.
export class WizardDraft<T> {
  readonly initial: T;
  readonly restored: boolean;
  private previous: string | null = null;
  readonly empty: string;

  constructor(private key: string, defaults: T, accepts: (value: unknown) => value is T) {
    this.empty = JSON.stringify(defaults);
    this.initial = defaults;
    this.restored = false;
    try {
      this.previous = localStorage.getItem(key);
      if (!this.previous) return;
      const value: unknown = JSON.parse(this.previous);
      if (accepts(value)) {
        this.initial = value;
        this.restored = true;
      }
    } catch {
      // Private browsing or an interrupted write must not block creation.
    }
  }

  save(json: string): boolean {
    const next = json === this.empty ? null : json;
    if (next === this.previous) return true;
    try {
      // A stale tab must not replace a more recent draft or revive a submitted one.
      if (localStorage.getItem(this.key) !== this.previous) return false;
      if (next === null) localStorage.removeItem(this.key);
      else localStorage.setItem(this.key, next);
      this.previous = next;
      return true;
    } catch {
      return false;
    }
  }

  clear() { return this.save(this.empty); }
}

export function matchesShape(value: unknown, defaults: object): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(defaults).every(([k, v]) => {
    const current = (value as Record<string, unknown>)[k];
    return v === null ? current === null : Array.isArray(v) ? Array.isArray(current)
      : typeof v === 'object' ? !!current && typeof current === 'object' && !Array.isArray(current)
        : typeof current === typeof v;
  });
}
export function stringList(value: unknown[]) { return value.every(entry => typeof entry === 'string'); }
