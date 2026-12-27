import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { ConfirmService } from '../../core/ui/confirm.service';
import { ToastService } from '../../core/ui/toast.service';

/** App-wide toasts and the confirm dialog; placed once, in the root component. */
@Component({
  selector: 'app-overlays',
  template: `
    <div class="toasts" role="status" aria-live="polite">
      @for (toast of toasts.toasts(); track toast.id) {
        <div class="toast" [class.error]="toast.tone === 'error'">
          <span>{{ toast.text }}</span>
          @if (toast.link; as link) {
            <button type="button" class="view" (click)="open(toast.id, link)">View</button>
          }
          <button type="button" aria-label="Dismiss" (click)="toasts.dismiss(toast.id)">×</button>
        </div>
      }
    </div>

    @if (confirm.request(); as request) {
      <div class="backdrop" (click)="confirm.answer(false)" aria-hidden="true"></div>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{{ request.title }}</h2>
        <p>{{ request.body }}</p>
        <div class="actions">
          <button #cancel type="button" class="btn btn--secondary" (click)="confirm.answer(false)">
            Cancel
          </button>
          <button type="button" class="btn btn--primary" (click)="confirm.answer(true)">
            {{ request.confirmLabel }}
          </button>
        </div>
      </div>
    }
  `,
  styleUrl: './overlays.scss',
  host: { '(document:keydown.escape)': 'confirm.answer(false)' },
})
export class Overlays {
  protected readonly toasts = inject(ToastService);
  protected readonly confirm = inject(ConfirmService);
  private readonly cancel = viewChild<ElementRef<HTMLButtonElement>>('cancel');
  private readonly router = inject(Router);

  constructor() {
    // The safe answer gets the focus.
    effect(() => this.cancel()?.nativeElement.focus());
  }

  protected open(id: number, link: string): void {
    this.toasts.dismiss(id);
    void this.router.navigateByUrl(link);
  }
}
