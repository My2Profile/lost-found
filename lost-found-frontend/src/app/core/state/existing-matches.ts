import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiFoundItemStatus } from '../api/api.types';
import { ItemsApiService } from '../api/items-api.service';
import { categoryToApi } from '../api/items-api.mapper';
import { AuthService } from '../auth/auth.service';
import { SavedSearch } from '../models/models';
import { BrowserNotifications } from '../notifications/browser-notifications';
import { ToastService } from '../ui/toast.service';
import { readPlacesParam, splitPlace } from '../util/locations';
import { searchQueryParams } from '../util/matching';
import { AlertsStore } from './alerts.store';

export interface MatchCounts {
  /** Open posts by other people: what the user can go and look at. */
  others: number;
  /** The user's own posts match too, but never notify them. */
  own: number;
  /** There are more matching posts than were counted. */
  more?: boolean;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/**
 * Items posted before a search was saved. The server only notifies about later posts, so these
 * are looked up here: shown on the Saved searches page, and announced once when a search is saved.
 */
@Injectable({ providedIn: 'root' })
export class ExistingMatches {
  private readonly api = inject(ItemsApiService);
  private readonly auth = inject(AuthService);
  private readonly alerts = inject(AlertsStore);
  private readonly toasts = inject(ToastService);
  private readonly browserNotifications = inject(BrowserNotifications);
  private readonly router = inject(Router);

  private readonly map = signal<ReadonlyMap<string, MatchCounts>>(new Map());
  readonly counts = this.map.asReadonly();
  private readonly failures = signal<ReadonlySet<string>>(new Set());
  /** Searches whose last count could not be loaded. */
  readonly failed = this.failures.asReadonly();
  /** So saving a search on the open Saved searches page doesn't count it twice. */
  private readonly inFlight = new Map<string, Promise<MatchCounts | null>>();

  constructor() {
    effect(() => {
      const search = this.alerts.justSaved();
      if (search) untracked(() => void this.announce(search));
    });
  }

  async refresh(searches: readonly SavedSearch[]): Promise<void> {
    await Promise.all(searches.map((search) => this.load(search)));
  }

  /** Once, at the moment of saving: never repeated by later loads. */
  private async announce(search: SavedSearch): Promise<void> {
    const counts = await this.load(search);
    const count = counts?.others;
    if (!count) return;
    const text =
      count === 1 && !counts.more
        ? `1 item found in the last 30 days already matches “${search.name}”.`
        : `${count}${counts.more ? '+' : ''} items found in the last 30 days already match “${search.name}”.`;
    const link = this.router.serializeUrl(
      this.router.createUrlTree(['/'], { queryParams: searchQueryParams(search) }),
    );
    this.toasts.info(text, link);
    if (search.channel === 'BROWSER') {
      void this.browserNotifications.show({
        title: 'Lost & Found',
        body: text,
        tag: `existing-${search.id}`,
        link,
      });
    }
  }

  private load(search: SavedSearch): Promise<MatchCounts | null> {
    let request = this.inFlight.get(search.id);
    if (!request) {
      request = this.count(search).finally(() => this.inFlight.delete(search.id));
      this.inFlight.set(search.id, request);
    }
    return request;
  }

  /** The last 30 days, the same as opening the search shows. Null if it could not be counted. */
  private async count(search: SavedSearch): Promise<MatchCounts | null> {
    const me = this.auth.currentUser()?.id;
    const places = readPlacesParam(search.places);
    // None of its places exist any more: searching would count the whole campus.
    if (!me || (search.places.length > 0 && places.length === 0)) return null;
    this.setFailed(search.id, false);
    try {
      // The API takes one place at a time.
      const results = await Promise.all(
        (places.length ? places.map(splitPlace) : [{}]).map(async (place) => {
          const query = {
            ...place,
            status: ApiFoundItemStatus.Open,
            category: search.category === 'All' ? undefined : categoryToApi(search.category),
            q: search.query?.trim() || undefined,
            period: 'Last30Days' as const,
            pageSize: PAGE_SIZE,
          };
          const first = await firstValueFrom(this.api.search(query));
          const items = [...first.items];
          let page = 1;
          while (items.length < first.totalCount && page < MAX_PAGES) {
            const next = await firstValueFrom(this.api.search({ ...query, page: ++page }));
            if (next.items.length === 0) break;
            items.push(...next.items);
          }
          return { items, more: items.length < first.totalCount };
        }),
      );
      // Two places of a search can hold the same post: count it once.
      const items = [...new Map(results.flatMap((r) => r.items).map((i) => [i.id, i])).values()];
      const own = items.filter((item) => item.finderId === me).length;
      const counts: MatchCounts = { others: items.length - own, own };
      if (results.some((r) => r.more)) counts.more = true;
      this.map.update((all) => new Map(all).set(search.id, counts));
      return counts;
    } catch {
      this.setFailed(search.id, true);
      return null; // only a hint: the search itself works without it
    }
  }

  private setFailed(id: string, failed: boolean): void {
    this.failures.update((all) => {
      const next = new Set(all);
      if (failed) next.add(id);
      else next.delete(id);
      return next;
    });
  }
}
