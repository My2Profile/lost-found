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
import { apiErrorInterceptor } from '../../core/api/api-error.interceptor';
import { authInterceptor } from '../../core/auth/auth.interceptor';
import { ChatPage } from './chat-page';

const CONV = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('ChatPage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([apiErrorInterceptor, authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
  });

  it('asks for the post of the chat once, not over and over', async () => {
    const item = apiItem({ userFoundId: DANIYAR.userId });
    await signInAs(ARUZHAN);
    const page = TestBed.createComponent(ChatPage);
    page.componentRef.setInput('id', CONV);
    await flushLists([item]);

    (await nextRequest((r) => r.url === '/api/conversations')).flush({
      items: [
        {
          id: CONV,
          foundItemId: item.id,
          otherUserId: DANIYAR.userId,
          createdAt: '2026-11-17T10:00:00.000Z',
          otherUserName: DANIYAR.name,
          unreadCount: 0,
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 100,
    });

    const http = TestBed.inject(HttpTestingController);
    let asked = 0;
    for (let round = 0; round < 8; round++) {
      TestBed.tick();
      await settle();
      for (const request of http.match((r) => r.url === `/api/items/${item.number}`)) {
        asked++;
        request.flush({ ...item }); // a fresh object each time, like the server
      }
    }
    expect(asked).toBe(1);
  });
});
