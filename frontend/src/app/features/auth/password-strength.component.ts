import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PasswordStrengthResult, evaluatePasswordStrength } from '../../shared/utils/password-strength.util';

const TONES = ['neutral', 'danger', 'warning', 'info', 'success'];

@Component({
  selector: 'app-password-strength',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./password-strength.component.scss'],
  template: `
<div class="reg-strength-wrap" *ngIf="hasPassword">
  <div class="reg-bars">
    <span class="reg-bar" *ngFor="let step of [1, 2, 3, 4]" [class.filled]="strength.score >= step" [ngClass]="tone"></span>
  </div>
  <span class="reg-strength-text" [ngClass]="tone">{{ strength.label }}</span>
</div>

<div class="reg-checks">
  <span class="reg-check" *ngFor="let rule of rules" [class.met]="rule.met">
    <span>{{ rule.met ? 'check_circle' : 'radio_button_unchecked' }}</span> {{ rule.label }}
  </span>
</div>
  `
})
export class PasswordStrengthComponent {
  strength: PasswordStrengthResult = evaluatePasswordStrength('');
  hasPassword = false;

  @Input() set password(value: string) {
    this.hasPassword = Boolean(value);
    this.strength = evaluatePasswordStrength(value);
  }

  get tone(): string {
    return `tone-${TONES[this.strength.score]}`;
  }

  get rules(): { label: string; met: boolean }[] {
    const { minLength, hasUpper, hasLower, hasNumber } = this.strength.checks;
    return [
      { label: '8+ chars', met: minLength },
      { label: 'Uppercase', met: hasUpper },
      { label: 'Lowercase', met: hasLower },
      { label: 'Number', met: hasNumber }
    ];
  }
}
