import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { authInterceptor } from '../interceptors/auth.interceptor';
import { AuthService } from './auth.service';
import { SectionAccessService } from './section-access.service';
import { SocketService } from './socket.service';
import { UiCustomizationService } from './ui-customization.service';

const OLD = { access: 'old-access', refresh: 'old-refresh' };
const NEW = { access: 'new-access', refresh: 'new-refresh' };
const user = (id: number) => ({ id, username: `user${id}`, role: { name: 'tech' } });

function store(tokens: { access: string; refresh: string }): void {
  localStorage.setItem('access_token', tokens.access);
  localStorage.setItem('refresh_token', tokens.refresh);
}

/** Lets pending promises settle (the refresh runs inside an async function). */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('session handling', () => {
  let http: HttpClient;
  let server: HttpTestingController;
  let auth: AuthService;
  let visited: unknown[][];

  beforeEach(() => {
    localStorage.clear();
    store(OLD);
    localStorage.setItem('user', JSON.stringify(user(1)));
    visited = [];
    const idle = { reset: () => {}, disconnect: () => {}, reconnectWithFreshToken: () => {} };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: Router, useValue: { navigate: (commands: unknown[]) => { visited.push(commands); } } },
        { provide: SectionAccessService, useValue: idle },
        { provide: UiCustomizationService, useValue: idle },
        { provide: SocketService, useValue: idle }
      ]
    });
    http = TestBed.inject(HttpClient);
    server = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => server.verify());

  const unauthorized = { status: 401, statusText: 'Unauthorized' };
  const refreshRequest = () => server.expectOne((r) => r.url.endsWith('/auth/refresh'));
  const isSignedIn = () => auth.currentUser !== null && visited.length === 0;

  function get(url: string): { status?: number; body?: unknown } {
    const outcome: { status?: number; body?: unknown } = {};
    http.get(url).subscribe({
      next: (body) => { outcome.status = 200; outcome.body = body; },
      error: (err) => { outcome.status = err.status; }
    });
    return outcome;
  }

  it('refreshes once for several expired requests and repeats them all', async () => {
    const first = get('/api/a');
    const second = get('/api/b');
    server.expectOne('/api/a').flush(null, unauthorized);
    server.expectOne('/api/b').flush(null, unauthorized);

    refreshRequest().flush({ data: { access_token: NEW.access, refresh_token: NEW.refresh } });
    await settle();

    const retried = [server.expectOne('/api/a'), server.expectOne('/api/b')];
    retried.forEach((r) => {
      expect(r.request.headers.get('Authorization')).toBe(`Bearer ${NEW.access}`);
      r.flush('ok');
    });
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(localStorage.getItem('refresh_token')).toBe(NEW.refresh);
  });

  it('uses the token another tab has already refreshed, without refreshing again', async () => {
    const outcome = get('/api/a');
    store(NEW);
    server.expectOne('/api/a').flush(null, unauthorized);
    await settle();

    const retried = server.expectOne('/api/a');
    expect(retried.request.headers.get('Authorization')).toBe(`Bearer ${NEW.access}`);
    retried.flush('ok');
    expect(outcome.status).toBe(200);
    expect(isSignedIn()).toBe(true);
  });

  it('stays signed in when another tab wins the refresh race', async () => {
    const outcome = get('/api/a');
    server.expectOne('/api/a').flush(null, unauthorized);
    const refresh = refreshRequest();
    store(NEW);
    refresh.flush(null, unauthorized);
    await settle();

    server.expectOne('/api/a').flush('ok');
    expect(outcome.status).toBe(200);
    expect(isSignedIn()).toBe(true);
    expect(localStorage.getItem('access_token')).toBe(NEW.access);
  });

  it.each([429, 500, 503])('stays signed in when the refresh fails with %i', async (status) => {
    const outcome = get('/api/a');
    server.expectOne('/api/a').flush(null, unauthorized);
    refreshRequest().flush(null, { status, statusText: 'Temporary failure' });
    await settle();

    expect(outcome.status).toBe(401);
    expect(isSignedIn()).toBe(true);
    expect(localStorage.getItem('refresh_token')).toBe(OLD.refresh);
  });

  it('stays signed in when the repeated request fails for another reason', async () => {
    const outcome = get('/api/a');
    server.expectOne('/api/a').flush(null, unauthorized);
    refreshRequest().flush({ data: { access_token: NEW.access, refresh_token: NEW.refresh } });
    await settle();

    server.expectOne('/api/a').flush(null, { status: 404, statusText: 'Not Found' });
    expect(outcome.status).toBe(404);
    expect(isSignedIn()).toBe(true);
  });

  it('signs out when the server refuses the session', async () => {
    get('/api/a');
    server.expectOne('/api/a').flush(null, unauthorized);
    refreshRequest().flush(null, unauthorized);
    await settle();

    server.expectOne((r) => r.url.endsWith('/auth/logout')).flush({});
    expect(auth.currentUser).toBeNull();
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(visited).toEqual([['/auth/login']]);
  });

  it('does not bring back a session that was signed out during the refresh', async () => {
    get('/api/a');
    server.expectOne('/api/a').flush(null, unauthorized);
    const refresh = refreshRequest();
    auth.logout();
    server.expectOne((r) => r.url.endsWith('/auth/logout')).flush({});
    refresh.flush({ data: { access_token: NEW.access, refresh_token: NEW.refresh } });
    await settle();
    server.match((r) => r.url.endsWith('/auth/logout')).forEach((r) => r.flush({}));

    expect(localStorage.getItem('access_token')).toBeNull();
  });

  it('follows a sign-out made in another tab', () => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: 'access_token', newValue: null }));
    expect(auth.currentUser).toBeNull();
    expect(visited).toEqual([['/auth/login']]);
  });

  it('ignores token refreshes made in another tab', () => {
    store(NEW);
    window.dispatchEvent(new StorageEvent('storage', { key: 'access_token', newValue: NEW.access }));
    expect(isSignedIn()).toBe(true);
  });
});
