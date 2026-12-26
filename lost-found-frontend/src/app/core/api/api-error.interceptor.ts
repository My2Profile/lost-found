import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ToastService } from '../ui/toast.service';
import { ApiProblemDetails } from './api.types';
import { RateLimits } from './rate-limits';

/** A normalized error the UI can show without knowing about HTTP. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Field name -> messages, from ASP.NET ValidationProblem(). */
    readonly fieldErrors: Record<string, string[]> = {},
    /** Business error code, e.g. "ITEM_RETURNED". */
    readonly code?: string,
    /** Seconds to wait (429). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

/** The API's own messages are partly Russian or technical: show ours. */
const CODE_MESSAGES: Record<string, string> = {
  ITEM_RETURNED: 'This item was already returned.',
  ITEM_DELETED: 'This post was deleted.',
  ITEM_UNAVAILABLE: 'This post is no longer active.',
  ITEM_NOT_OPEN: 'Only active posts can be changed.',
};

export const tooMany = (seconds: number) =>
  `Too many requests. Please try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;

function messageFor(status: number, problem: ApiProblemDetails): string {
  if (problem.code && CODE_MESSAGES[problem.code]) return CODE_MESSAGES[problem.code];
  switch (status) {
    case 0:
      return "Can't reach the server. Check your connection and try again.";
    case 401:
      return 'Please sign in again.';
    case 403:
      return "You don't have permission to do that.";
    case 404:
      return "This isn't available any more.";
    case 409:
      return "That didn't work because something changed. Refresh and try again.";
    case 500:
      return 'Server error. Please try again.';
    case 502:
    case 503:
    case 504:
      return 'The server is temporarily unavailable. Please try again.';
    default:
      return problem.title ?? 'Something went wrong. Please try again.';
  }
}

/** The background match count on the Post form must not pop up messages while typing. */
const isSilent = (req: HttpRequest<unknown>) => req.url.endsWith('/match-count');

/**
 * Functional HTTP interceptor: every request made through HttpClient passes
 * through here. This one turns any failure into an ApiError, and after a 429 holds back
 * further writes of the same kind until the server's wait is over.
 *
 * Interceptors are where companies put cross-cutting HTTP concerns: auth
 * headers (MSAL adds the Bearer token this way), error handling, retries,
 * logging, loading indicators.
 */
export const apiErrorInterceptor: HttpInterceptorFn = (req, next) => {
  const limits = inject(RateLimits);
  const toasts = inject(ToastService);
  const announce = (seconds: number) => {
    if (!isSilent(req)) toasts.countdown(seconds, tooMany);
  };

  const wait = limits.secondsLeft(req);
  if (wait > 0) {
    announce(wait);
    return throwError(() => new ApiError(429, tooMany(wait), {}, 'RATE_LIMIT_EXCEEDED', wait));
  }

  return next(req).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse)) return throwError(() => error);

      const problem = (
        error.error && typeof error.error === 'object' ? error.error : {}
      ) as ApiProblemDetails;

      if (error.status === 429) {
        const seconds = Math.max(
          1,
          Number(error.headers.get('Retry-After')) || problem.retryAfterSeconds || 60,
        );
        limits.block(req, seconds);
        announce(seconds);
        return throwError(
          () => new ApiError(429, tooMany(seconds), {}, 'RATE_LIMIT_EXCEEDED', seconds),
        );
      }

      return throwError(
        () =>
          new ApiError(
            error.status,
            messageFor(error.status, problem),
            problem.errors,
            problem.code,
          ),
      );
    }),
  );
};
