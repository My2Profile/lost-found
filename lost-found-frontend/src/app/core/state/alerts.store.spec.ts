import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DANIYAR, nextRequest, settle, signInAs } from '../../../testing/api-fakes';
import { ApiAlertsResponse } from '../api/alerts-api.service';
import { apiErrorInterceptor } from '../api/api-error.interceptor';
import { ApiItemCategory } from '../api/api.types';
import { authInterceptor } from '../auth/auth.interceptor';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../ui/toast.service';
import { AlertsStore } from './alerts.store';

// AlertsStore against a faked /api/alerts: searches and notifications come from the server,
// so they are the same on every device.

const NOTIFICATION_ID = '33333333-3333-4333-8333-333333333333';

function snapshot(overrides: Partial<ApiAlertsResponse> = {}): ApiAlertsResponse {
  return {
    searches: [
      {
        id: 's1',
        name: 'Airpods',
        category: ApiItemCategory.Electronics,
        places: ['Main building, 210'],
        query: 'airpods',
        browserNotifications: true,
        enabled: true,
        newMatches: 1,
      },
    ],
    notifications: [
      {
        id: NOTIFICATION_ID,
        searchId: 's1',
        searchName: 'Airpods',
        itemNumber: 412,
        itemName: 'AirPods case',
        cabinet: 'Main building, 210',
        createdAt: new Date().toISOString(),
        browserNotifications: true,
        read: false,
      },
    ],
    unreadCount: 1,
    ...overrides,
  };
}

