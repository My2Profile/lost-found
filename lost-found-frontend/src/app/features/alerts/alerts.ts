import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AppNotification, NotifyChannel, SavedSearch } from '../../core/models/models';
import { AlertsStore } from '../../core/state/alerts.store';
import { ExistingMatches } from '../../core/state/existing-matches';
import { BrowserNotifications } from '../../core/notifications/browser-notifications';
import { searchQueryParams } from '../../core/util/matching';
import { TimeAgoPipe } from '../../shared/pipes/time.pipes';
import { SegmentOption, Segmented } from '../../shared/ui/segmented';
import { Toggle } from '../../shared/ui/toggle';
import { ToastService } from '../../core/ui/toast.service';
import { readPlacesParam } from '../../core/util/locations';

type Tab = 'notifications' | 'searches';

/** Saved searches + notifications (D4 desktop: side by side, M6 mobile: tabs). */
@Component({
  selector: 'app-alerts',
  imports: [RouterLink, Segmented, Toggle, TimeAgoPipe],
  templateUrl: './alerts.html',
  styleUrl: './alerts.scss',
})
export class Alerts {
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  protected readonly store = inject(AlertsStore);
  protected readonly existing = inject(ExistingMatches);
  protected readonly notifications = inject(BrowserNotifications);

  /** Changes only when a search is added, removed or filters differently, not on every poll. */
  private readonly filters = computed(() =>
    JSON.stringify(this.store.searches().map((s) => [s.id, s.category, s.places, s.query ?? ''])),
  );

  /** A search wants pop-ups but this browser will not show them. */
  protected readonly popUpsOff = computed(() => {
    const state = this.notifications.state();
    const wanted = this.store.searches().some((s) => s.on && s.channel === 'BROWSER');
    return wanted && (state === 'default' || state === 'denied') ? state : null;
  });

  constructor() {
    this.notifications.refreshState();
    effect(() => {
      this.filters();
      untracked(() => void this.existing.refresh(this.store.searches()));
    });
  }

  protected readonly channels: { value: NotifyChannel; label: string }[] = [
    { value: 'BROWSER', label: 'Browser + inbox' },
    { value: 'IN-APP', label: 'Inbox only' },
  ];
  protected readonly tab = signal<Tab>('notifications');

  protected readonly tabs = computed<SegmentOption<Tab>[]>(() => [
    { value: 'notifications', label: 'Notifications' },
    { value: 'searches', label: `Saved searches · ${this.store.searches().length}` },
  ]);

  protected tags(search: SavedSearch): string[] {
    return [
      search.category === 'All' ? 'Any category' : search.category,
      ...(search.places.length ? search.places : ['Anywhere']),
      ...(search.query ? [`“${search.query}”`] : []),
    ];
  }

  protected changeChannel(search: SavedSearch, value: string): void {
    const channel = this.channels.find((c) => c.value === value);
    if (channel) this.store.setChannel(search.id, channel.value);
  }

  /** Saved before the building list changed: none of its places exist any more. */
  protected isRetired(search: SavedSearch): boolean {
    return search.places.length > 0 && readPlacesParam(search.places).length === 0;
  }

  /** Open the search on Browse, and count its matches as seen. */
  protected openSearch(search: SavedSearch): void {
    // Opening it would show the whole campus, which is not what was saved.
    if (this.isRetired(search)) {
      this.toasts.error(
        'This search uses a building that no longer exists. Delete it and save a new one.',
      );
      return;
    }
    this.store.clearMatches(search.id);
    this.router.navigate(['/'], { queryParams: searchQueryParams(search) });
  }

  protected openNotification(notification: AppNotification): void {
    this.store.markRead(notification);
    this.router.navigateByUrl(notification.link);
  }
}
