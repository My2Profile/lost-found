import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Observable,
  Subject,
  catchError,
  firstValueFrom,
  forkJoin,
  map,
  of,
  switchMap,
  timer,
} from 'rxjs';
import { ApiError } from '../api/api-error.interceptor';
import { ApiFoundItemStatus, ApiMyStats, ApiSearchFoundItemsRequest } from '../api/api.types';
import { categoryToApi } from '../api/items-api.mapper';
import { ItemsApiService, ItemsPage } from '../api/items-api.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../ui/toast.service';
import { CategoryFilter, Category, Item, PLACES, Place, TimeRange } from '../models/models';
import { splitPlace } from '../util/locations';
import { matchesFilter, nextItemNo } from '../util/matching';

/** What the Post form produces. The API fills in number, finder, status. */
export interface ItemDraft {
  title: string;
  category: Category;
  place: Place;
  placeDetail?: string;
  held: string;
  foundAt: string;
  description: string;
  photos: string[];
}

/** The filters of Browse. The server does the filtering. */
export interface BrowseQuery {
  category: CategoryFilter;
  /** Buildings, or rooms ("Dorm, 305"), not overlapping. Empty = anywhere. */
  places: Place[];
  q: string;
  range: TimeRange;
}

export type MyPostsFilter = 'all' | 'open' | 'returned';

export const PAGE_SIZE = 20;
/** Browse and "My posts" refresh in the background this often (and when the tab is shown). */
const AUTO_REFRESH_MS = 30_000;
/** Wait for a pause in typing before searching. */
const TYPING_DEBOUNCE_MS = 350;

const PERIOD = { today: 'Today', week: 'Last7Days', month: 'Last30Days' } as const;
const DEFAULT_QUERY: BrowseQuery = { category: 'All', places: [], q: '', range: 'week' };

interface Load {
  pages: number;
  delay: number;
  /** Background refresh: no loading state, errors ignored. */
  quiet: boolean;
}

interface PagedResult {
  items: Item[];
  totalCount: number;
  hasMore: boolean;
}

/**
 * Items feature store: the one place that knows how items are read and changed.
 * Components inject this; it talks to the API through ItemsApiService.
 *
 * Saved-search notifications are made by the server when an item is posted (AlertsStore
 * reads them).
 */
@Injectable({ providedIn: 'root' })
export class ItemsStore {
  private readonly api = inject(ItemsApiService);
  private readonly auth = inject(AuthService);
  private readonly toasts = inject(ToastService);

  // ---- Server state ----
  private readonly openList = signal<Item[]>([]);
  private readonly myList = signal<Item[]>([]);
  /** Items opened by number that aren't in the lists (e.g. returned, or a shared link). */
  private readonly extra = signal<Item[]>([]);
  /** Backend ids of posts that turned out to be deleted. */
  private readonly gone = signal<ReadonlySet<string>>(new Set());

  private query = DEFAULT_QUERY;
  private pages = 1;
  private myPages = 1;
  private busy = false;
  private countsKey = '';
  /** Browse has been open: its per-building counts are worth keeping up to date. */
  private countsWanted = false;
  private readonly browse$ = new Subject<Load | null>();
  private readonly mine$ = new Subject<Load | null>();
  private readonly counts$ = new Subject<Load | null>();

  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal<string | null>(null);
  readonly total = signal(0);
  readonly hasMore = signal(false);
  /** Matching items per building, whatever buildings are ticked. */
  readonly placeCounts = signal<ReadonlyMap<string, number>>(new Map());

  readonly myFilter = signal<MyPostsFilter>('all');
  readonly myPostsLoading = signal(false);
  readonly myPostsError = signal<string | null>(null);
  readonly myHasMore = signal(false);
  /** From /api/items/my-stats; null until loadStats(). */
  readonly stats = signal<ApiMyStats | null>(null);

  /** Every item we know, newest data wins, no duplicates. */
  readonly items = computed(() => {
    const byNo = new Map<string, Item>();
    for (const list of [this.extra(), this.myList(), this.openList()]) {
      for (const item of list) byNo.set(item.no, item);
    }
    return this.notDeleted([...byNo.values()]);
  });

