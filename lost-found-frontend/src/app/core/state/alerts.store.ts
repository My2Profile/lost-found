import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { AlertsApiService } from '../api/alerts-api.service';
import { categoryToApi, joinCabinet } from '../api/items-api.mapper';
import { AuthService } from '../auth/auth.service';
import { AppNotification, ItemFilter, NotifyChannel, SavedSearch } from '../models/models';
import { Matchable, defaultSearchName, newId, sameFilter, searchToFilter } from '../util/matching';

/** New notifications are picked up this often (and when the tab is shown again). */
const POLL_MS = 30_000;
/** First load failed: try again after 2 s, 4 s, 6 s, 8 s, then leave it to the 30 s poll. */
const RETRY_MS = 2_000;
const MAX_LOAD_RETRIES = 4;

/**
 * Saved searches and notifications of the signed-in user.
 *
 * The server owns them (/api/alerts): it saves the searches, and when someone posts an item
 * it creates a notification for every matching search. So they are the same on every device.
 * This store keeps a copy, updates it optimistically, and polls for new notifications.
 */
@Injectable({ providedIn: 'root' })
export class AlertsStore {
  private readonly api = inject(AlertsApiService);
  private readonly auth = inject(AuthService);
  private readonly me = computed(() => this.auth.currentUser()?.id);

  private readonly searchList = signal<SavedSearch[]>([]);
  private readonly notificationList = signal<AppNotification[]>([]);

  /** Notification ids already seen in this tab, so each one pops up once. */
  private known: Set<string> | null = null;
  private loadedFor: string | null = null;
  private loading: Promise<void> | null = null;
  private loadingFor: string | null = null;

  /** Bumped by every local change. A server answer that started before a change is stale. */
  private version = 0;
  /** Writes (PUT/PATCH/DELETE) sent and not answered yet. */
  private writes = 0;
  /** A load was thrown away or a write failed: ask the server again once the writes are done. */
  private reloadWanted = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  readonly error = signal<string | null>(null);

  /**
   * True once the server's list has arrived for the signed-in user. Until then an empty list
   * means "not loaded yet", not "nothing saved", so the pages must not say "No saved searches".
   */
  readonly loaded = signal(false);

  readonly searches = this.searchList.asReadonly();

  readonly notifications = computed(() =>
    [...this.notificationList()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );

  readonly unreadCount = computed(() => this.notificationList().filter((n) => !n.read).length);

  constructor() {
    effect(() => {
      const me = this.me();
      untracked(() => {
        if (me) {
          if (this.loadedFor !== me) {
            this.clear();
            this.loadedFor = me;
          }
          void this.refresh();
        } else {
          this.clear();
        }
      });
    });

    const poll = () => {
      if (this.me() && document.visibilityState === 'visible') void this.refresh();
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
      this.cancelRetry();
    });
  }

  /** Load searches and notifications from the server. */
  refresh(): Promise<void> {
    const me = this.me();
    if (!me) return Promise.resolve();
    // A load that belongs to somebody who signed out must not be reused.
    if (this.loading && this.loadingFor === me) return this.loading;

    const startedAt = this.version;
    let load!: Promise<void>; // the load below clears itself in `finally`, after it is assigned
    load = (async () => {
      try {
        const snapshot = await firstValueFrom(this.api.list(me));
        if (this.me() !== me) return; // signed out / switched user meanwhile
        if (this.version !== startedAt || this.writes > 0) {
          // The answer may not include a change made while it was on its way (a search that
          // was just saved would vanish from the screen). Ask again when the writes are done.
          this.reloadWanted = true;
          return;
        }
        this.searchList.set(snapshot.searches);
        this.notificationList.set(snapshot.notifications);
        this.loaded.set(true);
        this.retries = 0;
        this.error.set(null);
        this.popUpNew(snapshot.notifications);
      } catch (error) {
        if (this.me() !== me) return;
        this.error.set(error instanceof Error ? error.message : 'Could not load alerts.');
        if (!this.loaded()) this.retrySoon();
      } finally {
        if (this.loading === load) {
          this.loading = null;
          this.loadingFor = null;
        }
        this.reloadIfWanted();
      }
    })();
    this.loading = load;
    this.loadingFor = me;
    return load;
  }

  findSaved(filter: ItemFilter): SavedSearch | undefined {
    return this.searches().find((s) => sameFilter(searchToFilter(s), filter));
  }

