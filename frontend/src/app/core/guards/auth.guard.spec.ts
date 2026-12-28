import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { authGuard } from './auth.guard';

function openPage(session: { isAuthenticated: boolean; currentUser?: unknown }, url: string): string | boolean {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: session }] });
  const result = TestBed.runInInjectionContext(() => authGuard({} as any, { url } as any));
  return result === true ? true : TestBed.inject(Router).serializeUrl(result as any);
}

describe('authGuard', () => {
  it('opens the page for a signed-in user', () => {
    expect(openPage({ isAuthenticated: true, currentUser: { id: 1 } }, '/tasks')).toBe(true);
  });

  it('asks to sign in and remembers the page', () => {
    expect(openPage({ isAuthenticated: false }, '/tasks')).toBe('/auth/login?returnUrl=%2Ftasks');
  });

  it('asks to replace the default password first', () => {
    expect(openPage({ isAuthenticated: true, currentUser: { id: 1, must_change_password: true } }, '/tasks'))
      .toBe('/auth/change-password?returnUrl=%2Ftasks');
  });
});
