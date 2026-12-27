import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { DbStore } from '../../core/data/db.store';
import { BrowserNotifications } from '../../core/notifications/browser-notifications';
import { Item } from '../../core/models/models';
import { ChatStore } from '../../core/state/chat.store';
import { ItemsStore, MyPostsFilter } from '../../core/state/items.store';
import { AlertsStore } from '../../core/state/alerts.store';
import { ConfirmService } from '../../core/ui/confirm.service';
import { ToastService } from '../../core/ui/toast.service';
import { TimeAgoPipe } from '../../shared/pipes/time.pipes';
import { Avatar } from '../../shared/ui/avatar';
import { Photo } from '../../shared/ui/photo';

const TABS: readonly { value: MyPostsFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Active' },
  { value: 'returned', label: 'Returned' },
];

/** "My posts" on desktop, Profile (M7) on mobile. Settings: sign out (+ demo controls in dev). */
@Component({
  selector: 'app-profile',
  imports: [RouterLink, Avatar, Photo, TimeAgoPipe],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class Profile {
  private readonly router = inject(Router);
  private readonly dbStore = inject(DbStore);
  private readonly chat = inject(ChatStore);
  protected readonly auth = inject(AuthService);
  protected readonly notifications = inject(BrowserNotifications);
  protected readonly items = inject(ItemsStore);

  private readonly alerts = inject(AlertsStore);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly toasts = inject(ToastService);

  protected readonly tabs = TABS;
  protected readonly settingsOpen = signal(false);

  protected readonly deleting = signal<string | null>(null);

  constructor() {
    void this.items.loadStats();
  }

  protected async deletePost(item: Item): Promise<void> {
    const ok = await this.confirmDialog.ask({
      title: 'Delete this post?',
      body: 'This post will be removed from Lost & Found.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    this.deleting.set(item.no);
    try {
      await this.items.remove(item.no);
      void this.alerts.refresh();
      this.toasts.info('Post deleted.');
    } catch (error) {
      this.toasts.error(error instanceof Error ? error.message : 'Could not delete the post.');
    } finally {
      this.deleting.set(null);
    }
  }

  /** "2 people messaged" / "Returned" */
  protected subtitle(item: Item): string {
    if (item.status === 'returned') return 'Returned';
    const people = this.chat.threads().filter((t) => t.itemNo === item.no).length;
    if (people === 0) return 'No messages yet';
    return `${people} ${people === 1 ? 'person' : 'people'} messaged`;
  }

  /** Result of "Send test notification". */
  protected readonly testResult = signal('');

  protected toggleSettings(): void {
    this.notifications.refreshState();
    this.testResult.set('');
    this.settingsOpen.update((open) => !open);
  }

  protected async enableNotifications(): Promise<void> {
    await this.notifications.enable();
  }

  protected async testNotification(): Promise<void> {
    const shown = await this.notifications.show({
      title: 'Lost & Found',
      body: 'Browser notifications are working.',
      // A repeated tag replaces the old pop-up silently, so every test gets its own.
      tag: `test-${Date.now()}`,
      link: '/alerts',
    });
    this.testResult.set(
      shown ? 'Test notification sent.' : 'This browser could not show a notification.',
    );
  }

  /** Dev mode only: sign in as another demo student. */
  protected readonly demoLogins = ['a_seitkali@kbtu.kz', 'd_kassym@kbtu.kz'];

  protected async switchUser(email: string): Promise<void> {
    if (await this.auth.signInDev(email)) {
      // The stores reload by themselves when the user changes.
      this.settingsOpen.set(false);
      void this.items.loadStats();
    }
  }

  protected async resetDemo(): Promise<void> {
    const ok = await this.confirmDialog.ask({
      title: 'Clear local data?',
      body: 'Items, chats and alerts on the server are not affected.',
      confirmLabel: 'Clear',
    });
    if (ok) {
      this.dbStore.reset();
      // Keep the signed-in user's name in the fresh local directory.
      window.location.reload();
    }
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigate(['/signin']);
  }
}
