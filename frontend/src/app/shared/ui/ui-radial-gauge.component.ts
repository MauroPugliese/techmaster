// =============================================================================
// shared/ui/ui-radial-gauge.component.ts — Smooth Animated SVG Radial Ring
// GPU-composited stroke-dashoffset ring gauge for hero KPI cards & readiness.
// =============================================================================
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, NgZone, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { reducedMotionEnabled } from '../animations/smart-animations';
import { MotionEnterDirective } from '../animations';

@Component({
  selector: 'app-radial-gauge',
  standalone: true,
  imports: [CommonModule, MotionEnterDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="rg-wrap"
      appMotionEnter="pop"
      motionSpring="smooth"
      [motionScale]="0.9"
      [class.rg-dark]="tone === 'dark'"
      [style.width.px]="size"
      [style.height.px]="size"
      role="img"
      [attr.aria-label]="ariaLabel">
      <svg class="rg-svg" [attr.viewBox]="'0 0 ' + size + ' ' + size" aria-hidden="true">
        <circle
          class="rg-track"
          [attr.cx]="center"
          [attr.cy]="center"
          [attr.r]="radius"
          [attr.stroke-width]="strokeWidth"
          pathLength="100">
        </circle>
        <circle
          class="rg-fill"
          [attr.cx]="center"
          [attr.cy]="center"
          [attr.r]="radius"
          [attr.stroke-width]="strokeWidth"
          [attr.stroke]="color"
          pathLength="100"
          [style.stroke-dashoffset]="dashOffset">
        </circle>
      </svg>
      <div class="rg-center" *ngIf="showValue">
        <span class="rg-val" [style.font-size.px]="valueFontSize">{{ clampedValue }}<small>%</small></span>
      </div>
    </div>
  `,
  styles: [`
    :host {
      display: inline-flex;
      flex-shrink: 0;
    }

    .rg-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .rg-svg {
      width: 100%;
      height: 100%;
      transform: rotate(-90deg);
      overflow: visible;
    }

    .rg-track {
      fill: none;
      stroke: rgba(15, 23, 42, 0.08);
    }

    .rg-dark .rg-track {
      stroke: rgba(255, 255, 255, 0.14);
    }

    .rg-fill {
      fill: none;
      stroke-linecap: round;
      stroke-dasharray: 100;
      transition: stroke-dashoffset 680ms var(--ease-out-quart, cubic-bezier(0.16, 1, 0.3, 1)),
                  stroke 220ms var(--ease-ui, cubic-bezier(0.22, 1, 0.36, 1));
    }

    .rg-center {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }

    .rg-val {
      font-family: var(--font-sans);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
      color: var(--text-primary);
      line-height: 1;

      small {
        font-size: 0.62em;
        opacity: 0.72;
        margin-left: 1px;
      }
    }

    .rg-dark .rg-val {
      color: #FFFFFF;
    }

    @media (prefers-reduced-motion: reduce) {
      .rg-fill {
        transition: none;
      }
    }
  `]
})
export class UiRadialGaugeComponent implements AfterViewInit, OnDestroy {
  @Input() value = 0;
  @Input() size = 72;
  @Input() strokeWidth = 6;
  @Input() tone: 'dark' | 'light' = 'light';
  @Input() color = 'var(--primary)';
  @Input() label = '';
  @Input() showValue = true;

  private mounted = reducedMotionEnabled();
  private raf1: number | null = null;
  private raf2: number | null = null;

  constructor(private cdr: ChangeDetectorRef, private zone: NgZone) {}

  ngAfterViewInit(): void {
    if (this.mounted) return;
    this.zone.runOutsideAngular(() => {
      this.raf1 = requestAnimationFrame(() => {
        this.raf2 = requestAnimationFrame(() => {
          this.zone.run(() => {
            this.mounted = true;
            this.cdr.markForCheck();
          });
        });
      });
    });
  }

  ngOnDestroy(): void {
    if (this.raf1 !== null) cancelAnimationFrame(this.raf1);
    if (this.raf2 !== null) cancelAnimationFrame(this.raf2);
  }

  get clampedValue(): number {
    const n = Number(this.value);
    if (!Number.isFinite(n)) return 0;
    return Math.round(Math.max(0, Math.min(100, n)));
  }

  get center(): number {
    return this.size / 2;
  }

  get radius(): number {
    return Math.max(4, (this.size - this.strokeWidth) / 2 - 1);
  }

  get dashOffset(): number {
    return this.mounted ? (100 - this.clampedValue) : 100;
  }

  get valueFontSize(): number {
    if (this.size <= 48) return 11;
    if (this.size <= 64) return 13;
    return 16;
  }

  get ariaLabel(): string {
    return this.label ? `${this.label}: ${this.clampedValue}%` : `${this.clampedValue}%`;
  }
}
