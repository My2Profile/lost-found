import {
  Component,
  ElementRef,
  afterRenderEffect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatMessage } from '../../core/models/models';

function keyOf(message: ChatMessage | undefined): string | undefined {
  return message?.id ?? message?.clientId;
}

/**
 * Message list + composer. Used in the desktop detail panel (D2) and the
 * mobile chat screen (M4). It doesn't know about stores: messages come in,
 * `send` / `action` events go out. The parent decides what they do.
 */
@Component({
  selector: 'app-chat-thread',
  imports: [FormsModule],
  template: `
    <div class="messages" #scroller>
      @if (hasOlder()) {
        <button type="button" class="older" [disabled]="loadingOlder()" (click)="requestOlder()">
          {{ loadingOlder() ? 'Loading…' : 'Load earlier messages' }}
        </button>
      }
      @for (message of messages(); track message.id ?? message.clientId ?? $index) {
        @if (message.system) {
          <p class="system">{{ message.text }}</p>
        } @else {
          <p
            class="bubble"
            [class.own]="message.from === meId()"
            [class.pending]="message.pending"
            [class.failed]="message.failed"
          >
            {{ message.text }}
            @if (message.failed) {
              <span class="note">
                Not sent. Check your connection.
                @if (canWrite() && message.clientId) {
                  <button type="button" class="retry" (click)="retry.emit(message.clientId)">
                    Try again
                  </button>
                }
              </span>
            }
          </p>
        }
      } @empty {
        <p class="empty">{{ emptyText() }}</p>
      }
    </div>

    @if (canWrite()) {
      <form class="composer" (ngSubmit)="submit()">
        <label class="visually-hidden" for="chat-input">Message</label>
        <input
          id="chat-input"
          class="input"
          name="text"
          autocomplete="off"
          maxlength="4000"
          [placeholder]="placeholder()"
          [(ngModel)]="draft"
        />
        <div class="actions">
          <button class="btn btn--primary send" type="submit" [disabled]="!draft().trim()">
            <span class="send-label">Send</span><span class="send-icon" aria-hidden="true">↑</span>
          </button>
          @if (actionLabel(); as label) {
            <button class="btn btn--secondary action" type="button" (click)="action.emit()">
              {{ label }}
            </button>
          }
        </div>
      </form>
    } @else if (closedText(); as closed) {
      <p class="closed">{{ closed }}</p>
    } @else if (actionLabel(); as label) {
      <div class="actions actions--only">
        <button class="btn btn--secondary action" type="button" (click)="action.emit()">
          {{ label }}
        </button>
      </div>
    }
  `,
  styleUrl: './chat-thread.scss',
})
export class ChatThread {
  readonly messages = input.required<ChatMessage[]>();
  readonly meId = input.required<string>();
  readonly placeholder = input('Write a message…');
  readonly emptyText = input('No messages yet.');
  readonly canWrite = input(true);
  /** Shown instead of the composer when writing is not possible, e.g. the item was returned. */
  readonly closedText = input<string | null>(null);
  /** Optional second button next to Send, e.g. "Mark as returned" for the finder. */
  readonly actionLabel = input<string | null>(null);
  /** There are messages before the first one shown. */
  readonly hasOlder = input(false);
  readonly loadingOlder = input(false);
  readonly send = output<string>();
  readonly loadOlder = output<void>();
  /** clientId of a failed message. */
  readonly retry = output<string>();
  readonly action = output<void>();

  protected readonly draft = signal('');
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  /** Set while earlier messages are on their way, to keep the reading position. */
  private restore: { first: string | undefined; fromBottom: number } | null = null;

  constructor() {
    // Runs after Angular updated the DOM: keep the newest message in view.
    afterRenderEffect(() => {
      const first = keyOf(this.messages()[0]);
      const el = this.scroller().nativeElement;
      if (this.restore && first !== this.restore.first) {
        el.scrollTop = el.scrollHeight - this.restore.fromBottom;
        this.restore = null;
      } else {
        el.scrollTop = el.scrollHeight;
      }
    });
  }

  protected requestOlder(): void {
    const el = this.scroller().nativeElement;
    this.restore = { first: keyOf(this.messages()[0]), fromBottom: el.scrollHeight - el.scrollTop };
    this.loadOlder.emit();
  }

  protected submit(): void {
    const text = this.draft().trim();
    if (!text) return;
    this.send.emit(text);
    this.draft.set('');
  }
}
