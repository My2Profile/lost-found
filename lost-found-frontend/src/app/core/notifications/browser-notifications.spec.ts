import { TestBed } from '@angular/core/testing';
import { BrowserNotifications } from './browser-notifications';

function fakeNotification(permission: NotificationPermission) {
  const shown: string[] = [];
  class Fake {
    static permission = permission;
    static requestPermission = async () => (Fake.permission = 'granted');
    constructor(title: string) {
      shown.push(title);
    }
  }
  vi.stubGlobal('Notification', Fake);
  return shown;
}

const NOTE = { title: 'New match', body: 'Library', tag: 't', link: '/alerts' };

describe('BrowserNotifications', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for permission and then shows notifications', async () => {
    const shown = fakeNotification('default');
    const service = TestBed.inject(BrowserNotifications);

    expect(await service.show(NOTE)).toBe(false);
    expect(await service.enable()).toBe('granted');
    expect(await service.show(NOTE)).toBe(true);
    expect(shown).toEqual(['New match']);
  });

  it('shows nothing when the user blocked notifications', async () => {
    const shown = fakeNotification('denied');
    const service = TestBed.inject(BrowserNotifications);

    expect(await service.enable()).toBe('denied');
    expect(await service.show(NOTE)).toBe(false);
    expect(shown).toEqual([]);
  });

  it('says "unsupported" where the browser has no notifications', () => {
    vi.stubGlobal('Notification', undefined);
    expect(TestBed.inject(BrowserNotifications).state()).toBe('unsupported');
  });

  it('waits for a new service worker, and tries again after a failed registration', async () => {
    fakeNotification('granted');
    const shown: string[] = [];
    const active = {
      active: {},
      showNotification: async (title: string) => void shown.push(title),
    };
    const register = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ active: null });
    vi.stubGlobal('navigator', {
      serviceWorker: { register, ready: Promise.resolve(active) },
    });

    const service = TestBed.inject(BrowserNotifications); // registers at once: that one fails
    await new Promise((r) => setTimeout(r));
    expect(await service.show(NOTE)).toBe(true);
    expect(register).toHaveBeenCalledTimes(2);
    expect(shown).toEqual(['New match']);
  });
});
