import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DANIYAR, nextRequest, settle, signInAs } from '../../../testing/api-fakes';
import { apiErrorInterceptor } from '../api/api-error.interceptor';
import { authInterceptor } from '../auth/auth.interceptor';
import { AuthService } from '../auth/auth.service';
import { SavedSearch } from '../models/models';
import { ToastService } from '../ui/toast.service';
import { AlertsStore } from './alerts.store';
import { ExistingMatches } from './existing-matches';

describe('ExistingMatches', () => {
  let http: HttpTestingController;
  let existing: ExistingMatches;
  let me: string;

  const search: SavedSearch = {
    id: 's1',
    userId: '',
    name: 'Key',
    category: 'All',
    places: [],
    query: 'key',
    channel: 'IN-APP',
    on: true,
    newMatches: 0,
  };

  const post = (number: number, userFoundId: string) => ({
    id: `item-${number}`,
    number,
    userFoundId,
    finderName: 'Someone',
    name: `keys ${number}`,
    description: null,
    category: 4,
    cabinet: 'Main building, 210',
    heldAt: 'Security desk',
    foundAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    status: 0,
    photoUrl: null,
  });

  async function answerItems(...items: unknown[]): Promise<void> {
    const request = await nextRequest((r) => r.method === 'GET' && r.url === '/api/items');
    expect(request.request.params.get('q')).toBe('key');
    expect(request.request.params.get('period')).toBe('Last30Days');
    request.flush({ items, totalCount: items.length, page: 1, pageSize: 100 });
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
    http = TestBed.inject(HttpTestingController);
    await signInAs(DANIYAR);
    me = TestBed.inject(AuthService).currentUser()!.id;
    existing = TestBed.inject(ExistingMatches);
  });

  it('counts other people’s posts apart from your own', async () => {
    const done = existing.refresh([search]);
    await answerItems(post(1, me), post(2, 'somebody-else'));
    await done;
    expect(existing.counts().get('s1')).toEqual({ others: 1, own: 1 });
  });

  it('announces existing matches once, when the search is saved', async () => {
    const toasts = TestBed.inject(ToastService);
    const alerts = TestBed.inject(AlertsStore);
    TestBed.tick(); // the store's first run for this user
    alerts.justSaved.set(search);
    TestBed.tick();
    await answerItems(post(2, 'somebody-else'));
    const about = toasts.toasts().filter((t) => t.text.includes('already matches'));
    expect(about).toHaveLength(1);
    expect(about[0].link).toContain('q=key');

    const again = existing.refresh([search]);
    await answerItems(post(2, 'somebody-else'));
    await again;
    expect(toasts.toasts().filter((t) => t.text.includes('already matches'))).toHaveLength(1);
  });

  it('does not search the whole campus for a building that no longer exists', async () => {
    await existing.refresh([{ ...search, places: ['Library'] }]);
    http.expectNone((r) => r.url === '/api/items');
    expect(existing.counts().size).toBe(0);
  });
});
