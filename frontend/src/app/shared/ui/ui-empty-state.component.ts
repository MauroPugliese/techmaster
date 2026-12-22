import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { HairlineFigureComponent, HairlineVariant } from '../components/hairline-figure/hairline-figure.component';
import { MotionEnterDirective } from '../animations';

@Component({
  selector: 'app-ui-empty-state',
  standalone: true,
  imports: [CommonModule, HairlineFigureComponent, MotionEnterDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-empty-state" [class.is-ok]="tone === 'ok'">
      <div class="ui-empty-visual" appMotionEnter="pop" motionSpring="bouncy" [motionScale]="0.88">
        <ng-content select="[visual]"></ng-content>
        <app-hairline-figure *ngIf="figure" [variant]="figure" tone="light" [size]="116"></app-hairline-figure>
        <span class="ui-empty-icon" *ngIf="!figure && icon" aria-hidden="true">{{ icon }}</span>
      </div>
      <h3 class="ui-empty-title" appMotionEnter="up" [motionDelay]="60" [motionDistance]="8">{{ title }}</h3>
      <p class="ui-empty-desc" *ngIf="description" appMotionEnter="up" [motionDelay]="110" [motionDistance]="8">{{ description }}</p>
      <div class="ui-empty-actions" appMotionEnter="up" [motionDelay]="150" [motionDistance]="8">
        <ng-content></ng-content>
      </div>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      width: 100%;
    }

    .ui-empty-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 8px;
      padding: 40px 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
    }

    .ui-empty-visual {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 136px;
      height: 112px;
      border-radius: var(--radius-lg);
      background: var(--surface-subtle);
      border: 1px solid var(--border-subtle);
      margin-bottom: 6px;
    }

    .ui-empty-icon {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      border: 1px solid var(--border);
      background: var(--surface-recessed);
      color: var(--text-muted);
      font-family: var(--font-icon);
      font-style: normal;
      font-size: 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .ui-empty-state.is-ok .ui-empty-icon {
      color: var(--success);
      border-color: var(--success-border);
      background: var(--success-bg);
    }

    .ui-empty-title {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
      color: var(--text-primary);
      line-height: 1.3;
    }

    .ui-empty-desc {
      margin: 0;
      font-size: 0.85rem;
      color: var(--text-muted);
      max-width: 38ch;
      line-height: 1.5;
    }

    .ui-empty-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
    }

    .ui-empty-actions:empty {
      display: none;
    }
  `]
})
export class UiEmptyStateComponent {
  @Input() icon = '';
  @Input() figure?: HairlineVariant;
  @Input() title = '';
  @Input() description = '';
  @Input() tone: 'default' | 'ok' = 'default';
}
