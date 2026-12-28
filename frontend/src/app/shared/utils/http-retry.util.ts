import { HttpErrorResponse } from '@angular/common/http';
import { MonoTypeOperatorFunction, throwError, timer } from 'rxjs';
import { retry } from 'rxjs/operators';

/**
 * Retries transient network/timeout/5xx HTTP failures with linear backoff.
 * A 429 is not retried: asking again at once only keeps the user over the limit.
 */
export function retryTransientHttp<T>(maxRetries = 2, baseDelayMs = 600): MonoTypeOperatorFunction<T> {
  return retry({
    count: maxRetries,
    delay: (err: any, retryCount: number) => {
      const isTimeout = err?.name === 'TimeoutError';
      const isTransientHttp = err instanceof HttpErrorResponse
        && (err.status === 0 || err.status === 408 || err.status >= 500);
      if (isTimeout || isTransientHttp) {
        return timer(baseDelayMs * retryCount);
      }
      return throwError(() => err);
    }
  });
}
