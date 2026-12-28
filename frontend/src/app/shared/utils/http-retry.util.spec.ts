import { HttpErrorResponse } from '@angular/common/http';
import { defer, lastValueFrom, throwError } from 'rxjs';
import { retryTransientHttp } from './http-retry.util';

async function attemptsFor(status: number): Promise<number> {
  let attempts = 0;
  const request = defer(() => {
    attempts += 1;
    return throwError(() => new HttpErrorResponse({ status }));
  });
  await lastValueFrom(request.pipe(retryTransientHttp(2, 1))).catch(() => {});
  return attempts;
}

describe('retryTransientHttp', () => {
  it.each([0, 408, 500, 503])('retries status %i', async (status) => {
    expect(await attemptsFor(status)).toBe(3);
  });

  it.each([400, 403, 404, 429])('does not retry status %i', async (status) => {
    expect(await attemptsFor(status)).toBe(1);
  });
});
