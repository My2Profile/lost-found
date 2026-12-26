import { Component, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import {
  CATEGORIES,
  Category,
  CategoryFilter,
  ItemFilter,
  Place,
  ROOM_MAX_LENGTH,
  SortOrder,
  TimeRange,
} from '../../core/models/models';
import { AlertsStore } from '../../core/state/alerts.store';
import { ItemsStore } from '../../core/state/items.store';
import { LocationsStore } from '../../core/state/locations.store';
import {
  cleanPlaces,
  formatPlace,
  normalizeRoom,
  readPlacesParam,
  splitPlace,
} from '../../core/util/locations';
import { SegmentOption, Segmented } from '../../shared/ui/segmented';
import { TagCard } from '../../shared/ui/tag-card';

const RANGES: readonly SegmentOption<TimeRange>[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
];
const RANGE_LABEL: Record<TimeRange, string> = {
  today: 'TODAY',
  week: 'THIS WEEK',
  month: 'THIS MONTH',
};

/**
 * Browse (D1 / M2).
 *
 * All filter state lives in the URL: /?cat=Keys&places=Dorm&room=305&q=red&range=week
 * So filtered views can be bookmarked, shared, and survive a refresh; Back works.
 * The query params arrive as inputs thanks to withComponentInputBinding().
 * The server does the filtering and returns 20 items at a time.
 */
@Component({
  selector: 'app-browse',
  imports: [RouterLink, RouterOutlet, TagCard, Segmented],
  templateUrl: './browse.html',
  styleUrl: './browse.scss',
})
export class Browse {
  private readonly router = inject(Router);
  protected readonly store = inject(ItemsStore);
  protected readonly alerts = inject(AlertsStore);
  private readonly locations = inject(LocationsStore);

  // ---- URL query params (raw strings) ----
  readonly cat = input<string>();
  /** Repeated when there are several places. */
  readonly places = input<string | string[]>();
  readonly room = input<string>();
  readonly q = input<string>();
  readonly range = input<string>();
  readonly sort = input<string>();

  protected readonly categories: readonly CategoryFilter[] = ['All', ...CATEGORIES];
  protected readonly allPlaces = this.locations.buildings;
  protected readonly ranges = RANGES;
  protected readonly roomMaxLength = ROOM_MAX_LENGTH;

  // ---- Parsed + validated filter state ----
  protected readonly category = computed<CategoryFilter>(() => {
    const value = this.cat();
    return CATEGORIES.includes(value as Category) ? (value as Category) : 'All';
  });

  private readonly urlPlaces = computed(() => readPlacesParam(this.places()));

  /** Buildings and rooms to search: a room typed next to the list applies to whole buildings. */
  protected readonly selectedPlaces = computed<Place[]>(() => {
    const places = this.urlPlaces();
    const room = normalizeRoom(this.room());
    if (!room) return places;
    const targets = places.length ? places : this.allPlaces();
    return cleanPlaces(
      targets.map((value) => {
        const place = splitPlace(value);
        return formatPlace(place.building, place.room ?? room);
      }),
    );
  });

  protected readonly checkedBuildings = computed(
    () => new Set(this.urlPlaces().map((value) => splitPlace(value).building)),
  );

  /** What the room box shows: the typed room, or the one all chosen places share. */
  protected readonly roomValue = computed(() => {
    const typed = this.room();
    if (typed !== undefined) return typed;
    const rooms = new Set(this.urlPlaces().map((value) => splitPlace(value).room));
    return rooms.size === 1 ? ([...rooms][0] ?? '') : '';
  });

  protected readonly roomInvalid = computed(() => !!this.room() && !normalizeRoom(this.room()));

  protected readonly timeRange = computed<TimeRange>(() =>
    RANGES.some((r) => r.value === this.range()) ? (this.range() as TimeRange) : 'week',
  );

  protected readonly sortOrder = computed<SortOrder>(() =>
    this.sort() === 'oldest' ? 'oldest' : 'newest',
  );

  protected readonly filter = computed<ItemFilter>(() => ({
    category: this.category(),
    places: this.selectedPlaces(),
    query: this.q()?.trim() || undefined,
  }));

  // ---- Derived data ----
  protected readonly visibleItems = computed(() => {
    const direction = this.sortOrder() === 'newest' ? -1 : 1;
    return [...this.store.openItems()].sort(
      (a, b) => direction * a.foundAt.localeCompare(b.foundAt),
    );
  });

  protected readonly placeCounts = this.store.placeCounts;

  protected readonly title = computed(() => {
    const places = this.selectedPlaces();
    const category = this.category();
    return [
      category === 'All' ? 'anything' : category,
      places.length ? places.join('; ') : 'all of campus',
    ].join(' · ');
  });

  protected readonly countLabel = computed(() => {
    const n = Math.max(this.store.total(), this.visibleItems().length);
    return `${n} ITEM${n === 1 ? '' : 'S'} · ${RANGE_LABEL[this.timeRange()]}`;
  });

  protected readonly isSaved = computed(() => !!this.alerts.findSaved(this.filter()));

  // ---- Server state (US-03) ----
  protected readonly loading = this.store.loading;
  protected readonly error = this.store.error;
  /** First load: show the skeleton instead of "No matches". */
  protected readonly firstLoad = computed(
    () => this.loading() && this.store.openItems().length === 0,
  );

  constructor() {
    effect(() => {
      const query = {
        category: this.category(),
        places: this.selectedPlaces(),
        q: this.q()?.trim() ?? '',
        range: this.timeRange(),
      };
      untracked(() => this.store.setBrowse(query));
    });

    // "Oldest first" is only true once everything is here: keep loading.
    effect(() => {
      if (this.sortOrder() === 'oldest' && this.store.hasMore() && !this.loading()) {
        this.store.openItems();
        untracked(() => this.store.loadMore());
      }
    });
  }

  protected retry(): void {
    this.store.refresh();
  }

  // ---- Actions: they only change the URL; the inputs above do the rest ----
  protected setCategory(category: CategoryFilter): void {
    this.setParams({ cat: category === 'All' ? null : category });
  }

  protected togglePlace(building: Place): void {
    const current = this.urlPlaces();
    const without = current.filter((value) => splitPlace(value).building !== building);
    const next = without.length === current.length ? [...current, building] : without;
    this.setParams({ places: next.length ? next : null });
  }

  protected setRoom(value: string): void {
    // The box now owns the room: drop rooms that came with the places (from a saved search).
    const buildings = [...new Set(this.urlPlaces().map((v) => splitPlace(v).building))];
    this.setParams(
      { room: value.trim() || null, places: buildings.length ? buildings : null },
      true,
    );
  }

  protected setRange(range: TimeRange): void {
    this.setParams({ range: range === 'week' ? null : range });
  }

  protected toggleSort(): void {
    this.setParams({ sort: this.sortOrder() === 'newest' ? 'oldest' : null });
  }

  protected setQuery(q: string): void {
    this.setParams({ q: q.trim() || null }, true);
  }

  protected toggleSaved(): void {
    this.alerts.toggleSaved(this.filter());
  }

  private setParams(params: Record<string, string | string[] | null>, replaceUrl = false): void {
    this.router.navigate([], { queryParams: params, queryParamsHandling: 'merge', replaceUrl });
  }
}
