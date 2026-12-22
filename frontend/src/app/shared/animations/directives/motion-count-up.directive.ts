// =============================================================================
// shared/animations/directives/motion-count-up.directive.ts
// Viewport-aware animated KPI number roll-up using Motion One `animate()`.
// Supports prefix, suffix, decimals, signed values, locale formatting & reset.
// =============================================================================
import {
  DestroyRef,
  Directive,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  afterNextRender,
  inject
} from '@angular/core';
import { AnimationControls, animate, inView } from 'motion';
import { MOTION_DURATIONS_S, MOTION_EASINGS } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionCountUp]',
  standalone: true
})
export class MotionCountUpDirective implements OnChanges {
  @Input('appMotionCountUp') targetValue: number | null | undefined = null;
  @Input() motionPrefix = '';
  @Input() motionSuffix = '';
  @Input() motionDecimals = 0;
  @Input() motionDuration = MOTION_DURATIONS_S.countUp; // seconds
  @Input() motionPlaceholder = '—';
  @Input() motionSigned = false;
  @Input() motionLocale = true;

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private stopInView: (() => void) | null = null;
  private currentValue = 0;
  private hasRenderedNumeric = false;
  private isVisible = false;
  private viewReady = false;

  constructor() {
    afterNextRender(() => {
      this.viewReady = true;
      this.initVisibility();
    });
    this.destroyRef.onDestroy(() => {
      this.controls?.stop();
      this.controls = null;
      this.stopInView?.();
      this.stopInView = null;
    });
  }

  ngOnChanges(): void {
    if (!this.viewReady && !this.isVisible) {
      const raw = this.targetValue;
      if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
        this.el.nativeElement.textContent = this.motionPlaceholder;
      }
      return;
    }
    this.startOrUpdate();
  }

  private initVisibility(): void {
    const host = this.el.nativeElement;
    if (reducedMotionEnabled()) {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    const root = host.closest('.page-content') as HTMLElement | null;
    const rect = host.getBoundingClientRect();
    const rootBottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
    if (rect.top < rootBottom + 24) {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    this.zone.runOutsideAngular(() => {
      this.stopInView = inView(
        host,
        () => {
          this.isVisible = true;
          this.stopInView?.();
          this.stopInView = null;
          this.startOrUpdate();
        },
        { root: root ?? undefined, amount: 'any' }
      );
    });
  }

  private startOrUpdate(): void {
    this.controls?.stop();
    this.controls = null;

    const raw = this.targetValue;
    if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
      this.hasRenderedNumeric = false;
      this.el.nativeElement.textContent = this.motionPlaceholder;
      return;
    }

    const target = Number(raw);
    if (reducedMotionEnabled() || this.motionDuration <= 0) {
      this.currentValue = target;
      this.hasRenderedNumeric = true;
      this.renderValue(target);
      return;
    }

    if (!this.isVisible) {
      if (!this.hasRenderedNumeric) this.renderValue(0);
      return;
    }

    const startVal = this.hasRenderedNumeric ? this.currentValue : 0;
    this.hasRenderedNumeric = true;
    if (Math.abs(target - startVal) < 0.0001) {
      this.renderValue(target);
      return;
    }

    this.renderValue(startVal);
    this.zone.runOutsideAngular(() => {
      const duration = this.motionDuration > 10 ? this.motionDuration / 1000 : this.motionDuration;
      this.controls = animate(
        (progress: number) => {
          const val = startVal + (target - startVal) * progress;
          this.currentValue = val;
          this.renderValue(progress < 1 ? val : target);
        },
        {
          duration,
          easing: MOTION_EASINGS.outTuple
        }
      );
      this.controls.finished
        .then(() => {
          this.currentValue = target;
          this.renderValue(target);
          this.controls = null;
        })
        .catch(() => {
          this.controls = null;
        });
    });
  }

  private renderValue(value: number): void {
    const decimals = Math.max(0, this.motionDecimals);
    const num = decimals > 0 ? Number(value.toFixed(decimals)) : Math.round(value);
    const formatted = this.motionLocale
      ? num.toLocaleString(undefined, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals
        })
      : decimals > 0
        ? num.toFixed(decimals)
        : String(num);
    const sign = this.motionSigned && num > 0 ? '+' : '';
    this.el.nativeElement.textContent = `${this.motionPrefix}${sign}${formatted}${this.motionSuffix}`;
  }
}