  /** Browse (US-03): open items matching the filters. */
  readonly openItems = computed(() =>
    this.notDeleted(this.openList()).filter((i) => i.status === 'open'),
  );

  /** Shown on the Post preview. The API assigns the real one. */
  readonly nextNo = computed(() => nextItemNo(this.items()));

  /** Items the current user posted (for the chosen tab). */
  readonly myPosts = computed(() => this.notDeleted(this.myList()).sort(byNewest));

  constructor() {
    this.browse$
      .pipe(
        switchMap((load) => this.run(load, () => this.fetchBrowse(load!.pages))),
        takeUntilDestroyed(),
      )
      .subscribe(({ load, result, error }) => {
        const more = this.loadingMore();
        this.busy = false;
        this.loading.set(false);
        this.loadingMore.set(false);
        if (result) {
          this.applyBrowse(result, load.quiet);
        } else if (more) {
          this.pages--;
          this.toasts.error(shown(error, 'Could not load more.'));
        } else if (!load.quiet) {
          this.error.set(shown(error, 'Could not load items.'));
        }
      });

    this.mine$
      .pipe(
        switchMap((load) => this.run(load, () => this.fetchMine(load!.pages))),
        takeUntilDestroyed(),
      )
      .subscribe(({ load, result, error }) => {
        this.myPostsLoading.set(false);
        if (result) {
          this.myList.set(result.items);
          this.myHasMore.set(result.hasMore);
          this.myPostsError.set(null);
        } else if (!load.quiet) {
          this.myPostsError.set(shown(error, 'Could not load your posts.'));
        }
      });

    this.counts$
      .pipe(
        switchMap((load) => this.run(load, () => this.fetchCounts())),
        takeUntilDestroyed(),
      )
      .subscribe(({ result }) => {
        if (result) this.placeCounts.set(result);
      });

    // (Re)load whenever the signed-in user changes.
    const signedIn = computed(() => this.auth.currentUser()?.id);
    effect(() => {
      const userId = signedIn();
      untracked(() => {
        this.clear();
        if (userId) this.refresh();
      });
    });

    // Keep lists fresh without a page reload: other people post and return items too.
    const quietRefresh = () => {
      if (this.auth.currentUser() && document.visibilityState === 'visible') this.refresh(true);
    };
    const interval = setInterval(quietRefresh, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', quietRefresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', quietRefresh);
    });
  }

  // ---- Browse ----

  /** The Browse page's filters changed. */
  setBrowse(query: BrowseQuery): void {
    const before = this.query;
    const changed = JSON.stringify(before) !== JSON.stringify(query);
    this.query = query;
    if (!this.auth.currentUser()) return;

    const typing = changed && before.q !== query.q;
    const delay = typing ? TYPING_DEBOUNCE_MS : 0;
    if (changed) {
      this.pages = 1;
      if (!typing) this.openList.set([]);
      this.loadBrowse(false, delay);
    }
    this.countsWanted = true;
    this.loadCounts(delay);
  }

  loadMore(): void {
    if (!this.hasMore() || this.busy) return;
    this.pages++;
    this.loadingMore.set(true);
    this.loadBrowse(true);
  }

  /** Reload Browse and "Posted by me" from the API. `quiet`: no loading state. */
  refresh(quiet = false): void {
    // Don't cancel a load the user is waiting for.
    if (!quiet || !this.busy) this.loadBrowse(quiet);
    this.loadMine(quiet);
    if (quiet) this.countsKey = ''; // same filters, but the numbers may have changed
    if (this.countsWanted) this.loadCounts(0);
    if (quiet) void this.checkStatuses();
  }

  // ---- My posts ----

  setMyFilter(filter: MyPostsFilter): void {
    if (filter === this.myFilter()) return;
    this.myFilter.set(filter);
    this.myPages = 1;
    this.myList.set([]);
    this.loadMine();
  }

  loadMoreMine(): void {
    if (!this.myHasMore() || this.myPostsLoading()) return;
    this.myPages++;
    this.loadMine();
  }

  /** "My statistics" on the profile. After this, they follow posts, returns and deletions. */
  async loadStats(): Promise<void> {
    try {
      this.stats.set(await firstValueFrom(this.api.myStats()));
    } catch {
      /* the profile just doesn't show them */
    }
  }

  // ---- Single items ----

  /** Fetch one item again (status may have changed) and update every list. */
  async reload(no: string): Promise<Item | undefined> {
    if (!/^\d+$/.test(no)) return undefined;
    try {
      const item = await firstValueFrom(this.api.getByNo(no));
      this.applyFresh(item);
      return item;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        const id = this.byNo(no)?.id;
        if (id) this.forget(id);
        return undefined;
      }
      throw error;
    }
  }

  /** Same as reload(), by backend id. */
  async reloadById(id: string): Promise<Item | undefined> {
    try {
      const item = await firstValueFrom(this.api.getById(id));
      this.applyFresh(item);
      return item;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) this.forget(id);
      return undefined;
    }
  }

  /**
   * One request for the status of many posts (instead of one each). By default: the open
   * ones we hold that the lists don't refresh for us.
   */
  async checkStatuses(ids?: string[]): Promise<void> {
    const listed = new Set([...this.openList(), ...this.myList()].map((i) => i.id));
    const wanted =
      ids ??
      this.extra()
        .filter((i) => i.status === 'open' && !listed.has(i.id))
        .map((i) => i.id as string);
    try {
      // The API takes at most 100 ids at a time.
      for (let i = 0; i < wanted.length; i += 100) {
        const res = await firstValueFrom(this.api.statuses(wanted.slice(i, i + 100)));
        res.missingIds.forEach((id) => this.forget(id));
        for (const row of res.items) {
          const known = this.items().find((item) => item.id === row.id);
          const status = row.status === ApiFoundItemStatus.Returned ? 'returned' : 'open';
          if (known && known.status !== status) this.applyFresh({ ...known, status });
        }
      }
    } catch {
      /* the next refresh tries again */
    }
  }

  /** True if this post (backend id) was found to be deleted. */
  isGone(id: string): boolean {
    return this.gone().has(id);
  }

  byNo(no: string): Item | undefined {
    return this.items().find((i) => i.no === no);
  }

  /** Make sure item Nº `no` is loaded (detail page). Resolves to undefined if it doesn't exist. */
  async load(no: string): Promise<Item | undefined> {
    const known = this.byNo(no);
    if (known) return known;
    if (!/^\d+$/.test(no)) return undefined;

    try {
      const item = await firstValueFrom(this.api.getByNo(no));
      this.keep(item);
      return item;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return undefined;
      throw error;
    }
  }

  /** Make sure the item with this backend id is loaded (chat list). */
  async loadById(id: string): Promise<Item | undefined> {
    const known = this.items().find((i) => i.id === id);
    if (known) return known;
    if (this.isGone(id)) return undefined;
    return this.reloadById(id);
  }

  // ---- Changes ----

  /**
   * US-02: post a found item. Throws ApiError (with fieldErrors on 400).
   * The new item goes to the top of Browse right away.
   * `photoFailed`: the item was posted but its photo was not.
   */
  async post(draft: ItemDraft): Promise<{ item: Item; photoFailed: boolean }> {
    let item = await firstValueFrom(this.api.create(draft));

    // One photo per item in the API for now (US-11 adds up to 3).
    // The item is already posted, so a failed upload must not fail the post.
    let photoFailed = false;
    const [firstPhoto] = draft.photos;
    if (firstPhoto && item.id) {
      try {
        item = { ...item, photos: [await this.upload(item.id, firstPhoto)] };
      } catch {
        photoFailed = true; // keep the item without a photo; it can be added later
      }
    }

    const first = (list: Item[]) => [item, ...list.filter((i) => i.no !== item.no)];
    const { category, places, q } = this.query;
    if (matchesFilter(item, { category, places, query: q })) this.openList.update(first);
    if (this.myFilter() !== 'returned') this.myList.update(first);
    this.keep(item);
    this.statsChanged();
    // Saved-search notifications are created by the server (POST /api/items).
    return { item, photoFailed };
  }

  /** Add a photo to a post of mine that has none (e.g. the upload failed when posting). */
  async addPhoto(no: string, dataUrl: string): Promise<void> {
    const item = this.byNo(no);
    if (!item?.id) return;
    const photoUrl = await this.upload(item.id, dataUrl);
    this.applyFresh({ ...item, photos: [photoUrl] });
  }

  /** Finder only (the API answers 403 otherwise). Closes the item. */
  async markReturned(no: string): Promise<void> {
    const me = this.requireUser();
    const item = this.byNo(no);
    if (!item?.id || item.finderId !== me.id || item.status === 'returned') return;

    await firstValueFrom(this.api.markReturned(item.id));

    this.applyFresh({ ...item, status: 'returned' });
    if (this.myFilter() === 'open') this.myList.update((l) => l.filter((i) => i.no !== no));
    this.statsChanged();
  }

  /** Delete my post. It disappears everywhere; chats about it become read-only. */
  async remove(no: string): Promise<void> {
    const item = this.byNo(no);
    if (!item?.id) return;
    try {
      await firstValueFrom(this.api.delete(item.id));
    } catch (error) {
      // 404: somebody (or another tab) already deleted it, which is what was wanted.
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
    this.forget(item.id);
    this.statsChanged();
  }

  // ---- internals ----

  private async upload(id: string, dataUrl: string): Promise<string> {
    const blob = await (await fetch(dataUrl)).blob();
    return (await firstValueFrom(this.api.uploadPhoto(id, blob))).photoUrl;
  }

  /** A list loaded before a delete can arrive after it: deleted posts stay deleted. */
  private notDeleted(list: Item[]): Item[] {
    const gone = this.gone();
    return list.filter((i) => !gone.has(i.id as string));
  }

  private statsChanged(): void {
    if (this.stats()) void this.loadStats();
  }

  private keep(item: Item): void {
    this.extra.update((list) => [item, ...list.filter((i) => i.no !== item.no)]);
  }

  private applyFresh(item: Item): void {
    const replace = (list: Item[]) => list.map((i) => (i.no === item.no ? item : i));
    this.openList.update((list) =>
      item.status === 'open' ? replace(list) : list.filter((i) => i.no !== item.no),
    );
    this.myList.update(replace);
    this.keep(item);
  }

  private forget(id: string): void {
    this.gone.update((ids) => new Set([...ids, id]));
    const without = (list: Item[]) => list.filter((i) => i.id !== id);
    this.openList.update(without);
    this.myList.update(without);
    this.extra.update(without);
  }

  /** Only when something the counts depend on changed (not the ticked buildings). */
  private loadCounts(delay: number): void {
    const key = JSON.stringify([this.query.category, this.query.q, this.query.range]);
    if (key === this.countsKey) return;
    this.countsKey = key;
    this.counts$.next({ pages: 1, delay, quiet: true });
  }

  private loadBrowse(quiet: boolean, delay = 0): void {
    this.busy = true;
    if (!quiet) {
      this.loading.set(true);
      this.error.set(null);
    }
    this.browse$.next({ pages: this.pages, delay, quiet });
  }

  private loadMine(quiet = false): void {
    if (!quiet) this.myPostsLoading.set(true);
    this.mine$.next({ pages: this.myPages, delay: 0, quiet });
  }

  /**
   * One step of a load pipeline. Because it runs inside switchMap, a newer load cancels the
   * requests of an older one; null (signed out) just cancels.
   */
  private run<T>(load: Load | null, request: () => Observable<T>) {
    if (!load) return of<never>();
    const start$ = load.delay ? timer(load.delay) : of(0);
    return start$.pipe(
      switchMap(request),
      map((result) => ({ load, result: result as T | null, error: null as Error | null })),
      catchError((error: Error) => of({ load, result: null as T | null, error })),
    );
  }

  private fetchBrowse(pages: number): Observable<PagedResult> {
    const { category, places, q, range } = this.query;
    const allBuildings = PLACES.every((p) => places.includes(p));
    // The API takes one building at a time: search each place and add the results up.
    const targets = places.length && !allBuildings ? places.map(splitPlace) : [{}];
    return this.fetchPages(
      targets.map((target) => ({
        ...target,
        status: ApiFoundItemStatus.Open,
        category: category === 'All' ? undefined : categoryToApi(category),
        q: q || undefined,
        period: PERIOD[range],
      })),
      pages,
    );
  }

  private fetchMine(pages: number): Observable<PagedResult> {
    const filter = this.myFilter();
    const status =
      filter === 'open'
        ? ApiFoundItemStatus.Open
        : filter === 'returned'
          ? ApiFoundItemStatus.Returned
          : undefined;
    return this.fetchPages([{ mine: true, status }], pages);
  }

  /** Pages 1..`pages` of each search, joined without duplicates. */
  private fetchPages(
    searches: ApiSearchFoundItemsRequest[],
    pages: number,
  ): Observable<PagedResult> {
    const numbers = Array.from({ length: pages }, (_, i) => i + 1);
    return forkJoin(
      searches.map((search) =>
        forkJoin(numbers.map((page) => this.api.search({ ...search, page, pageSize: PAGE_SIZE }))),
      ),
    ).pipe(
      map((results: ItemsPage[][]) => {
        const items = new Map<string, Item>();
        for (const item of results.flat().flatMap((r) => r.items)) items.set(item.no, item);
        const totals = results.map((r) => r[r.length - 1].totalCount);
        return {
          items: [...items.values()],
          totalCount: totals.reduce((a, b) => a + b, 0),
          hasMore: totals.some((total) => total > pages * PAGE_SIZE),
        };
      }),
    );
  }

  private fetchCounts(): Observable<ReadonlyMap<string, number>> {
    const { category, q, range } = this.query;
    return forkJoin(
      PLACES.map((building) =>
        this.api.search({
          building,
          status: ApiFoundItemStatus.Open,
          category: category === 'All' ? undefined : categoryToApi(category),
          q: q || undefined,
          period: PERIOD[range],
          pageSize: 1,
        }),
      ),
    ).pipe(map((pages) => new Map(pages.map((page, i) => [PLACES[i], page.totalCount]))));
  }

  private applyBrowse(result: PagedResult, quiet: boolean): void {
    // Something that left the list on a refresh may have been returned or deleted:
    // keep it for now and ask (it must not stay "open" elsewhere).
    if (quiet) {
      const now = new Set(result.items.map((i) => i.no));
      this.openList()
        .filter((i) => !now.has(i.no))
        .forEach((i) => this.keep(i));
    }
    this.openList.set(result.items);
    this.total.set(result.totalCount);
    this.hasMore.set(result.hasMore);
    this.error.set(null);
  }

  private clear(): void {
    this.browse$.next(null);
    this.mine$.next(null);
    this.counts$.next(null);
    this.busy = false;
    this.pages = this.myPages = 1;
    this.countsKey = '';
    this.openList.set([]);
    this.myList.set([]);
    this.extra.set([]);
    this.gone.set(new Set());
    this.stats.set(null);
    this.placeCounts.set(new Map());
    this.myFilter.set('all');
    this.error.set(null);
    this.myPostsError.set(null);
    this.loading.set(false);
    this.loadingMore.set(false);
    this.myPostsLoading.set(false);
    this.total.set(0);
    this.hasMore.set(false);
    this.myHasMore.set(false);
  }

  private requireUser() {
    const user = this.auth.currentUser();
    if (!user) throw new Error('Not signed in');
    return user;
  }
}

function byNewest(a: Item, b: Item): number {
  return (b.createdAt ?? b.foundAt).localeCompare(a.createdAt ?? a.foundAt);
}

/** Only our own messages reach the screen, never a JavaScript one. */
function shown(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
