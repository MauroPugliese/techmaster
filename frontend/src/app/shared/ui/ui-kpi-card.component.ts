import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { MotionSpotlightDirective } from '../animations';

export type UiKpiTone = 'default' | 'ok' | 'warn' | 'danger';

@Component({
  selector: 'app-ui-kpi-card',
  standalone: true,
  imports: [CommonModule, MotionSpotlightDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (clickable) {
      <button
        type="button"
        class="ui-kpi-card is-clickable"
        appMotionSpotlight="light"
        [motionBorderGlow]="true"
        [class.is-featured]="featured"
        [class.is-active]="active"
        [attr.aria-pressed]="active"
        [ngClass]="'tone-' + tone"
        (click)="cardClick.emit()">
        <ng-container *ngTemplateOutlet="cardBody"></ng-container>
      </button>
    } @else {
      <div
        class="ui-kpi-card"
        appMotionSpotlight="light"
        [motionBorderGlow]="true"
        [class.is-featured]="featured"
        [ngClass]="'tone-' + tone">
        <ng-container *ngTemplateOutlet="cardBody"></ng-container>
      </div>
    }
    
    
    <ng-template #cardBody>
      <span class="ui-kpi-value">{{ value }}</span>
      <span class="ui-kpi-label">{{ label }}</span>
      @if (sub) {
        <span class="ui-kpi-sub">{{ sub }}</span>
      }
      <ng-content></ng-content>
    </ng-template>
    `,
  styles: [`
    :host {
      display: block;
      min-width: 0;
    }

    .ui-kpi-card {
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 16px 20px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-primary);
      font-family: var(--font-sans);
      text-align: left;
      transition: var(--transition-colors);
    }

    .ui-kpi-card.is-featured {
      border-color: var(--border-strong);
    }

    .ui-kpi-card.is-clickable {
      cursor: pointer;
    }

    .ui-kpi-card.is-clickable:hover {
      border-color: var(--primary-border);
      background: var(--surface-hover);
    }

    .ui-kpi-card.is-clickable:focus-visible {
      outline: 2px solid var(--primary);
      outline-offset: 2px;
    }

    .ui-kpi-card.is-clickable:active {
      transform: translateY(1px);
    }

    .ui-kpi-card.is-active {
      border-color: var(--primary);
      background: var(--primary-soft);
      box-shadow: 0 0 0 1px var(--primary-border);
    }

    .ui-kpi-value {
      font-size: 1.6rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
      line-height: 1.15;
      color: var(--text-primary);
    }

    .ui-kpi-label {
      font-size: 0.8rem;
      font-weight: 500;
      color: var(--text-secondary);
      line-height: 1.3;
    }

    .ui-kpi-sub {
      font-size: 0.76rem;
      font-variant-numeric: tabular-nums;
      color: var(--text-muted);
      line-height: 1.3;
    }

    .ui-kpi-card.tone-ok .ui-kpi-sub { color: var(--success); }
    .ui-kpi-card.tone-warn .ui-kpi-sub { color: var(--warning); }
    .ui-kpi-card.tone-danger .ui-kpi-sub { color: var(--danger); }
  `]
})
export class UiKpiCardComponent {
  @Input() label = '';
  @Input() value: string | number = '—';
  @Input() sub = '';
  @Input() featured = false;
  @Input() clickable = false;
  @Input() active = false;
  @Input() tone: UiKpiTone = 'default';
  @Output() cardClick = new EventEmitter<void>();
}
