import { Injectable, signal } from '@angular/core';
import { isEmbedded } from '../teams/teams-host';

export type NotificationState = NotificationPermission | 'unsupported';

export interface SystemNotification {
  title: string;
  body: string;
  tag: string;
  /** Page to open when it is clicked. */
  link: string;
}

const WORKER_URL = '/notifications-sw.js';
/** How long a first-time registration may take before falling back to a page notification. */
const ACTIVATE_MS = 4_000;

/**
 * System notifications while the site is open in some tab (there is no push server).
 *
 * Shown through a service worker when possible: Android Chrome refuses `new Notification()`.
 */
@Injectable({ providedIn: 'root' })
export class BrowserNotifications {
  /** What the browser currently allows. Shown in Settings. */
  readonly state = signal<NotificationState>(currentState());
  private worker: Promise<ServiceWorkerRegistration | null> | null = null;

  constructor() {
    if (this.state() === 'granted') void this.register();
  }

  /** Permission can change in the browser's own site settings at any time. */
  refreshState(): void {
    this.state.set(currentState());
  }

  /** Ask once. Must be called from a click, or some browsers ignore it. */
  async enable(): Promise<NotificationState> {
    if (currentState() === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        /* the state below says what happened */
      }
    }
    this.refreshState();
    if (this.state() === 'granted') await this.register();
    return this.state();
  }

  /** Resolves to false if nothing could be shown. */
  async show({ title, body, tag, link }: SystemNotification): Promise<boolean> {
    this.refreshState();
    if (this.state() !== 'granted') return false;

    const options: NotificationOptions = { body, tag, icon: '/favicon.svg', data: { link } };
    try {
      const registration = await this.activeRegistration();
      if (registration) {
        await registration.showNotification(title, options);
        return true;
      }
    } catch {
      /* fall back to the page notification */
    }
    try {
      const note = new Notification(title, options);
      note.onclick = () => {
        window.focus();
        window.location.assign(link);
      };
      return true;
    } catch {
      return false;
    }
  }

  /** Right after the first registration the worker is still installing: wait for it. */
  private async activeRegistration(): Promise<ServiceWorkerRegistration | null> {
    const registration = await this.register();
    if (!registration || registration.active) return registration;
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ACTIVATE_MS)),
    ]);
  }

  private register(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return Promise.resolve(null);
    this.worker ??= navigator.serviceWorker.register(WORKER_URL).catch(() => {
      this.worker = null; // try again next time
      return null;
    });
    return this.worker;
  }
}

function currentState(): NotificationState {
  if (typeof Notification === 'undefined' || isEmbedded()) return 'unsupported';
  return Notification.permission;
}
