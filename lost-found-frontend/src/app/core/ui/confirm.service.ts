import { Injectable, signal } from '@angular/core';

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
}

/** A yes/no dialog with our own buttons. Rendered by ConfirmHost. */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly current = signal<ConfirmRequest | null>(null);
  private resolve: ((ok: boolean) => void) | null = null;

  readonly request = this.current.asReadonly();

  ask(request: ConfirmRequest): Promise<boolean> {
    this.answer(false);
    this.current.set(request);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  answer(ok: boolean): void {
    this.current.set(null);
    this.resolve?.(ok);
    this.resolve = null;
  }
}
