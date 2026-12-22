import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { MotionEnterDirective, MotionStaggerDirective } from '../animations';

@Component({
  selector: 'app-ui-page-header',
  standalone: true,
  imports: [CommonModule, MotionEnterDirective, MotionStaggerDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ui-page-head">
      <div class="ui-page-head-copy" appMotionEnter="up" [motionDistance]="10" motionSpring="smooth">
        <h1 class="ui-page-title">{{ title }}</h1>
        <p class="ui-page-subtitle" *ngIf="subtitle">{{ subtitle }}</p>
      </div>
      <div class="ui-page-actions" appMotionStagger [motionStaggerStep]="35" [motionStaggerDistance]="8">
        <ng-content select="[actions]"></ng-content>
      </div>
    </header>
  `,
  styles: [`
    :host {
      display: block;
      width: 100%;
    }

    .ui-page-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px 16px;
      margin-bottom: 16px;
    }

    .ui-page-head-copy {
      min-width: 0;
      flex: 1 1 280px;
    }

    .ui-page-title {
      margin: 0;
      font-family: var(--font-sans);
      font-size: 1.5rem;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.015em;
      color: var(--text-primary);
      overflow-wrap: break-word;
      min-width: 0;
    }

    .ui-page-subtitle {
      margin: 4px 0 0;
      font-size: 0.85rem;
      color: var(--text-muted);
      line-height: 1.45;
    }

    .ui-page-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }

    @media (max-width: 640px) {
      .ui-page-title {
        font-size: 1.35rem;
      }
    }
  `]
})
export class UiPageHeaderComponent {
  @Input() title = '';
  @Input() subtitle = '';
}