describe('AlertsStore', () => {
  let alerts: AlertsStore;
  let http: HttpTestingController;

  async function flushAlerts(body: ApiAlertsResponse = snapshot()): Promise<void> {
    TestBed.tick();
    (await nextRequest((r) => r.method === 'GET' && r.url === '/api/alerts')).flush(body);
    await settle();
  }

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
    alerts = TestBed.inject(AlertsStore);
    http = TestBed.inject(HttpTestingController);
    await signInAs(DANIYAR);
  });

  afterEach(() => http.verify());

  it('loads saved searches and notifications from the server after sign-in', async () => {
    await flushAlerts();

    expect(alerts.searches()).toEqual([
      expect.objectContaining({
        id: 's1',
        category: 'Electronics',
        places: ['Main building, 210'],
        query: 'airpods',
        channel: 'BROWSER',
        on: true,
        newMatches: 1,
      }),
    ]);
    expect(alerts.notifications()[0]).toMatchObject({
      title: 'New match for “Airpods”: AirPods case',
      sub: 'Main building, 210',
      link: '/item/0412',
      read: false,
    });
    expect(alerts.unreadCount()).toBe(1);
  });

  it('saves a new search with PUT, in the API format', async () => {
    await flushAlerts(snapshot({ searches: [], notifications: [], unreadCount: 0 }));

    alerts.toggleSaved({ category: 'Keys', places: ['Dorm'], query: ' red ' }, 'IN-APP');
    expect(alerts.searches().length).toBe(1);

    const req = await nextRequest((r) => r.method === 'PUT');
    expect(req.request.url).toMatch(/^\/api\/alerts\/searches\/s[a-z0-9]+$/);
    expect(req.request.body).toEqual({
      name: 'Red',
      category: ApiItemCategory.Keys,
      places: ['Dorm'],
      query: 'red',
      browserNotifications: false,
      enabled: true,
    });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
  });

  it('removes a saved search with DELETE when toggled again', async () => {
    await flushAlerts();

    alerts.toggleSaved({
      category: 'Electronics',
      places: ['Main building, 210'],
      query: 'AirPods',
    });
    expect(alerts.searches()).toEqual([]);

    const req = await nextRequest((r) => r.method === 'DELETE');
    expect(req.request.url).toBe('/api/alerts/searches/s1');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
  });

  it('switches a search off and changes its channel with PATCH', async () => {
    await flushAlerts();

    alerts.setOn('s1', false);
    const off = await nextRequest((r) => r.method === 'PATCH');
    expect(off.request.body).toEqual({ enabled: false });
    off.flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    alerts.setChannel('s1', 'IN-APP');
    const channel = await nextRequest((r) => r.method === 'PATCH');
    expect(channel.request.body).toEqual({ browserNotifications: false });
    channel.flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(alerts.searches()[0]).toMatchObject({ on: false, channel: 'IN-APP' });
  });

  it('marks a notification read on the server', async () => {
    await flushAlerts();

    alerts.markRead(alerts.notifications()[0]);
    expect(alerts.unreadCount()).toBe(0);

    const req = await nextRequest((r) => r.method === 'PATCH');
    expect(req.request.url).toBe(`/api/alerts/notifications/${NOTIFICATION_ID}/read`);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
  });

  it('reloads the server state when a change fails', async () => {
    await flushAlerts();

    alerts.remove('s1');
    (await nextRequest((r) => r.method === 'DELETE')).flush(null, {
      status: 500,
      statusText: 'Server Error',
    });
    (await nextRequest((r) => r.method === 'GET' && r.url === '/api/alerts')).flush(snapshot());
    await settle();

    expect(alerts.searches().map((s) => s.id)).toEqual(['s1']);
  });

  it('says why a rejected search disappeared, also after the list reloads', async () => {
    await flushAlerts(snapshot({ searches: [], notifications: [], unreadCount: 0 }));
    alerts.toggleSaved({ category: 'All', places: ['Library'] });
    const put = await nextRequest((r) => r.method === 'PUT');
    put.flush(
      { errors: { Places: ['Select a valid building or building and room.'] } },
      { status: 400, statusText: 'Bad Request' },
    );
    await flushAlerts(snapshot({ searches: [], notifications: [], unreadCount: 0 }));

    expect(alerts.searches()).toEqual([]);
    expect(
      TestBed.inject(ToastService)
        .toasts()
        .map((t) => t.text),
    ).toEqual(['Could not save the change. Select a valid building or building and room.']);
  });

  it('keeps saved searches after signing out and back in', async () => {
    await flushAlerts(snapshot({ searches: [], notifications: [], unreadCount: 0 }));

    alerts.toggleSaved({ category: 'Keys', places: ['Dorm'], query: 'red' }, 'IN-APP');
    const put = await nextRequest((r) => r.method === 'PUT');
    const saved = put.request.body as Record<string, unknown>;
    put.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    const id = put.request.url.split('/').pop()!;

    // Sign out: nothing of the old session stays on screen.
    await TestBed.inject(AuthService).signOut();
    TestBed.tick();
    expect(alerts.searches()).toEqual([]);
    expect(alerts.loaded()).toBe(false);

    // Sign in again: the server's copy comes back.
    await signInAs(DANIYAR);
    await flushAlerts(
      snapshot({
        searches: [{ id, ...saved, newMatches: 0 } as ApiAlertsResponse['searches'][number]],
        notifications: [],
        unreadCount: 0,
      }),
    );

    expect(alerts.loaded()).toBe(true);
    expect(alerts.searches()).toEqual([
      expect.objectContaining({ id, name: 'Red', category: 'Keys', places: ['Dorm'] }),
    ]);
  });

  it('does not lose a search that is still being saved when a refresh answers', async () => {
    await flushAlerts(snapshot({ searches: [], notifications: [], unreadCount: 0 }));

    alerts.toggleSaved({ category: 'Keys', places: ['Dorm'], query: 'red' }, 'IN-APP');
    const put = await nextRequest((r) => r.method === 'PUT');

    // The 30 s poll runs while the PUT is on its way and gets an answer without the new search.
    const polling = alerts.refresh();
    (await nextRequest((r) => r.method === 'GET' && r.url === '/api/alerts')).flush(
      snapshot({ searches: [], notifications: [], unreadCount: 0 }),
    );
    await polling;
    expect(alerts.searches().map((s) => s.name)).toEqual(['Red']); // still there

    // Once the PUT is done the store asks again and gets the saved search.
    put.flush(null, { status: 204, statusText: 'No Content' });
    const id = put.request.url.split('/').pop()!;
    await flushAlerts(
      snapshot({
        searches: [
          {
            id,
            name: 'Red',
            category: ApiItemCategory.Keys,
            places: ['Dorm'],
            query: 'red',
            browserNotifications: false,
            enabled: true,
            newMatches: 0,
          },
        ],
        notifications: [],
        unreadCount: 0,
      }),
    );
    expect(alerts.searches().map((s) => s.id)).toEqual([id]);
  });

  it('says "not loaded" until the server answers, and tries again after a failed load', async () => {
    TestBed.tick();
    expect(alerts.loaded()).toBe(false);

    (await nextRequest((r) => r.method === 'GET' && r.url === '/api/alerts')).flush(null, {
      status: 500,
      statusText: 'Server Error',
    });
    await settle();
    expect(alerts.loaded()).toBe(false);
    expect(alerts.error()).toBeTruthy();

    // The store retries by itself after 2 s (real wait: the timer starts inside the store).
    await new Promise((r) => setTimeout(r, 2_100));
    (await nextRequest((r) => r.method === 'GET' && r.url === '/api/alerts')).flush(snapshot());
    await settle();

    expect(alerts.loaded()).toBe(true);
    expect(alerts.error()).toBeNull();
    expect(alerts.searches().length).toBe(1);
  });

  it('asks the server how many searches a draft matches', async () => {
    await flushAlerts();

    const counting = alerts.countMatches({
      title: 'AirPods case',
      description: '',
      category: 'Electronics',
      place: 'Main building',
      placeDetail: '210',
    });
    const req = await nextRequest((r) => r.method === 'POST');
    expect(req.request.url).toBe('/api/alerts/match-count');
    expect(req.request.body).toEqual({
      name: 'AirPods case',
      description: '',
      category: ApiItemCategory.Electronics,
      cabinet: 'Main building, 210',
    });
    req.flush({ count: 2 });
    expect(await counting).toBe(2);
  });

  it("shows the server's unread total and marks returned items", async () => {
    const body = snapshot({ unreadCount: 15, hasMore: true });
    body.notifications[0] = { ...body.notifications[0], isAvailable: false, itemStatus: 2 };
    await flushAlerts(body);

    expect(alerts.unreadCount()).toBe(15);
    expect(alerts.hasMore()).toBe(true);
    expect(alerts.notifications()[0].unavailable).toBe('returned');

    const more = alerts.loadMore();
    const req = await nextRequest((r) => r.url === '/api/alerts' && r.params.get('page') === '2');
    req.flush(snapshot({ notifications: [], unreadCount: 15, hasMore: false }));
    await more;
    expect(alerts.hasMore()).toBe(false);
  });

  it('pops up what arrived while the site was closed, once per browser', async () => {
    const toasts = TestBed.inject(ToastService);
    await flushAlerts(); // first load with an unread notification nobody announced yet
    expect(toasts.toasts()).toHaveLength(1);
    expect(localStorage.getItem(`lf.announced.${DANIYAR.userId}`)).toContain(NOTIFICATION_ID);
  });

  it('does not repeat a notification announced before the page was reloaded', async () => {
    localStorage.setItem(`lf.announced.${DANIYAR.userId}`, JSON.stringify([NOTIFICATION_ID]));
    await flushAlerts();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(0);
  });

  it('clears the menu badge when the matching search is opened', async () => {
    await flushAlerts();
    expect(alerts.unreadCount()).toBe(1);

    alerts.clearMatches('s1');

    expect(alerts.unreadCount()).toBe(0);
    expect(alerts.notifications()[0].read).toBe(true);
    (await nextRequest((r) => r.url === `/api/alerts/notifications/${NOTIFICATION_ID}/read`)).flush(
      null,
    );
    (await nextRequest((r) => r.url === '/api/alerts/searches/s1/seen')).flush(null);
    await settle();
  });

  it('clears the "new" count of a search once its notification is read', async () => {
    await flushAlerts();

    alerts.markRead(alerts.notifications()[0]);

    expect(alerts.searches()[0].newMatches).toBe(0);
    (await nextRequest((r) => r.url === `/api/alerts/notifications/${NOTIFICATION_ID}/read`)).flush(
      null,
    );
    (await nextRequest((r) => r.url === '/api/alerts/searches/s1/seen')).flush(null);
    await settle();
  });
});
