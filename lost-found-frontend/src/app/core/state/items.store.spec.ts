import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  ARUZHAN,
  DANIYAR,
  apiItem,
  flushLists,
  nextRequest,
  settle,
  signInAs,
} from '../../../testing/api-fakes';
import { ApiError, apiErrorInterceptor } from '../api/api-error.interceptor';
import { ApiFoundItemStatus, ApiItemCategory } from '../api/api.types';
import { authInterceptor } from '../auth/auth.interceptor';
import { DbStore } from '../data/db.store';
import { ItemsStore } from './items.store';

// ItemsStore against a faked API (HttpTestingController): what the UI sees after each call.

describe('ItemsStore', () => {
  let items: ItemsStore;
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([apiErrorInterceptor, authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    items = TestBed.inject(ItemsStore);
    http = TestBed.inject(HttpTestingController);
    await signInAs(DANIYAR);
  });

  afterEach(() => http.verify());

  it('loads open items (Browse) and my posts after sign-in', async () => {
    await flushLists([apiItem({ number: 412, name: 'AirPods case' })], [apiItem({ number: 7 })]);

    expect(items.openItems().map((i) => [i.no, i.title])).toEqual([['0412', 'AirPods case']]);
    expect(items.myPosts().map((i) => i.no)).toEqual(['0007']);
    expect(items.loading()).toBe(false);
  });

  it('shows an error state when the API is down', async () => {
    TestBed.tick();
    (await nextRequest((r) => r.params.get('status') === '0')).error(new ProgressEvent('error'));
    (await nextRequest((r) => r.params.get('mine') === 'true')).flush({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 100,
    });
    await settle();

    expect(items.error()).toBe("Can't reach the server. Check your connection and try again.");
  });

  // US-02 scenario 1: the item appears at the top of Browse with the next Nº.
  it('posts an item and puts it first in Browse', async () => {
    await flushLists([apiItem({ number: 412 })]);

    const posting = items.post({
      title: ' AirPods Pro case ',
      category: 'Electronics',
      place: 'Main building',
      placeDetail: '210',
      held: 'With finder',
      foundAt: '2026-10-27T06:30:00.000Z',
      description: 'White',
      photos: [],
    });

    const req = await nextRequest((r) => r.method === 'POST' && r.url === '/api/items');
    expect(req.request.headers.get('X-Dev-User')).toBe(DANIYAR.email);
    expect(req.request.body).toEqual({
      name: 'AirPods Pro case',
      description: 'White',
      category: ApiItemCategory.Electronics,
      cabinet: 'Main building, 210',
      heldAt: 'With finder',
      foundAt: '2026-10-27T06:30:00.000Z',
    });
    req.flush(
      apiItem({
        number: 413,
        name: 'AirPods Pro case',
        category: ApiItemCategory.Electronics,
        cabinet: 'Main building, 210',
        userFoundId: DANIYAR.userId,
      }),
      { status: 201, statusText: 'Created' },
    );

    const { item } = await posting;
    expect(item.no).toBe('0413');
    expect(items.openItems()[0]).toMatchObject({
      no: '0413',
      place: 'Main building',
      placeDetail: '210',
    });
    expect(items.myPosts()[0].no).toBe('0413');
  });

  // US-02 scenario 2: the API rejects a future date with 400.
  it('passes server validation errors to the form', async () => {
    await flushLists([]);
    const posting = items.post({
      title: 'Keys',
      category: 'Keys',
      place: 'Dorm',
      held: 'With finder',
      foundAt: '2099-01-01T00:00:00.000Z',
      description: '',
      photos: [],
    });
    (await nextRequest((r) => r.method === 'POST')).flush(
      { title: 'One or more validation errors occurred.', errors: { FoundAt: ['In the future.'] } },
      { status: 400, statusText: 'Bad Request' },
    );

    const error = await posting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).fieldErrors['FoundAt']).toEqual(['In the future.']);
    expect(items.openItems()).toEqual([]);
  });

  it('marks my item returned with PATCH and removes it from Browse', async () => {
    const mine = apiItem({ number: 20, userFoundId: DANIYAR.userId });
    await flushLists([mine], [mine]);

    const marking = items.markReturned('0020');
    const req = await nextRequest((r) => r.method === 'PATCH');
    expect(req.request.url).toBe(`/api/items/${mine.id}/returned`);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await marking;

    expect(items.openItems()).toEqual([]);
    expect(items.byNo('0020')?.status).toBe('returned');
  });

  it("doesn't call the API to return someone else's item", async () => {
    await flushLists([
      apiItem({ number: 21, userFoundId: ARUZHAN.userId, status: ApiFoundItemStatus.Open }),
    ]);
    await items.markReturned('0021');
    http.expectNone((r) => r.method === 'PATCH');
  });

  it('loads an item by number for the detail page', async () => {
    await flushLists([]);
    const loading = items.load('0099');
    (await nextRequest((r) => r.url === '/api/items/99')).flush(apiItem({ number: 99 }));
    expect((await loading)?.no).toBe('0099');

    const missing = items.load('0404');
    (await nextRequest((r) => r.url === '/api/items/404')).flush(null, {
      status: 404,
      statusText: 'Not Found',
    });
    expect(await missing).toBeUndefined();
  });

  it('deletes my post everywhere', async () => {
    const mine = apiItem({ number: 30, userFoundId: DANIYAR.userId });
    await flushLists([mine], [mine]);

    const removing = items.remove('0030');
    const req = await nextRequest((r) => r.method === 'DELETE');
    expect(req.request.url).toBe(`/api/items/${mine.id}`);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await removing;

    expect(items.byNo('0030')).toBeUndefined();
    expect(items.openItems()).toEqual([]);
    expect(items.myPosts()).toEqual([]);
    expect(items.isGone(mine.id)).toBe(true);
  });

  it('checks many statuses with one request and drops deleted posts', async () => {
    await flushLists([]);
    const first = apiItem({ number: 50 });
    const second = apiItem({ number: 51 });
    for (const [no, body] of [
      ['50', first],
      ['51', second],
    ] as const) {
      const loading = items.load(no);
      (await nextRequest((r) => r.url === `/api/items/${no}`)).flush(body);
      await loading;
    }

    const checking = items.checkStatuses();
    const req = await nextRequest((r) => r.url === '/api/items/statuses');
    expect(req.request.body).toEqual({ ids: [second.id, first.id] });
    req.flush({
      items: [{ id: first.id, number: 50, status: 2, isAvailable: false }],
      missingIds: [second.id],
    });
    await checking;

    expect(items.byNo('0050')?.status).toBe('returned');
    expect(items.byNo('0051')).toBeUndefined();
  });

  it('holds back a repeated write after a 429 until the wait is over', async () => {
    await flushLists([]);
    const draft = {
      title: 'Keys',
      category: 'Keys',
      place: 'Dorm',
      placeDetail: '305',
      held: 'With finder',
      foundAt: '2026-10-27T06:30:00.000Z',
      description: '',
      photos: [],
    } as const;

    const first = items.post({ ...draft, photos: [] }).catch((e: unknown) => e as ApiError);
    (await nextRequest((r) => r.method === 'POST')).flush(
      { code: 'RATE_LIMIT_EXCEEDED', retryAfterSeconds: 47 },
      { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '47' } },
    );
    expect(((await first) as ApiError).retryAfter).toBe(47);

    const second = (await items
      .post({ ...draft, photos: [] })
      .catch((e: unknown) => e)) as ApiError;
    expect(second.status).toBe(429);
    http.expectNone((r) => r.method === 'POST');
  });

  it('keeps a deleted post gone when an older list arrives afterwards', async () => {
    const mine = apiItem({ number: 31, userFoundId: DANIYAR.userId });
    await flushLists([mine], [mine]);

    items.refresh(true);
    const oldOpen = await nextRequest(
      (r) => r.url === '/api/items' && !r.params.get('mine') && r.params.get('pageSize') !== '1',
    );
    const oldMine = await nextRequest((r) => r.params.get('mine') === 'true');

    const removing = items.remove('0031');
    // Already deleted elsewhere: the post still has to leave the screen.
    (await nextRequest((r) => r.method === 'DELETE')).flush(null, {
      status: 404,
      statusText: 'Not Found',
    });
    await removing;

    const page = { items: [mine], totalCount: 1, page: 1, pageSize: 20 };
    oldOpen.flush(page);
    oldMine.flush(page);
    await settle();

    expect(items.openItems()).toEqual([]);
    expect(items.myPosts()).toEqual([]);
    expect(items.byNo('0031')).toBeUndefined();
  });
});
