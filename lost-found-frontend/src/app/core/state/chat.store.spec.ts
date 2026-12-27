import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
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
import { apiErrorInterceptor } from '../api/api-error.interceptor';
import { ApiChatMessage } from '../api/chat-api.service';
import { authInterceptor } from '../auth/auth.interceptor';
import { ChatStore, mergeMessages } from './chat.store';

const CONV = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function apiMessage(n: number, from: string, overrides: Partial<ApiChatMessage> = {}) {
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`,
    conversationId: CONV,
    senderUserId: from,
    clientMessageId: `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, '0')}`,
    text: `message ${n}`,
    createdAt: new Date(Date.UTC(2026, 10, 17, 10, n)).toISOString(),
    ...overrides,
  };
}

describe('mergeMessages', () => {
  it('dedupes by id, replaces the local draft and keeps time order', () => {
    const draft = {
      clientId: 'x',
      from: 'me',
      text: 'hi',
      at: '2026-11-17T10:05:00.000Z',
      pending: true,
    };
    const older = { id: '1', from: 'them', text: 'a', at: '2026-11-17T10:01:00.000Z' };
    const merged = mergeMessages(
      [older, draft],
      [{ id: '2', clientId: 'x', from: 'me', text: 'hi', at: '2026-11-17T10:05:01.000Z' }, older],
    );
    expect(merged.map((m) => m.id)).toEqual(['1', '2']);
    expect(merged.some((m) => m.pending)).toBe(false);
  });
});

describe('ChatStore', () => {
  let chat: ChatStore;
  const item = apiItem({ userFoundId: DANIYAR.userId });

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
    chat = TestBed.inject(ChatStore);
    await signInAs(ARUZHAN);
    await flushLists([item]);

    (await nextRequest((r) => r.url === '/api/conversations' && r.method === 'GET')).flush({
      items: [
        {
          id: CONV,
          foundItemId: item.id,
          otherUserId: DANIYAR.userId,
          createdAt: '2026-11-17T10:00:00.000Z',
          otherUserName: DANIYAR.name,
          unreadCount: 1,
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 100,
    });
    (await nextRequest((r) => r.url === `/api/conversations/${CONV}/messages`)).flush({
      items: [apiMessage(2, DANIYAR.userId), apiMessage(1, ARUZHAN.userId)],
      nextBefore: null,
    });
    await settle();
  });

  it('shows the conversation from the API with its item, other person and unread count', () => {
    const [thread] = chat.threads();
    expect(thread.id).toBe(CONV);
    expect(thread.itemNo).toBe(String(item.number).padStart(4, '0'));
    expect(thread.otherName).toBe(DANIYAR.name);
    expect(thread.messages.map((m) => m.text)).toEqual(['message 1', 'message 2']);
    expect(chat.unreadCount()).toBe(1);
  });

  it('marks incoming messages read by message id', async () => {
    chat.markRead(CONV);
    const req = await nextRequest((r) => r.url === `/api/conversations/${CONV}/read`);
    expect(req.request.body).toEqual({ messageIds: [apiMessage(2, DANIYAR.userId).id] });
    req.flush(null);
    expect(chat.unreadCount()).toBe(0);
  });

  it('sends with a clientMessageId and replaces the draft with the saved message', async () => {
    const sending = chat.send(CONV, '  Is it blue?  ');
    const req = await nextRequest(
      (r) => r.url === `/api/conversations/${CONV}/messages` && r.method === 'POST',
    );
    expect(req.request.body.text).toBe('Is it blue?');
    expect(req.request.body.clientMessageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(chat.byId(CONV)?.messages.at(-1)?.pending).toBe(true);

    req.flush(
      apiMessage(3, ARUZHAN.userId, {
        text: 'Is it blue?',
        clientMessageId: req.request.body.clientMessageId,
      }),
    );
    await sending;
    const messages = chat.byId(CONV)!.messages;
    expect(messages).toHaveLength(3);
    expect(messages.at(-1)?.text).toBe('Is it blue?');
    expect(messages.at(-1)?.pending).toBeFalsy();
  });

  it('marks a message failed when the API rejects it', async () => {
    const sending = chat.send(CONV, 'hello');
    (
      await nextRequest(
        (r) => r.url === `/api/conversations/${CONV}/messages` && r.method === 'POST',
      )
    ).flush({ title: 'Conflict' }, { status: 409, statusText: 'Conflict' });
    await sending;
    expect(chat.byId(CONV)?.messages.at(-1)).toMatchObject({ text: 'hello', failed: true });
  });

  it('closes the chat when the server says the item was returned', async () => {
    const sending = chat.send(CONV, 'hello');
    (
      await nextRequest(
        (r) => r.url === `/api/conversations/${CONV}/messages` && r.method === 'POST',
      )
    ).flush({ code: 'ITEM_RETURNED' }, { status: 409, statusText: 'Conflict' });
    await sending;
    expect(chat.byId(CONV)?.closed).toBe('ITEM_RETURNED');
  });

  it('deletes a chat from my list and puts it back if the API fails', async () => {
    const removing = chat.remove(CONV);
    expect(chat.threads()).toHaveLength(0);
    (
      await nextRequest((r) => r.url === `/api/conversations/${CONV}` && r.method === 'DELETE')
    ).flush({ title: 'boom' }, { status: 500, statusText: 'Server Error' });
    await expect(removing).rejects.toBeTruthy();
    expect(chat.threads()).toHaveLength(1);

    const again = chat.remove(CONV);
    (
      await nextRequest((r) => r.url === `/api/conversations/${CONV}` && r.method === 'DELETE')
    ).flush(null, { status: 204, statusText: 'No Content' });
    await again;
    expect(chat.threads()).toHaveLength(0);
  });

  const posted = () =>
    nextRequest((r) => r.url === `/api/conversations/${CONV}/messages` && r.method === 'POST');

  it('retries a failed message with the same clientMessageId', async () => {
    const sending = chat.send(CONV, 'hello');
    const first = await posted();
    const clientId = first.request.body.clientMessageId;
    first.flush({ title: 'Bad request' }, { status: 400, statusText: 'Bad Request' });
    await sending;

    const retrying = chat.retry(CONV, clientId);
    const second = await posted();
    expect(second.request.body).toEqual({ clientMessageId: clientId, text: 'hello' });
    second.flush(apiMessage(3, ARUZHAN.userId, { text: 'hello', clientMessageId: clientId }));
    await retrying;

    const messages = chat.byId(CONV)!.messages;
    expect(messages).toHaveLength(3);
    expect(messages.at(-1)?.failed).toBeFalsy();
  });

  it('offers no earlier messages when the history is complete', () => {
    expect(chat.byId(CONV)?.olderCursor).toBeNull();
  });
});

describe('ChatStore with a long history', () => {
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

  it('loads every page of chats and pages back through earlier messages', async () => {
    const chat = TestBed.inject(ChatStore);
    const item = apiItem({ userFoundId: DANIYAR.userId });
    await signInAs(ARUZHAN);
    await flushLists([item]);

    const row = (id: string) => ({
      id,
      foundItemId: item.id,
      otherUserId: DANIYAR.userId,
      createdAt: '2026-11-17T10:00:00.000Z',
      otherUserName: DANIYAR.name,
      unreadCount: 0,
    });
    const list = () => nextRequest((r) => r.url === '/api/conversations' && r.method === 'GET');
    (await list()).flush({ items: [row(CONV)], totalCount: 2, page: 1, pageSize: 100 });
    const second = await list();
    expect(second.request.params.get('page')).toBe('2');
    second.flush({ items: [row('other')], totalCount: 2, page: 2, pageSize: 100 });

    const history = (id: string) =>
      nextRequest((r) => r.url === `/api/conversations/${id}/messages`);
    (await history(CONV)).flush({ items: [apiMessage(9, DANIYAR.userId)], nextBefore: 'm9' });
    (await history('other')).flush({ items: [], nextBefore: null });
    await settle();
    expect(chat.threads()).toHaveLength(2);
    expect(chat.byId(CONV)?.olderCursor).toBe('m9');

    const loading = chat.loadOlder(CONV);
    const older = await history(CONV);
    expect(older.request.params.get('before')).toBe('m9');
    older.flush({ items: [apiMessage(8, ARUZHAN.userId)], nextBefore: null });
    await loading;

    expect(chat.byId(CONV)?.messages.map((m) => m.text)).toEqual(['message 8', 'message 9']);
    expect(chat.byId(CONV)?.olderCursor).toBeNull();
  });
});
