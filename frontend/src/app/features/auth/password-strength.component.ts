import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PasswordStrengthResult, evaluatePasswordStrength } from '../../shared/utils/password-strength.util';

const TONES = ['neutral', 'danger', 'warning', 'info', 'success'];

@Component({
    selector: 'app-password-strength',
    imports: [CommonModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./password-strength.component.scss'],
    template: `
@if (hasPassword) {
  <div class="reg-strength-wrap">
    <div class="reg-bars">
      @for (step of [1, 2, 3, 4]; track step) {
        <span class="reg-bar" [class.filled]="strength.score >= step" [ngClass]="tone"></span>
      }
    </div>
    <span class="reg-strength-text" [ngClass]="tone">{{ strength.label }}</span>
  </div>
}

<div class="reg-checks">
  @for (rule of rules; track rule) {
    <span class="reg-check" [class.met]="rule.met">
      <span>{{ rule.met ? 'check_circle' : 'radio_button_unchecked' }}</span> {{ rule.label }}
    </span>
  }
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
