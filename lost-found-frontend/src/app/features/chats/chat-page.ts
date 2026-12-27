import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService, initialsOf } from '../../core/auth/auth.service';
import { AlertsStore } from '../../core/state/alerts.store';
import { ChatStore } from '../../core/state/chat.store';
import { ItemsStore } from '../../core/state/items.store';
import { ConfirmService } from '../../core/ui/confirm.service';
import { ToastService } from '../../core/ui/toast.service';
import { chatClosedReason } from '../../core/util/chat-closed';
import { Avatar } from '../../shared/ui/avatar';
import { ChatThread } from '../../shared/ui/chat-thread';

/** One conversation (M4). On desktop it's centered in the main column. */
@Component({
  selector: 'app-chat-page',
  imports: [RouterLink, Avatar, ChatThread],
  template: `
    @if (thread(); as thread) {
      <header class="head">
        <a class="back" routerLink="/chats" aria-label="Back to chats">←</a>
        <app-avatar [initials]="other()?.initials ?? '?'" tone="amber" [size]="32" />
        <div class="who">
          <p class="name">{{ other()?.name ?? 'Someone' }}</p>
          @if (deleted()) {
            <span class="about">Deleted post</span>
          } @else {
            <a class="about" [routerLink]="['/item', thread.itemNo]">
              {{ item()?.title ?? 'Item' }} · Nº {{ thread.itemNo || '…' }}
            </a>
          }
        </div>
        <button
          type="button"
          class="delete"
          [disabled]="deleting()"
          (click)="deleteChat(thread.id)"
        >
          Delete chat
        </button>
      </header>

      @if (me(); as me) {
        <app-chat-thread
          class="thread"
          [messages]="thread.messages"
          [meId]="me.id"
          [canWrite]="item()?.status === 'open' && !closedReason()"
          [closedText]="closedReason()"
          [placeholder]="'Write to ' + (other()?.name ?? 'them') + '…'"
          emptyText="Say hi, and describe something only the owner would know."
          [actionLabel]="canMarkReturned() ? 'Mark as returned' : null"
          [hasOlder]="!!thread.olderCursor"
          [loadingOlder]="!!thread.loadingOlder"
          (send)="chat.send(thread.id, $event)"
          (loadOlder)="chat.loadOlder(thread.id)"
          (retry)="chat.retry(thread.id, $event)"
          (action)="markReturned()"
        />
      }
    } @else if (!chat.loaded()) {
      <p class="missing" aria-busy="true">Loading chat…</p>
    } @else {
      <p class="missing">This chat doesn't exist. <a routerLink="/chats">All chats</a></p>
    }
  `,
  styleUrl: './chat-page.scss',
})
export class ChatPage {
  protected readonly chat = inject(ChatStore);
  private readonly itemsStore = inject(ItemsStore);
  private readonly alerts = inject(AlertsStore);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmService);

  /** Route param :id */
  readonly id = input.required<string>();

  protected readonly me = this.auth.currentUser;
  protected readonly thread = computed(() => this.chat.byId(this.id()));
  protected readonly item = computed(() => {
    const thread = this.thread();
    return thread ? this.itemsStore.byNo(thread.itemNo) : undefined;
  });
  protected readonly deleted = computed(() => {
    const itemId = this.thread()?.itemId;
    return !!itemId && this.itemsStore.isGone(itemId);
  });
  protected readonly closedReason = computed(() =>
    chatClosedReason(this.item(), this.deleted(), this.thread()?.closed),
  );
  protected readonly other = computed(() => {
    const thread = this.thread();
    return thread ? { name: thread.otherName, initials: initialsOf(thread.otherName) } : undefined;
  });
  protected readonly canMarkReturned = computed(
    () => this.item()?.status === 'open' && this.item()?.finderId === this.me()?.id,
  );

  constructor() {
    // Load history and go live while this page is open.
    effect((onCleanup) => {
      const id = this.id();
      untracked(() => this.chat.open(id));
      onCleanup(() => this.chat.close(id));
    });

    // The listing gives the title and whether it's still open (can write). Watch only the
    // number: reloading the listing makes a new thread object, which would reload it forever.
    const itemNo = computed(() => this.thread()?.itemNo);
    effect(() => {
      const no = itemNo();
      if (no) untracked(() => void this.itemsStore.reload(no).catch(() => undefined));
    });

    // Keep the thread marked read while it's open, even as new messages arrive.
    effect(() => {
      const thread = this.thread();
      if (thread) untracked(() => this.chat.markRead(thread.id));
    });

    effect(() => {
      const link = `/chats/${this.id()}`;
      untracked(() =>
        this.alerts
          .notifications()
          .filter((n) => !n.read && n.link === link)
          .forEach((n) => this.alerts.markRead(n)),
      );
    });
  }

  protected async markReturned(): Promise<void> {
    const item = this.item();
    if (!item) return;
    const ok = await this.confirmDialog.ask({
      title: 'Mark as returned?',
      body: `“${item.title}” will be closed.`,
      confirmLabel: 'Mark returned',
    });
    if (!ok) return;
    try {
      await this.itemsStore.markReturned(item.no);
    } catch (error) {
      this.toasts.error(error instanceof Error ? error.message : 'Could not mark it as returned.');
    }
  }

  protected readonly deleting = signal(false);

  protected async deleteChat(id: string): Promise<void> {
    const ok = await this.confirmDialog.ask({
      title: 'Delete this chat?',
      body: 'It disappears from your list. The other person will still see it.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    this.deleting.set(true);
    try {
      await this.chat.remove(id);
      await this.router.navigate(['/chats']);
    } catch {
      this.toasts.error('Could not delete the chat. Please try again.');
    } finally {
      this.deleting.set(false);
    }
  }
}
