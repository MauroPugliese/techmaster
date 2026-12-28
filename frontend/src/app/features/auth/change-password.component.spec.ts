import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { AuthService, SectionAccessService, ToastService } from '../../core/services/services';
import { ChangePasswordComponent } from './change-password.component';

describe('ChangePasswordComponent', () => {
  let page: ChangePasswordComponent;
  let sent: string[][];
  let opened: string[];

  beforeEach(() => {
    sent = [];
    opened = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { changePassword: (a: string, b: string) => { sent.push([a, b]); return of({}); } } },
        { provide: SectionAccessService, useValue: { refresh: () => of([]), getFirstVisiblePath: () => '/dashboard' } },
        { provide: ToastService, useValue: { success: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: new Map([['returnUrl', '//evil.example']]) } } },
        { provide: Router, useValue: { navigateByUrl: (url: string) => opened.push(url) } }
      ]
    });
    page = TestBed.createComponent(ChangePasswordComponent).componentInstance;
  });

  const submit = (current: string, next: string, confirm = next) => {
    Object.assign(page, { current, next, confirm });
    page.save();
  };

  it('refuses weak, unchanged or mistyped passwords without calling the server', () => {
    submit('Admin@1234', 'short');
    expect(page.error).toContain('at least 8 characters');
    submit('Admin@1234', 'Admin@1234');
    expect(page.error).toContain('different');
    submit('Admin@1234', 'Changed@5678', 'Changed@5679');
    expect(page.error).toContain('do not match');
    expect(sent).toEqual([]);
  });

  it('saves the password and opens the app, never an external address', () => {
    submit('Admin@1234', 'Changed@5678');
    expect(sent).toEqual([['Admin@1234', 'Changed@5678']]);
    expect(opened).toEqual(['/dashboard']);
  });
});
