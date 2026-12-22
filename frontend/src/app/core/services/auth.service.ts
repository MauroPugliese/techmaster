import { Injectable, Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { BehaviorSubject, Observable, finalize, shareReplay, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { User, AuthTokens, LoginPayload, RegisterPayload, ApiResponse } from '../models/interfaces';
import { SectionAccessService } from './section-access.service';
import { UiCustomizationService } from './ui-customization.service';
import { SocketService } from './socket.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly API = `${environment.apiUrl}/auth`;
  private currentUserSubject = new BehaviorSubject<User | null>(this.loadUser());
  currentUser$ = this.currentUserSubject.asObservable();
  private refreshInFlight$: Observable<any> | null = null;

  constructor(
    private http: HttpClient,
    private router: Router,
    private injector: Injector
  ) {}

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

  refreshToken(): Observable<any> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }
    const refresh = localStorage.getItem('refresh_token');
    this.refreshInFlight$ = this.http.post<any>(`${this.API}/refresh`, { refresh_token: refresh }).pipe(
      tap(res => {
        if (res?.data?.access_token) {
          localStorage.setItem('access_token', res.data.access_token);
        }
        if (res?.data?.refresh_token) {
          localStorage.setItem('refresh_token', res.data.refresh_token);
        }
        this.injector.get(SocketService).reconnectWithFreshToken();
      }),
      finalize(() => {
        this.refreshInFlight$ = null;
      }),
      shareReplay(1)
    );
    return this.refreshInFlight$;
  }

  logout(): void {
    const refreshToken = localStorage.getItem('refresh_token');
    this.http.post(`${this.API}/logout`, { refresh_token: refreshToken }).subscribe({ error: () => {} });
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('user');
    this.injector.get(SectionAccessService).reset();
    this.injector.get(UiCustomizationService).reset();
    this.injector.get(SocketService).disconnect();
    this.currentUserSubject.next(null);
    this.router.navigate(['/auth/login']);
  }

  updateProfile(data: Partial<User>): Observable<any> {
    return this.http.put<any>(`${this.API}/profile`, data).pipe(
      tap(res => {
        const updated = { ...this.currentUser, ...res.data };
        this.currentUserSubject.next(updated as User);
        localStorage.setItem('user', JSON.stringify(updated));
      })
    );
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
    localStorage.setItem('user', JSON.stringify(user));
    this.currentUserSubject.next(user);
  }

  private loadUser(): User | null {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); }
    catch { return null; }
  }
}
