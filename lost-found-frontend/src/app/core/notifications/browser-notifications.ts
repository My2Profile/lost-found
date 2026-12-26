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
      const registration = await this.register();
      if (registration?.active) {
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

  private register(): Promise<ServiceWorkerRegistration | null> {
    this.worker ??=
      typeof navigator !== 'undefined' && navigator.serviceWorker
        ? navigator.serviceWorker.register(WORKER_URL).catch(() => null)
        : Promise.resolve(null);
    return this.worker;
  }
}

function currentState(): NotificationState {
  if (typeof Notification === 'undefined' || isEmbedded()) return 'unsupported';
  return Notification.permission;
}
