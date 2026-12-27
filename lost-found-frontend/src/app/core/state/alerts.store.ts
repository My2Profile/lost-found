import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { AlertsApiService } from '../api/alerts-api.service';
import { ApiError } from '../api/api-error.interceptor';
import { categoryToApi, joinCabinet } from '../api/items-api.mapper';
import { AuthService } from '../auth/auth.service';
import { BrowserNotifications } from '../notifications/browser-notifications';
import { AppNotification, ItemFilter, NotifyChannel, SavedSearch } from '../models/models';
import { ToastService } from '../ui/toast.service';
import { Matchable, defaultSearchName, newId, sameFilter, searchToFilter } from '../util/matching';

/** New notifications are picked up this often (and when the tab is shown again). */
const POLL_MS = 30_000;
/** First load failed: try again after 2 s, 4 s, 6 s, 8 s, then leave it to the 30 s poll. */
const RETRY_MS = 2_000;
const MAX_LOAD_RETRIES = 4;
/** localStorage: notification ids this browser has already popped up, per user. */
const ANNOUNCED_KEY = 'lf.announced.';
const MAX_ANNOUNCED = 300;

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
  private readonly browserNotifications = inject(BrowserNotifications);
  private readonly toasts = inject(ToastService);
  private readonly me = computed(() => this.auth.currentUser()?.id);

  private readonly searchList = signal<SavedSearch[]>([]);
  /** The newest page, refreshed by the poll, and the older pages the user asked for. */
  private readonly newest = signal<AppNotification[]>([]);
  private readonly older = signal<AppNotification[]>([]);
  private pages = 1;
  /** The server counts all unread ones, not only those loaded here. */
  private readonly unread = signal(0);
  readonly hasMore = signal(false);
  readonly loadingMore = signal(false);
  private readonly notificationList = computed(() => {
    const ids = new Set(this.newest().map((n) => n.id));
    return [...this.newest(), ...this.older().filter((n) => !ids.has(n.id))];
  });

  /** Notification ids already announced, so each one pops up once. */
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

  /** The search the server has just accepted as new (see ExistingMatches). */
  readonly justSaved = signal<SavedSearch | null>(null);

  readonly notifications = computed(() =>
    [...this.notificationList()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );

  readonly unreadCount = this.unread.asReadonly();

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

    // Keep polling in a background tab when pop-ups are wanted: that is when they matter.
    const poll = () => {
      if (!this.me()) return;
      if (document.visibilityState === 'visible' || this.wantsPopUps()) void this.refresh();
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
        this.newest.set(snapshot.notifications);
        this.unread.set(snapshot.unreadCount);
        if (this.pages === 1) this.hasMore.set(snapshot.hasMore);
        this.loaded.set(true);
        this.retries = 0;
        this.error.set(null);
        this.popUpNew(snapshot.notifications);
      } catch (error) {
        if (this.me() !== me) return;
        this.error.set(error instanceof ApiError ? error.message : 'Could not load alerts.');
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

  /** Older notifications. */
  async loadMore(): Promise<void> {
    const me = this.me();
    if (!me || this.loadingMore() || !this.hasMore()) return;
    this.loadingMore.set(true);
    try {
      const page = await firstValueFrom(this.api.list(me, this.pages + 1));
      if (this.me() !== me) return;
      this.pages++;
      this.older.update((list) => [...list, ...page.notifications]);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      this.error.set(error instanceof ApiError ? error.message : 'Could not load more.');
    } finally {
      this.loadingMore.set(false);
    }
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
    if (channel === 'BROWSER') void this.browserNotifications.enable();
    this.searchList.update((list) => [...list, search]);
    this.send(this.api.save(search), () => this.justSaved.set(search));
  }

  setOn(id: string, on: boolean): void {
    this.patchSearch(id, { on });
    this.send(this.api.update(id, { enabled: on }));
  }

  setChannel(id: string, channel: NotifyChannel): void {
    if (channel === 'BROWSER') void this.browserNotifications.enable();
    this.patchSearch(id, { channel });
    this.send(this.api.update(id, { browserNotifications: channel === 'BROWSER' }));
  }

  remove(id: string): void {
    this.searchList.update((list) => list.filter((s) => s.id !== id));
    this.send(this.api.remove(id));
  }

  /** Opened the search: its "N new" counter is seen, and so are its notifications. */
  clearMatches(id: string): void {
    // The server keeps the two apart: without this the badge in the menu stays.
    this.notificationList()
      .filter((n) => n.searchId === id && !n.read)
      .forEach((n) => this.markRead(n));
    const search = this.searchList().find((s) => s.id === id);
    if (!search?.newMatches) return;
    this.patchSearch(id, { newMatches: 0 });
    this.send(this.api.markSeen(id));
  }

  markRead(notification: AppNotification): void {
    if (notification.read) return;
    this.patchNotifications((n) => (n.id === notification.id ? { ...n, read: true } : n));
    this.unread.update((count) => Math.max(0, count - 1));
    // Only server notifications have a GUID id.
    if (isGuid(notification.id)) this.send(this.api.markRead(notification.id));
    // The last one of its search has been read: its "N new" is seen too.
    const { searchId } = notification;
    if (searchId && !this.notificationList().some((n) => n.searchId === searchId && !n.read)) {
      this.clearMatches(searchId);
    }
  }

  markAllRead(): void {
    if (this.unreadCount() === 0) return;
    this.patchNotifications((n) => ({ ...n, read: true }));
    this.unread.set(0);
    this.send(this.api.markAllRead());
    this.searches().forEach((s) => this.clearMatches(s.id));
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
  private send(request: Observable<unknown>, saved?: () => void): void {
    this.version++;
    this.writes++;
    firstValueFrom(request)
      .then(
        () => {
          this.error.set(null);
          saved?.();
        },
        (error: unknown) => {
          // The reload below puts the server's list back and clears `error`, so the reason
          // goes into a message that stays: otherwise a rejected search just vanishes.
          const text = writeError(error);
          this.error.set(text);
          if (!(error instanceof ApiError && error.status === 429)) this.toasts.error(text);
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

  private patchNotifications(change: (n: AppNotification) => AppNotification): void {
    this.newest.update((list) => list.map(change));
    this.older.update((list) => list.map(change));
  }

  private patchSearch(id: string, patch: Partial<SavedSearch>): void {
    this.searchList.update((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  /**
   * Message in the page and browser pop-up for new notifications. On the first load these are the
   * unread ones that arrived while the site was closed and were never announced in this browser.
   */
  private popUpNew(notifications: AppNotification[]): void {
    const me = this.me();
    if (!me) return;
    this.known ??= readAnnounced(me);
    const fresh = notifications.filter((n) => !this.known!.has(n.id));
    if (fresh.length === 0) return;
    fresh.forEach((n) => this.known!.add(n.id));
    rememberAnnounced(me, fresh);
    const unseen = fresh.filter((n) => !n.read && !n.unavailable);
    if (unseen.length === 0) return;
    // In the page too: the system pop-up can be off, or hidden by "Do not disturb".
    const [first] = unseen;
    if (unseen.length === 1) this.toasts.info(first.title, first.link);
    else this.toasts.info(`${unseen.length} new matches for your searches`, '/alerts');
    const toShow = unseen.filter((n) => n.browser);
    if (toShow.length > 0) this.popUp(toShow);
  }

  private popUp(notifications: AppNotification[]): void {
    const [first] = notifications;
    const more = notifications.length - 1;
    void this.browserNotifications.show({
      title: first.title,
      body: more ? `${first.sub} · and ${more} more` : first.sub,
      tag: `alert-${first.id}`,
      link: more ? '/alerts' : first.link,
    });
  }

  private wantsPopUps(): boolean {
    return (
      this.browserNotifications.state() === 'granted' &&
      this.searches().some((s) => s.on && s.channel === 'BROWSER')
    );
  }

  private clear(): void {
    this.searchList.set([]);
    this.newest.set([]);
    this.older.set([]);
    this.pages = 1;
    this.unread.set(0);
    this.hasMore.set(false);
    this.known = null;
    this.loadedFor = null;
    this.justSaved.set(null);
    this.loaded.set(false);
    this.reloadWanted = false;
    this.cancelRetry();
    this.error.set(null);
  }
}

function readAnnounced(userId: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(ANNOUNCED_KEY + userId) ?? '[]');
    return new Set(Array.isArray(ids) ? (ids as string[]) : []);
  } catch {
    return new Set(); // storage blocked: they are announced again after a reload
  }
}

/** Adds to what is stored, so tabs don't overwrite each other's ids. */
function rememberAnnounced(userId: string, notifications: AppNotification[]): void {
  const ids = readAnnounced(userId);
  notifications.forEach((n) => ids.add(n.id));
  try {
    localStorage.setItem(ANNOUNCED_KEY + userId, JSON.stringify([...ids].slice(-MAX_ANNOUNCED)));
  } catch {
    /* storage full or blocked */
  }
}

function writeError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Could not save the change.';
  const detail = Object.values(error.fieldErrors)[0]?.[0] ?? error.message;
  return `Could not save the change. ${detail}`;
}

function isGuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
