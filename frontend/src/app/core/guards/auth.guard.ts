import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

/** The change-password page needs a session, but not a password that is already changed. */
export const signedInGuard: CanActivateFn = () =>
  inject(AuthService).isAuthenticated || inject(Router).createUrlTree(['/auth/login']);

export const authGuard: CanActivateFn = (_route, state) => {
  const auth   = inject(AuthService);
  const router = inject(Router);
  if (auth.isAuthenticated) {
    return !auth.currentUser?.must_change_password
      || router.createUrlTree(['/auth/change-password'], { queryParams: { returnUrl: state.url } });
  }
  const returnUrl = state.url && state.url !== '/auth/login' ? state.url : undefined;
  return router.createUrlTree(['/auth/login'], returnUrl ? { queryParams: { returnUrl } } : undefined);
};
