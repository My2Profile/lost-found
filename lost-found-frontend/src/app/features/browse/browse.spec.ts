import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DANIYAR,
  answerAlerts,
  apiItem,
  flushLists,
  nextRequest,
  settle,
  signInAs,
} from '../../../testing/api-fakes';
import { apiErrorInterceptor } from '../../core/api/api-error.interceptor';
import { ApiItemCategory } from '../../core/api/api.types';
import { authInterceptor } from '../../core/auth/auth.interceptor';
import { Browse } from './browse';

// US-03 · Browse by category.
// Given 8 open items exist, 2 are Electronics,
// When I select category "Electronics",
// Then exactly those 2 items are shown, newest first.

describe('Browse (US-03)', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: Browse }], withComponentInputBinding()),
        provideHttpClient(withInterceptors([apiErrorInterceptor, authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    await signInAs(DANIYAR);
  });

  afterEach(() => {
    answerAlerts();
    TestBed.inject(HttpTestingController).verify();
  });

  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

  it('shows only Electronics, newest first', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/');

    const others = [1, 2, 3, 4, 5, 6].map((n) =>
      apiItem({ number: n, category: ApiItemCategory.Keys, foundAt: hoursAgo(n) }),
    );
    const olderPhone = apiItem({
      number: 7,
      name: 'Phone',
      category: ApiItemCategory.Electronics,
      foundAt: hoursAgo(5),
    });
    const newerCase = apiItem({
      number: 8,
      name: 'AirPods case',
      category: ApiItemCategory.Electronics,
      foundAt: hoursAgo(1),
    });
    await flushLists([...others, olderPhone, newerCase]);
    harness.detectChanges();
    expect(harness.routeNativeElement!.querySelectorAll('app-tag-card')).toHaveLength(8);

    // When I select "Electronics" in the sidebar
    const button = [
      ...harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('.sidebar button'),
    ].find((b) => b.textContent?.trim() === 'Electronics')!;
    button.click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    // the server does the filtering
    const req = await nextRequest(
      (r) => r.params.get('category') === '2' && r.params.get('pageSize') === '20',
    );
    expect(req.request.params.get('period')).toBe('Last7Days');
    req.flush({ items: [olderPhone, newerCase], totalCount: 2, page: 1, pageSize: 20 });
    await settle();
    harness.detectChanges();

    const titles = [...harness.routeNativeElement!.querySelectorAll('app-tag-card .title')].map(
      (t) => t.textContent?.trim(),
    );
    expect(titles).toEqual(['AirPods case', 'Phone']);
  });

  it('searches a saved place with a room, and offers more pages', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?places=Main%20building,%20210');
    TestBed.tick();
    const first = await nextRequest((r) => r.params.get('room') === '210');
    expect(first.request.params.get('building')).toBe('Main building');
    const mine = await nextRequest((r) => r.params.get('mine') === 'true');
    mine.flush({ items: [], totalCount: 0, page: 1, pageSize: 20 });
    first.flush({ items: [apiItem()], totalCount: 21, page: 1, pageSize: 20 });
    await settle();
    harness.detectChanges();

    harness.routeNativeElement!.querySelector<HTMLButtonElement>('.load-more')!.click();
    const again = await nextRequest((r) => r.params.get('page') === '1' && !!r.params.get('room'));
    const second = await nextRequest((r) => r.params.get('page') === '2');
    again.flush({ items: [apiItem({ number: 1 })], totalCount: 21, page: 1, pageSize: 20 });
    second.flush({ items: [apiItem({ number: 2 })], totalCount: 21, page: 2, pageSize: 20 });
    await settle();
    harness.detectChanges();

    expect(harness.routeNativeElement!.querySelectorAll('app-tag-card')).toHaveLength(2);
    expect(harness.routeNativeElement!.querySelector('.load-more')).toBeNull();
  });

  it('shows the empty state when nothing matches', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?cat=Bottles');
    await flushLists([]);
    harness.detectChanges();
    expect(harness.routeNativeElement!.textContent).toContain('No matches yet');
  });
});
