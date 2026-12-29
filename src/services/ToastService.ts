import { Store } from '../core/store/Store';
import { createId } from '../core/utils/id';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  body: string;
  tone: ToastTone;
  durationMs: number;
}

const DEFAULT_DURATION_MS = 3600;
const MAX_VISIBLE_TOASTS = 4;

class ToastService {
  private toastStore = new Store<ToastMessage[]>([]);
  readonly toasts$ = this.toastStore.toStream();

  private confirmationStore = new Store('');
  readonly confirmation$ = this.confirmationStore.toStream();
  private confirmationTimer?: ReturnType<typeof setTimeout>;

  // Repeating a confirmation extends its lifetime without re-announcing it
  // or displacing important messages from the bounded notification rail.
  confirm(body: string): void {
    const text = body.trim();
    if (!text) return;
    clearTimeout(this.confirmationTimer);
    this.confirmationStore.set(text);
    this.confirmationTimer = setTimeout(() => this.confirmationStore.set(''), 3000);
  }

  show(body: string, tone: ToastTone = 'info', durationMs = DEFAULT_DURATION_MS): string {
    const trimmedBody = body.trim();
    if (!trimmedBody) return '';
    const toast = {
      id: createId(),
      body: trimmedBody,
      tone,
      durationMs
    };
    this.toastStore.update(toasts => {
      const items = [...toasts, toast];
      const pinned = items.filter(item => item.durationMs === 0);
      return [...pinned, ...items.filter(item => item.durationMs !== 0).slice(pinned.length - MAX_VISIBLE_TOASTS)];
    });
    return toast.id;
  }

  dismiss(id: string): void {
    this.toastStore.update((toasts) => toasts.filter((toast) => toast.id !== id));
  }
}

export const toastService = new ToastService();