  /** "Save search & notify me" button: save it, or remove it if it's already saved. */
  toggleSaved(filter: ItemFilter, channel: NotifyChannel = 'BROWSER'): void {
    const existing = this.findSaved(filter);
    if (existing) {
      this.remove(existing.id);
      return;
    }
    const me = this.me();
    if (!me) return;

    const search: SavedSearch = {
      id: newId('s'),
      userId: me,
      name: defaultSearchName(filter),
      category: filter.category,
      places: [...filter.places],
      query: filter.query?.trim() || undefined,
      channel,
      on: true,
      newMatches: 0,
    };
    if (channel === 'BROWSER') askForBrowserNotifications();
    this.searchList.update((list) => [...list, search]);
    this.send(this.api.save(search));
  }

  setOn(id: string, on: boolean): void {
    this.patchSearch(id, { on });
    this.send(this.api.update(id, { enabled: on }));
  }

  setChannel(id: string, channel: NotifyChannel): void {
    if (channel === 'BROWSER') askForBrowserNotifications();
    this.patchSearch(id, { channel });
    this.send(this.api.update(id, { browserNotifications: channel === 'BROWSER' }));
  }

  remove(id: string): void {
    this.searchList.update((list) => list.filter((s) => s.id !== id));
    this.send(this.api.remove(id));
  }

  /** Opened the search: its "N new" counter is seen. */
  clearMatches(id: string): void {
    const search = this.searchList().find((s) => s.id === id);
    if (!search?.newMatches) return;
    this.patchSearch(id, { newMatches: 0 });
    this.send(this.api.markSeen(id));
  }

  markRead(notification: AppNotification): void {
    if (notification.read) return;
    this.notificationList.update((list) =>
      list.map((n) => (n.id === notification.id ? { ...n, read: true } : n)),
    );
    // Only server notifications have a GUID id.
    if (isGuid(notification.id)) this.send(this.api.markRead(notification.id));
  }

  markAllRead(): void {
    if (this.unreadCount() === 0) return;
    this.notificationList.update((list) => list.map((n) => ({ ...n, read: true })));
    this.send(this.api.markAllRead());
  }

  /** Post form: how many other people's saved searches this draft would notify. */
  async countMatches(draft: Matchable & { placeDetail?: string }): Promise<number> {
    try {
      return await firstValueFrom(
        this.api.matchCount({
          name: draft.title.trim(),
          description: draft.description.trim(),
          category: categoryToApi(draft.category),
          cabinet: joinCabinet(draft.place, draft.placeDetail),
        }),
      );
    } catch {
      return 0;
    }
  }

  /** Run a write; if it fails, show the error and reload the server's truth. */
  private send(request: Observable<unknown>): void {
    this.version++;
    this.writes++;
    firstValueFrom(request)
      .then(
        () => this.error.set(null),
        (error: unknown) => {
          this.error.set(error instanceof Error ? error.message : 'Could not save the change.');
          this.reloadWanted = true;
        },
      )
      .finally(() => {
        this.writes--;
        this.reloadIfWanted();
      });
  }

  /** Reload once no write is on its way, so the answer includes all of them. */
  private reloadIfWanted(): void {
    if (!this.reloadWanted || this.writes > 0 || this.loading) return;
    this.reloadWanted = false;
    void this.refresh();
  }

  /** The first load failed (server restarting, token not ready): try again instead of waiting. */
  private retrySoon(): void {
    if (this.retryTimer || this.retries >= MAX_LOAD_RETRIES) return;
    this.retries++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.refresh();
    }, RETRY_MS * this.retries);
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retries = 0;
  }

  private patchSearch(id: string, patch: Partial<SavedSearch>): void {
    this.searchList.update((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  /** Browser pop-up for notifications that arrived since the last load (not on the first one). */
  private popUpNew(notifications: AppNotification[]): void {
    if (this.known === null) {
      this.known = new Set(notifications.map((n) => n.id));
      return;
    }
    const fresh = notifications.filter((n) => !this.known!.has(n.id));
    fresh.forEach((n) => this.known!.add(n.id));
    const toShow = fresh.filter((n) => !n.read && n.browser);
    if (toShow.length > 0) showBrowserNotification(toShow);
  }

  private clear(): void {
    this.searchList.set([]);
    this.notificationList.set([]);
    this.known = null;
    this.loadedFor = null;
    this.loaded.set(false);
    this.reloadWanted = false;
    this.cancelRetry();
    this.error.set(null);
  }
}

function isGuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function askForBrowserNotifications(): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') void Notification.requestPermission();
}

/** A system notification while the site is open in some tab (there is no push server). */
function showBrowserNotification(notifications: AppNotification[]): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const [first] = notifications;
    const note = new Notification(first.title, {
      body:
        notifications.length > 1
          ? `${first.sub} · and ${notifications.length - 1} more`
          : first.sub,
      tag: `alert-${first.id}`,
    });
    note.onclick = () => {
      window.focus();
      window.location.assign(notifications.length > 1 ? '/alerts' : first.link);
    };
  } catch {
    /* some browsers (Android Chrome) only allow notifications from a service worker */
  }
}
