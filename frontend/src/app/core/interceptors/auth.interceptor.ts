import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService, SessionEndedError } from '../services/auth.service';

const CREDENTIAL_ENDPOINT = /\/auth\/(login|register|refresh|logout)\b/;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.getAccessToken();
  const send = (accessToken: string | null) =>
    next(accessToken ? req.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` } }) : req);

  if (CREDENTIAL_ENDPOINT.test(req.url)) return send(token);

  return send(token).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status === 403 && err.error?.code === 'PASSWORD_CHANGE_REQUIRED') auth.requirePasswordChange();
      if (err.status !== 401) return throwError(() => err);

      return auth.refreshToken(token).pipe(
        catchError((refreshErr) => {
          if (refreshErr instanceof SessionEndedError) auth.logout();
          return throwError(() => err);
        }),
        // Outside the catchError above: a failure of the repeated request is
        // an ordinary error, not a reason to sign the user out
        switchMap((freshToken) => send(freshToken))
      );
    })
  );
};
