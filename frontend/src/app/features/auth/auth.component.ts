// =============================================================================
// features/auth/auth.component.ts — Login & Register Components
// =============================================================================
import { Component, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule, Router } from '@angular/router';
import { AuthService, SectionAccessService, ToastService } from '../../core/services/services';
import { HairlineFigureComponent } from '../../shared/components/hairline-figure/hairline-figure.component';
import { MotionEnterDirective, MotionMagneticDirective, MotionStaggerDirective, shakeError } from '../../shared/animations';
import { evaluatePasswordStrength } from '../../shared/utils/password-strength.util';
import { resolveLandingUrl } from './landing-url';
import { PasswordStrengthComponent } from './password-strength.component';

@Component({
    selector: 'app-login',
    imports: [CommonModule, FormsModule, RouterModule, HairlineFigureComponent, MotionEnterDirective, MotionStaggerDirective, MotionMagneticDirective],
    animations: [shakeError],
    styleUrls: ['./auth.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
<div class="auth-page">
  <div class="auth-shell" [@shakeError]="shakeCount">
    <aside class="auth-showcase" aria-hidden="true">
      <div class="auth-showcase-copy">
        <h2>Flight-sim lab<br>operations, unified</h2>
        <p>Monitor test device readiness, shift scheduling, preventive maintenance, and spare inventory from one control room.</p>
      </div>
      <div class="auth-showcase-figure">
        <app-hairline-figure variant="hexapod-bay" tone="dark" [size]="200"></app-hairline-figure>
      </div>
      <div class="auth-cap-list" appMotionStagger=".auth-cap-pill" [motionStaggerStep]="50" [motionStaggerDelay]="120" [motionStaggerDistance]="8">
        <div class="auth-cap-pill">
          <span class="mat-i">flight_takeoff</span>
          <span>Live test devices &amp; 24h shift timeline</span>
        </div>
        <div class="auth-cap-pill">
          <span class="mat-i">build_circle</span>
          <span>Preventive &amp; EASA/FAA QTG tracking</span>
        </div>
        <div class="auth-cap-pill">
          <span class="mat-i">insights</span>
          <span>Device utilization &amp; cost analytics</span>
        </div>
      </div>
    </aside>

    <div class="auth-card" appMotionEnter="up" [motionDistance]="12" motionSpring="smooth">
      <div class="auth-header">
        <div class="auth-brand-icon">
          <span>dns</span>
        </div>
        <h1>Sign in to SMaRT</h1>
        <p>Enter your operator credentials</p>
      </div>

      @if (pendingNotice) {
        <div class="auth-forgot-notice" style="margin-bottom:14px">
          <span class="mat-ic">info</span>
          <span>
            Account created successfully. Your account is pending administrator activation before you can sign in.
          </span>
        </div>
      }

      <form (ngSubmit)="login()" novalidate>
        <div class="form-group">
          <label class="form-label">Email address</label>
          <input
            type="email"
            name="email"
            autocomplete="email"
            class="form-control auth-input"
            [attr.aria-invalid]="submitted && !email ? 'true' : null"
            [(ngModel)]="email"
            placeholder="your&#64;email.com" />
          </div>

          <div class="form-group">
            <label class="form-label auth-label-row">
              <span>Password</span>
              <button type="button" class="auth-forgot-btn" (click)="toggleForgotHelp()">
                Forgot password?
              </button>
            </label>
            <div class="auth-pw-wrap">
              <input
                [type]="showPwd ? 'text' : 'password'"
                name="password"
                autocomplete="current-password"
                class="form-control auth-input auth-input-pw"
                [attr.aria-invalid]="submitted && !password ? 'true' : null"
                [(ngModel)]="password"
                placeholder="••••••••" />
                <button
                  type="button"
                  class="auth-pw-eye"
                  (click)="showPwd = !showPwd"
                  aria-label="Toggle password visibility">
                  {{ showPwd ? 'visibility_off' : 'visibility' }}
                </button>
              </div>

              @if (showForgotHelp) {
                <div class="auth-forgot-notice">
                  <span class="mat-ic">info</span>
                  <span>
                    Self-service email reset is disabled on private deployments. Please contact your platform administrator to reset your credentials or use My Profile once signed in.
                  </span>
                </div>
              }
            </div>

            @if (error) {
              <div class="auth-error">
                <span>error</span>
                {{ error }}
              </div>
            }

            <button type="submit" class="btn btn-primary w-full auth-submit" [appMotionMagnetic]="0.16" [class.is-loading]="loading" [attr.aria-busy]="loading" [disabled]="loading">
              @if (loading) {
                <div class="spinner auth-spinner"></div>
              }
              {{ loading ? 'Signing in…' : 'Sign In' }}
            </button>
          </form>

          @if (registrationEnabled$ | async) {
            <p class="auth-footer">
              Don't have an account?
              <a routerLink="/auth/register">Create account</a>
            </p>
          }
        </div>
      </div>
    </div>
`
})
export class LoginComponent {
  email = '';
  password = '';
  error = '';
  loading = false;
  submitted = false;
  showPwd = false;
  showForgotHelp = false;
  pendingNotice = false;
  shakeCount = 0;
  readonly registrationEnabled$ = this.auth.isRegistrationEnabled();

  constructor(
    private auth: AuthService,
    private sectionAccess: SectionAccessService,
    private route: ActivatedRoute,
    private router: Router
  ) {
    this.pendingNotice = this.route.snapshot.queryParamMap.get('pending') === '1';
  }

  toggleForgotHelp(): void {
    this.showForgotHelp = !this.showForgotHelp;
  }

  login(): void {
    this.submitted = true;
    if (!this.email || !this.password) {
      this.error = 'Please fill in all fields';
      this.shakeCount++;
      return;
    }
    this.loading = true;
    this.error = '';
    this.auth.login({ email: this.email, password: this.password }).subscribe({
      next: (res) => {
        const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
        if (res.data.user.must_change_password) {
          this.loading = false;
          this.router.navigate(['/auth/change-password'], { queryParams: { returnUrl } });
          return;
        }
        resolveLandingUrl(this.sectionAccess, returnUrl).subscribe((url) => {
          this.loading = false;
          this.router.navigateByUrl(url).catch(() => {
            this.error = 'Login succeeded but navigation failed. Reload the page.';
          });
        });
      },
      error: (err) => {
        this.loading = false;
        const validationMessage = Array.isArray(err?.error?.errors) && err.error.errors.length
          ? String(err.error.errors[0].message || '')
          : '';
        this.error = validationMessage || err?.error?.message || 'Invalid email or password';
        this.shakeCount++;
      }
    });
  }
}

// =============================================================================
// RegisterComponent
// =============================================================================
@Component({
    selector: 'app-register',
    imports: [CommonModule, FormsModule, RouterModule, HairlineFigureComponent, MotionEnterDirective, MotionStaggerDirective, MotionMagneticDirective, PasswordStrengthComponent],
    animations: [shakeError],
    styleUrls: ['./auth.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
<div class="auth-page">
  <div class="auth-shell auth-shell-wide" [@shakeError]="shakeCount">
    <aside class="auth-showcase" aria-hidden="true">
      <div class="auth-showcase-copy">
        <h2>Built for flight-sim<br>engineering</h2>
        <p>Create your operator account to request workspace access and collaborate across shifts, tasks, and documentation.</p>
      </div>
      <div class="auth-showcase-figure">
        <app-hairline-figure variant="hexapod-bay" tone="dark" [size]="200"></app-hairline-figure>
      </div>
      <div class="auth-cap-list" appMotionStagger=".auth-cap-pill" [motionStaggerStep]="50" [motionStaggerDelay]="120" [motionStaggerDistance]="8">
        <div class="auth-cap-pill">
          <span class="mat-i">schedule</span>
          <span>Synced roster &amp; shift logs</span>
        </div>
        <div class="auth-cap-pill">
          <span class="mat-i">inventory_2</span>
          <span>Stock trace &amp; spares reorder</span>
        </div>
        <div class="auth-cap-pill">
          <span class="mat-i">menu_book</span>
          <span>Runbooks, LOTO &amp; technical wiki</span>
        </div>
      </div>
    </aside>

    <div class="auth-card auth-card-wide" appMotionEnter="up" [motionDistance]="12" motionSpring="smooth">
      <div class="auth-header">
        <div class="auth-brand-icon">
          <span>dns</span>
        </div>
        <h1>Create your account</h1>
        <p>Request access to SMaRT Platform</p>
      </div>

      <form (ngSubmit)="register()" novalidate>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">First Name *</label>
            <input class="form-control" name="first_name" autocomplete="given-name" [attr.aria-invalid]="submitted && !form.first_name ? 'true' : null" [(ngModel)]="form.first_name" placeholder="First name" />
          </div>
          <div class="form-group">
            <label class="form-label">Last Name *</label>
            <input class="form-control" name="last_name" autocomplete="family-name" [attr.aria-invalid]="submitted && !form.last_name ? 'true' : null" [(ngModel)]="form.last_name" placeholder="Last name" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Username *</label>
          <input class="form-control" name="username" autocomplete="username" [attr.aria-invalid]="submitted && !form.username ? 'true' : null" [(ngModel)]="form.username" placeholder="Username" />
        </div>

        <div class="form-group">
          <label class="form-label">Email address *</label>
          <input type="email" class="form-control" name="email" autocomplete="email" [attr.aria-invalid]="submitted && !form.email ? 'true' : null" [(ngModel)]="form.email" placeholder="name&#64;facility.org" />
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Department</label>
            <input class="form-control" name="department" autocomplete="organization" [(ngModel)]="form.department" placeholder="IT / DevOps" />
          </div>
          <div class="form-group">
            <label class="form-label">Job Title</label>
            <input class="form-control" name="job_title" autocomplete="organization-title" [(ngModel)]="form.job_title" placeholder="Sr. Engineer" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Password *</label>
          <div class="auth-pw-wrap">
            <input
              [type]="showPwd ? 'text' : 'password'"
              name="password"
              autocomplete="new-password"
              class="form-control auth-input auth-input-pw"
              [(ngModel)]="form.password"
              placeholder="Min. 8 characters" />
              <button
                type="button"
                class="auth-pw-eye"
                (click)="showPwd = !showPwd"
                aria-label="Toggle password visibility">
                {{ showPwd ? 'visibility_off' : 'visibility' }}
              </button>
            </div>

            <app-password-strength [password]="form.password"></app-password-strength>
          </div>

          @if (error) {
            <div class="auth-error">
              <span>error</span>
              {{ error }}
            </div>
          }

          <button type="submit" class="btn btn-primary w-full auth-submit" [appMotionMagnetic]="0.16" [class.is-loading]="loading" [attr.aria-busy]="loading" [disabled]="loading">
            @if (loading) {
              <div class="spinner auth-spinner"></div>
            }
            {{ loading ? 'Creating account…' : 'Create Account' }}
          </button>
        </form>

        <p class="auth-footer">
          Already have an account?
          <a routerLink="/auth/login">Sign in</a>
        </p>
      </div>
    </div>
  </div>
`
})
export class RegisterComponent {
  form = { first_name: '', last_name: '', username: '', email: '', password: '', department: '', job_title: '' };
  error = '';
  loading = false;
  submitted = false;
  showPwd = false;
  shakeCount = 0;

  constructor(
    private auth: AuthService,
    private sectionAccess: SectionAccessService,
    private toast: ToastService,
    private router: Router
  ) {}

  register(): void {
    this.submitted = true;
    const { first_name, last_name, username, email, password } = this.form;
    if (!first_name || !last_name || !username || !email || !password) {
      this.error = 'Please fill in all required fields';
      this.shakeCount++;
      return;
    }
    if (!evaluatePasswordStrength(password).valid) {
      this.error = 'Password must have at least 8 characters with uppercase, lowercase, and a number';
      this.shakeCount++;
      return;
    }

    this.loading = true;
    this.error = '';
    this.auth.register(this.form).subscribe({
      next: (res) => {
        if (res?.data?.pending_activation) {
          this.loading = false;
          this.error = '';
          this.toast.info(res?.message || 'Account created and pending administrator activation.');
          this.router.navigate(['/auth/login'], { queryParams: { pending: '1' } });
          return;
        }
        this.sectionAccess.refresh().subscribe({
          next: (sections) => {
            this.loading = false;
            const target = this.sectionAccess.getFirstVisiblePath(sections);
            this.router.navigateByUrl(target).catch(() => {
              this.error = 'Account created but navigation failed. Reload the page.';
            });
          },
          error: () => {
            this.loading = false;
            this.router.navigate(['/profile']).catch(() => {
              this.error = 'Account created but navigation failed. Reload the page.';
            });
          }
        });
      },
      error: (err) => {
        this.loading = false;
        const validationMessage = Array.isArray(err?.error?.errors) && err.error.errors.length
          ? String(err.error.errors[0].message || '')
          : '';
        this.error = validationMessage || err?.error?.message || 'Registration failed';
        this.shakeCount++;
      }
    });
  }
}
