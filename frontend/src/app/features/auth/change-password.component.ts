import { ChangeDetectionStrategy, ChangeDetectorRef, Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize, switchMap } from 'rxjs/operators';
import { AuthService, SectionAccessService, ToastService } from '../../core/services/services';
import { evaluatePasswordStrength } from '../../shared/utils/password-strength.util';
import { PasswordStrengthComponent } from './password-strength.component';
import { resolveLandingUrl } from './landing-url';

/** Shown instead of the app while the account still uses the default password. */
@Component({
  selector: 'app-change-password',
  standalone: true,
  imports: [CommonModule, FormsModule, PasswordStrengthComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./auth.component.scss'],
  template: `
<div class="auth-page">
  <div class="auth-shell auth-shell-single">
  <div class="auth-card">
    <div class="auth-header">
      <div class="auth-brand-icon"><span>lock_reset</span></div>
      <h1>Choose a new password</h1>
      <p>This account still uses the default password. Change it to continue.</p>
    </div>

    <form (ngSubmit)="save()" novalidate>
      <div class="form-group">
        <label class="form-label" for="current-password">Current password</label>
        <input id="current-password" type="password" name="current" autocomplete="current-password"
               class="form-control auth-input" [(ngModel)]="current" />
      </div>
      <div class="form-group">
        <label class="form-label" for="new-password">New password</label>
        <input id="new-password" type="password" name="next" autocomplete="new-password"
               class="form-control auth-input" [(ngModel)]="next" placeholder="Min. 8 characters" />
        <app-password-strength [password]="next"></app-password-strength>
      </div>
      <div class="form-group">
        <label class="form-label" for="confirm-password">Repeat the new password</label>
        <input id="confirm-password" type="password" name="confirm" autocomplete="new-password"
               class="form-control auth-input" [(ngModel)]="confirm" />
      </div>

      <div class="auth-error" *ngIf="error" role="alert"><span>error</span> {{ error }}</div>

      <button type="submit" class="btn btn-primary w-full auth-submit" [disabled]="saving" [attr.aria-busy]="saving">
        {{ saving ? 'Saving…' : 'Save and continue' }}
      </button>
    </form>

    <p class="auth-footer"><button type="button" class="auth-forgot-btn" (click)="signOut()">Sign out</button></p>
  </div>
  </div>
</div>
  `
})
export class ChangePasswordComponent {
  current = '';
  next = '';
  confirm = '';
  error = '';
  saving = false;

  constructor(
    private auth: AuthService,
    private sectionAccess: SectionAccessService,
    private toast: ToastService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  private validate(): string {
    if (!this.current) return 'Enter your current password';
    if (!evaluatePasswordStrength(this.next).valid) {
      return 'The new password needs at least 8 characters with uppercase, lowercase and a number';
    }
    if (this.next === this.current) return 'The new password must be different from the current one';
    if (this.next !== this.confirm) return 'The two new passwords do not match';
    return '';
  }

  save(): void {
    this.error = this.validate();
    if (this.error || this.saving) return;

    this.saving = true;
    this.auth.changePassword(this.current, this.next).pipe(
      switchMap(() => resolveLandingUrl(this.sectionAccess, this.route.snapshot.queryParamMap.get('returnUrl'))),
      finalize(() => { this.saving = false; this.cdr.markForCheck(); })
    ).subscribe({
      next: (url) => {
        this.toast.success('Password updated.');
        this.router.navigateByUrl(url);
      },
      error: (err) => {
        this.error = err?.error?.errors?.[0]?.message || err?.error?.message || 'Unable to update the password';
      }
    });
  }

  signOut(): void {
    this.auth.logout();
  }
}
