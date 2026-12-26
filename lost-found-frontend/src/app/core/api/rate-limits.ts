import { HttpRequest } from '@angular/common/http';
import { Injectable } from '@angular/core';

/** Remembers which kinds of writes the server asked us to stop sending, and until when. */
@Injectable({ providedIn: 'root' })
export class RateLimits {
  private readonly until = new Map<string, number>();

  block(req: HttpRequest<unknown>, seconds: number): void {
    if (req.method !== 'GET') this.until.set(key(req), Date.now() + seconds * 1000);
  }

  secondsLeft(req: HttpRequest<unknown>): number {
    const end = this.until.get(key(req));
    return end ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : 0;
  }
}

/** "POST /api/conversations/:id/messages": the server limits per action, not per object. */
function key(req: HttpRequest<unknown>): string {
  const path = req.url
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id')
    .replace(/\/searches\/[^/]+/, '/searches/:id');
  return `${req.method} ${path}`;
}
