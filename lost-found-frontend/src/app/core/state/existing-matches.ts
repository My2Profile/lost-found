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
}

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
    const count = (await this.load(search))?.others;
    if (!count) return;
    const text =
      count === 1
        ? `1 item posted this month already matches “${search.name}”.`
        : `${count} items posted this month already match “${search.name}”.`;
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

  /** The last 30 days, the same as opening the search shows. Null if it could not be counted. */
  private async load(search: SavedSearch): Promise<MatchCounts | null> {
    const me = this.auth.currentUser()?.id;
    const places = readPlacesParam(search.places);
    // None of its places exist any more: searching would count the whole campus.
    if (!me || (search.places.length > 0 && places.length === 0)) return null;
    try {
      // The API takes one place at a time.
      const pages = await Promise.all(
        (places.length ? places.map(splitPlace) : [{}]).map((place) =>
          firstValueFrom(
            this.api.search({
              ...place,
              status: ApiFoundItemStatus.Open,
              category: search.category === 'All' ? undefined : categoryToApi(search.category),
              q: search.query?.trim() || undefined,
              period: 'Last30Days',
              pageSize: 100,
            }),
          ),
        ),
      );
      const items = pages.flatMap((page) => page.items);
      const own = items.filter((item) => item.finderId === me).length;
      const counts = { others: items.length - own, own };
      this.map.update((all) => new Map(all).set(search.id, counts));
      return counts;
    } catch {
      return null; // only a hint: the search itself works without it
    }
  }
}
