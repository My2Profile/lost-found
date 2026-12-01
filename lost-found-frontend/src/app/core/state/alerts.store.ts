import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { ApiError } from '../api/api-error.interceptor';
import { ApiAlertNotification } from '../api/api.types';
import { AlertsApiService } from '../api/alerts-api.service';
import { notificationFromApi, searchFromApi, toSaveRequest } from '../api/alerts-api.mapper';
import { AuthService } from '../auth/auth.service';
import { DbStore } from '../data/db.store';
import { AppNotification, ItemFilter, SavedSearch } from '../models/models';
import { defaultSearchName, newId, sameFilter, searchToFilter } from '../util/matching';

/** Alerts refresh in the background this often (and when the tab is shown). */
const AUTO_REFRESH_MS = 30_000;

/**
 * Saved searches and notifications of the signed-in user.
 *
 * Both live on the server: when someone posts an item, the API checks it against everybody's
 * saved searches and creates the notifications. This store only loads them (every 30 s, like
 * the item lists), changes them through AlertsApiService and shows system notifications.
 *
 * Notifications about returned items are still made in this browser (DbStore) until the chat
 * API sends them; they are shown in the same list.
 */
@Injectable({ providedIn: 'root' })
export class AlertsStore {
  private readonly api = inject(AlertsApiService);
  private readonly dbStore = inject(DbStore);
  private readonly auth = inject(AuthService);
  private readonly me = computed(() => this.auth.currentUser()?.id);

  private readonly searchList = signal<SavedSearch[]>([]);
  private readonly serverNotifications = signal<AppNotification[]>([]);

  /** Server notifications we have already shown as system notifications. */
  private readonly shown = new Set<string>();
  /** The first load only fills `shown`: old notifications must not pop up all at once. */
  private primed = false;

  /** A short message when the last change was refused by the server. */
  readonly error = signal<string | null>(null);

  readonly searches = this.searchList.asReadonly();

  readonly notifications = computed(() =>
    [
      ...this.serverNotifications(),
      ...this.dbStore.db().notifications.filter((n) => n.userId === this.me()),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );

  readonly unreadCount = computed(() => this.notifications().filter((n) => !n.read).length);

  constructor() {
    // (Re)load whenever the signed-in user changes.
    effect(() => {
      const userId = this.me();
      untracked(() => (userId ? void this.load() : this.clear()));
    });

    const quietRefresh = () => {
      if (this.me() && document.visibilityState === 'visible') void this.load();
    };
    const timer = setInterval(quietRefresh, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', quietRefresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', quietRefresh);
    });
  }

  findSaved(filter: ItemFilter): SavedSearch | undefined {
    return this.searchList().find((s) => sameFilter(searchToFilter(s), filter));
  }

  /** "Save search & notify me" button: save it, or remove it if it's already saved. */
  async toggleSaved(filter: ItemFilter): Promise<void> {
    const existing = this.findSaved(filter);
    if (existing) return this.remove(existing.id);

    const search: SavedSearch = {
      id: newId('s'),
      name: defaultSearchName(filter).slice(0, 250),
      category: filter.category,
      places: [...filter.places],
      query: filter.query?.trim() || undefined,
      browserNotifications: true,
      on: true,
      newMatches: 0,
    };
    this.error.set(null);
    askForBrowserNotifications();
    this.searchList.update((list) => [...list, search]);
    await this.send(this.api.save(search.id, toSaveRequest(search)));
  }

  async setOn(id: string, on: boolean): Promise<void> {
    this.patchSearch(id, { on });
    await this.send(this.api.update(id, { enabled: on }));
  }

  async setBrowserNotifications(id: string, browserNotifications: boolean): Promise<void> {
    if (browserNotifications) askForBrowserNotifications();
    this.patchSearch(id, { browserNotifications });
    await this.send(this.api.update(id, { browserNotifications }));
  }

  async remove(id: string): Promise<void> {
    this.searchList.update((list) => list.filter((s) => s.id !== id));
    await this.send(this.api.remove(id));
  }

  /** Opened the search: its "N new" counter is seen. */
  async clearMatches(id: string): Promise<void> {
    if (!this.searchList().some((s) => s.id === id && s.newMatches > 0)) return;
    this.patchSearch(id, { newMatches: 0 });
    await this.send(this.api.markMatchesSeen(id));
  }

  async markRead(notification: AppNotification): Promise<void> {
    if (notification.read) return;
    if (this.isLocal(notification)) {
      this.patchLocal((n) => (n.id === notification.id ? { ...n, read: true } : n));
      return;
    }
    this.patchServer((n) => (n.id === notification.id ? { ...n, read: true } : n));
    await this.send(this.api.markRead(notification.id));
  }

  async markAllRead(): Promise<void> {
    const me = this.me();
    this.patchLocal((n) => (n.userId === me ? { ...n, read: true } : n));
    this.patchServer((n) => ({ ...n, read: true }));
    await this.send(this.api.markAllRead());
  }

  /** Reload searches and notifications from the API. Failures stay quiet: the next refresh retries. */
  async load(): Promise<void> {
    try {
      const response = await firstValueFrom(this.api.list());
      this.searchList.set(response.searches.map(searchFromApi));
      this.serverNotifications.set(response.notifications.map(notificationFromApi));
      this.showNew(response.notifications);
    } catch {
      /* keep what we have */
    }
  }

  /** Send a change to the API. If it fails, say why and reload the real state. */
  private async send(call: Observable<unknown>): Promise<void> {
    try {
      await firstValueFrom(call);
    } catch (error) {
      this.error.set(describe(error));
      await this.load();
    }
  }

  /** System notifications for unread alerts that arrived since the last load. */
  private showNew(notifications: ApiAlertNotification[]): void {
    const fresh = notifications.filter(
      (n) => n.browserNotifications && !n.read && !this.shown.has(n.id),
    );
    fresh.forEach((n) => this.shown.add(n.id));
    if (this.primed) fresh.forEach(showBrowserNotification);
    this.primed = true;
  }

  private isLocal(notification: AppNotification): boolean {
    return this.dbStore.db().notifications.some((n) => n.id === notification.id);
  }

  private patchSearch(id: string, patch: Partial<SavedSearch>): void {
    this.searchList.update((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  private patchServer(fn: (n: AppNotification) => AppNotification): void {
    this.serverNotifications.update((list) => list.map(fn));
  }

  private patchLocal(fn: (n: AppNotification) => AppNotification): void {
    this.dbStore.update((db) => ({ ...db, notifications: db.notifications.map(fn) }));
  }

  private clear(): void {
    this.searchList.set([]);
    this.serverNotifications.set([]);
    this.error.set(null);
    this.shown.clear();
    this.primed = false;
  }
}

/** The server's own message when it gave one (e.g. "Select a campus place."), else a generic one. */
function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const field = Object.values(error.fieldErrors)[0]?.[0];
    return field ?? error.message;
  }
  return 'Could not save the change.';
}

function askForBrowserNotifications(): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') void Notification.requestPermission();
}

/** A system notification while the site is open in some tab (no push server). */
function showBrowserNotification(n: ApiAlertNotification): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const note = new Notification(`New match for “${n.searchName}”`, {
      body: n.itemName,
      tag: `alert-${n.id}`,
    });
    note.onclick = () => {
      window.focus();
      window.location.assign(notificationFromApi(n).link);
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
