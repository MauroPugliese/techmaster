import { Injectable, Injector, OnDestroy } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { BehaviorSubject, Observable, catchError, defer, finalize, firstValueFrom, map, of, shareReplay, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { User, AuthTokens, LoginPayload, RegisterPayload, ApiResponse } from '../models/interfaces';
import { SectionAccessService } from './section-access.service';
import { UiCustomizationService } from './ui-customization.service';
import { SocketService } from './socket.service';
import { withCrossTabLock } from '../../shared/utils/cross-tab-lock.util';

/** The session was closed or expired: the user has to sign in again. */
export class SessionEndedError extends Error {
  constructor() {
    super('Session ended');
    this.name = 'SessionEndedError';
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService implements OnDestroy {
  private readonly API = `${environment.apiUrl}/auth`;
  private currentUserSubject = new BehaviorSubject<User | null>(this.loadUser());
  currentUser$ = this.currentUserSubject.asObservable();
  private refreshInFlight$: Observable<string> | null = null;
  private readonly onStorage = (event: StorageEvent) => this.syncWithOtherTabs(event);

  constructor(
    private http: HttpClient,
    private router: Router,
    private injector: Injector
  ) {
    window.addEventListener('storage', this.onStorage);
  }

  ngOnDestroy(): void {
    window.removeEventListener('storage', this.onStorage);
  }

  get currentUser(): User | null { return this.currentUserSubject.value; }
  get isAuthenticated(): boolean  { return !!this.getAccessToken(); }
  get isAdmin(): boolean          { return this.hasRole('admin'); }
  get canManage(): boolean        { return this.hasRole('admin', 'manager'); }
  get canWrite(): boolean         { return this.hasRole('admin', 'manager', 'tech'); }
  get isViewer(): boolean         { return this.currentUser?.role?.name === 'viewer'; }

  login(payload: LoginPayload): Observable<ApiResponse<{ user: User } & AuthTokens>> {
    return this.http.post<any>(`${this.API}/login`, payload).pipe(
      tap(res => { this.storeSession(res.data.user, res.data.access_token, res.data.refresh_token); })
    );
  }

  register(payload: RegisterPayload): Observable<any> {
    return this.http.post<any>(`${this.API}/register`, payload).pipe(
      tap(res => {
        if (res?.data?.access_token && res?.data?.refresh_token && res?.data?.user) {
          this.storeSession(res.data.user, res.data.access_token, res.data.refresh_token);
        }
      })
    );
  }

  /** Emits false when self-registration is off or the server cannot tell. */
  isRegistrationEnabled(): Observable<boolean> {
    return this.http.get<any>(`${this.API}/config`).pipe(
      map(res => Boolean(res?.data?.registration_enabled)),
      catchError(() => of(false))
    );
  }

  changePassword(current_password: string, new_password: string): Observable<any> {
    return this.saveProfile({ current_password, new_password });
  }

  /** The server refuses every request until the password is changed. */
  requirePasswordChange(): void {
    if (!this.currentUser || this.currentUser.must_change_password) return;
    this.setUser({ ...this.currentUser, must_change_password: true });
    this.router.navigate(['/auth/change-password']);
  }

  /**
   * Emits a valid access token to use instead of `staleToken`.
   * All tabs share one stored session, so only one of them refreshes it and
   * the others pick up the result.
   */
  refreshToken(staleToken: string | null = this.getAccessToken()): Observable<string> {
    if (!this.refreshInFlight$) {
      this.refreshInFlight$ = defer(() =>
        withCrossTabLock('smart-session-refresh', () => this.renewSession(staleToken))
      ).pipe(
        tap(() => this.injector.get(SocketService).reconnectWithFreshToken()),
        finalize(() => { this.refreshInFlight$ = null; }),
        shareReplay(1)
      );
    }
    return this.refreshInFlight$;
  }

  private async renewSession(staleToken: string | null): Promise<string> {
    const renewedElsewhere = () => {
      const current = this.getAccessToken();
      return current && current !== staleToken ? current : null;
    };

    const alreadyRenewed = renewedElsewhere();
    if (alreadyRenewed) return alreadyRenewed;

    const refresh = localStorage.getItem('refresh_token');
    if (!refresh) throw new SessionEndedError();

    try {
      const res = await firstValueFrom(this.http.post<any>(`${this.API}/refresh`, { refresh_token: refresh }));
      // Signed out, or renewed by another tab, while the request was in flight
      if (localStorage.getItem('refresh_token') !== refresh) {
        const current = renewedElsewhere();
        if (!current) throw new SessionEndedError();
        return current;
      }
      localStorage.setItem('access_token', res.data.access_token);
      localStorage.setItem('refresh_token', res.data.refresh_token);
      return res.data.access_token;
    } catch (err) {
      const current = renewedElsewhere();
      if (current) return current;
      // Only an explicit refusal ends the session, not a network or server failure
      if (err instanceof HttpErrorResponse && (err.status === 401 || err.status === 403)) {
        throw new SessionEndedError();
      }
      throw err;
    }
  }

  logout(): void {
    const refreshToken = localStorage.getItem('refresh_token');
    this.http.post(`${this.API}/logout`, { refresh_token: refreshToken }).subscribe({ error: () => {} });
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('user');
    this.leaveSession();
  }

  private leaveSession(): void {
    this.injector.get(SectionAccessService).reset();
    this.injector.get(UiCustomizationService).reset();
    this.injector.get(SocketService).disconnect();
    this.currentUserSubject.next(null);
    this.router.navigate(['/auth/login']);
  }

  /** `storage` events only fire in the tabs that did not make the change. */
  private syncWithOtherTabs(event: StorageEvent): void {
    const cleared = event.key === null || (event.key === 'access_token' && !event.newValue);
    if (cleared && !this.getAccessToken()) {
      if (this.currentUser) this.leaveSession();
      return;
    }
    if (event.key !== 'user' || !event.newValue) return;

    const previous = this.currentUser;
    const user = this.loadUser();
    if (previous && user && previous.id !== user.id) {
      // Another account signed in: nothing loaded for the previous one may stay on screen
      window.location.reload();
      return;
    }
    this.currentUserSubject.next(user);
  }

  updateProfile(data: Partial<User>): Observable<any> {
    return this.saveProfile(data);
  }

  private saveProfile(data: object): Observable<any> {
    return this.http.put<any>(`${this.API}/profile`, data).pipe(
      tap(res => this.setUser({ ...this.currentUser, ...res.data }))
    );
  }

  private setUser(user: User): void {
    localStorage.setItem('user', JSON.stringify(user));
    this.currentUserSubject.next(user);
  }

  getAccessToken(): string | null { return localStorage.getItem('access_token'); }

  hasRole(...roles: string[]): boolean {
    return roles.includes(this.currentUser?.role?.name || '');
  }

  private storeSession(user: User, access: string, refresh: string): void {
    this.injector.get(SectionAccessService).reset();
    this.injector.get(UiCustomizationService).reset();
    localStorage.setItem('access_token', access);
    localStorage.setItem('refresh_token', refresh);
    this.setUser(user);
  }

  private loadUser(): User | null {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); }
    catch { return null; }
  }
}
