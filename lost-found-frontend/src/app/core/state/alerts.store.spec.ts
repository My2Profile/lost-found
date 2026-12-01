import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DANIYAR, nextRequest, settle, signInAs } from '../../../testing/api-fakes';
import { apiErrorInterceptor } from '../api/api-error.interceptor';
import { ApiAlertsResponse, ApiItemCategory } from '../api/api.types';
import { authInterceptor } from '../auth/auth.interceptor';
import { AlertsStore } from './alerts.store';

// AlertsStore against a faked API: saved searches and notifications now live on the server.

const SEARCH = {
  id: 's1',
  name: 'My AirPods',
  category: ApiItemCategory.Electronics,
  places: ['Dorms'],
  query: 'airpods',
  browserNotifications: true,
  enabled: true,
  newMatches: 2,
};

const NOTIFICATION = {
  id: '33333333-3333-4333-8333-333333333333',
  searchName: 'My AirPods',
  itemNumber: 413,
  itemName: 'AirPods case',
  cabinet: 'Dorms · block A',
  createdAt: '2026-12-02T10:00:00Z',
  browserNotifications: false,
  read: false,
};

const RESPONSE: ApiAlertsResponse = {
  searches: [SEARCH],
  notifications: [NOTIFICATION],
  unreadCount: 1,
};

describe('AlertsStore', () => {
  let alerts: AlertsStore;
  let http: HttpTestingController;

  const isList = (r: { method: string; url: string }) =>
    r.method === 'GET' && r.url === '/api/alerts';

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
    TestBed.tick(); // run the store's "user changed -> load" effect
    (await nextRequest(isList)).flush(RESPONSE);
    await settle();
  });

  afterEach(() => http.verify());

  it('loads saved searches and notifications after sign-in', () => {
    expect(alerts.searches()).toEqual([
      {
        id: 's1',
        name: 'My AirPods',
        category: 'Electronics',
        places: ['Dorms'],
        query: 'airpods',
        browserNotifications: true,
        on: true,
        newMatches: 2,
      },
    ]);
    expect(alerts.notifications()[0]).toMatchObject({
      title: 'New match for “My AirPods”: AirPods case',
      sub: 'Dorms · block A',
      link: '/item/0413',
      read: false,
    });
    expect(alerts.unreadCount()).toBe(1);
  });

  it('saves a new search with PUT and shows it at once', async () => {
    const saving = alerts.toggleSaved({ category: 'Keys', places: [], query: ' bike ' });
    expect(alerts.searches()).toHaveLength(2);

    const req = await nextRequest((r) => r.method === 'PUT');
    expect(req.request.url).toMatch(/^\/api\/alerts\/searches\/s[a-z0-9]+$/);
    expect(req.request.body).toEqual({
      name: 'Bike',
      category: ApiItemCategory.Keys,
      places: [],
      query: 'bike',
      browserNotifications: true,
      enabled: true,
    });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await saving;
    expect(alerts.error()).toBeNull();
  });

  it('removes a saved search that is already saved', async () => {
    const removing = alerts.toggleSaved({
      category: 'Electronics',
      places: ['Dorms'],
      query: 'airpods',
    });
    expect(alerts.searches()).toEqual([]);

    const req = await nextRequest((r) => r.method === 'DELETE');
    expect(req.request.url).toBe('/api/alerts/searches/s1');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await removing;
  });

  it('shows the server message and restores the list when a save is refused', async () => {
    const saving = alerts.toggleSaved({ category: 'All', places: ['Library'], query: undefined });
    (await nextRequest((r) => r.method === 'PUT')).flush(
      {
        title: 'One or more validation errors occurred.',
        errors: { Places: ['Select a campus place.'] },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    (await nextRequest(isList)).flush(RESPONSE);
    await saving;

    expect(alerts.error()).toBe('Select a campus place.');
    expect(alerts.searches().map((s) => s.id)).toEqual(['s1']);
  });

  it('switches a search off and changes its browser notifications with PATCH', async () => {
    const off = alerts.setOn('s1', false);
    expect(alerts.searches()[0].on).toBe(false);
    const req = await nextRequest((r) => r.method === 'PATCH');
    expect(req.request.url).toBe('/api/alerts/searches/s1');
    expect(req.request.body).toEqual({ enabled: false });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await off;

    const browser = alerts.setBrowserNotifications('s1', false);
    const second = await nextRequest((r) => r.method === 'PATCH');
    expect(second.request.body).toEqual({ browserNotifications: false });
    second.flush(null, { status: 204, statusText: 'No Content' });
    await browser;
  });

  it('marks a notification and then all notifications as read', async () => {
    const reading = alerts.markRead(alerts.notifications()[0]);
    expect(alerts.unreadCount()).toBe(0);
    const req = await nextRequest((r) => r.method === 'PATCH');
    expect(req.request.url).toBe(`/api/alerts/notifications/${NOTIFICATION.id}/read`);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await reading;

    const all = alerts.markAllRead();
    const allReq = await nextRequest((r) => r.method === 'PATCH');
    expect(allReq.request.url).toBe('/api/alerts/notifications/read');
    allReq.flush(null, { status: 204, statusText: 'No Content' });
    await all;
  });

  it('clears the "new matches" counter of an opened search', async () => {
    const opening = alerts.clearMatches('s1');
    expect(alerts.searches()[0].newMatches).toBe(0);
    const req = await nextRequest((r) => r.method === 'PATCH');
    expect(req.request.url).toBe('/api/alerts/searches/s1/seen');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await opening;
  });
});
