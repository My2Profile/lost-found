import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
  /** Page a "View" button opens. */
  link?: string;
}

const SHOW_MS = 6_000;
/** A message with a link stays long enough to be clicked. */
const SHOW_LINK_MS = 12_000;

/** Short messages at the bottom of the screen (instead of alert()). Rendered by ToastHost. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 0;
  private readonly list = signal<Toast[]>([]);
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private countdownId: number | null = null;

  readonly toasts = this.list.asReadonly();

  info(text: string, link?: string): void {
    this.dismissAfter(this.add(text, 'info', link), link ? SHOW_LINK_MS : SHOW_MS);
  }

  error(text: string): void {
    this.dismissAfter(this.add(text, 'error'));
  }

  /** Stays until the wait is over, counting down. */
  countdown(seconds: number, text: (left: number) => string): void {
    if (this.countdownId !== null) this.dismiss(this.countdownId);
    const until = Date.now() + seconds * 1000;
    const id = this.add(text(seconds), 'error');
    this.countdownId = id;
    this.countdownTimer = setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) return this.dismiss(id);
      this.list.update((all) => all.map((t) => (t.id === id ? { ...t, text: text(left) } : t)));
    }, 1000);
  }

  dismiss(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    if (id === this.countdownId) {
      if (this.countdownTimer) clearInterval(this.countdownTimer);
      this.countdownTimer = null;
      this.countdownId = null;
    }
    this.list.update((all) => all.filter((t) => t.id !== id));
  }

  private add(text: string, tone: Toast['tone'], link?: string): number {
    const id = ++this.nextId;
    this.list.update((all) => [...all, { id, text, tone, link }]);
    return id;
  }

  private dismissAfter(id: number, ms = SHOW_MS): void {
    this.timers.set(
      id,
      setTimeout(() => this.dismiss(id), ms),
    );
  }
}
