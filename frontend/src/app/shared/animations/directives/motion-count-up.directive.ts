// =============================================================================
// shared/animations/directives/motion-count-up.directive.ts
// Viewport-aware animated KPI number roll-up using Motion One `animate()`.
// Guards stale .finished races, handles negative signs & -0 cleanly, rejects
// empty strings, supports dynamic decimals, and finds nearest scroll root.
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
import { MOTION_DURATIONS_S, MOTION_EASINGS, findScrollRoot } from '../motion-tokens';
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
  @Input() motionDuration: number = MOTION_DURATIONS_S.countUp; // seconds
  @Input() motionPlaceholder = '—';
  @Input() motionSigned = false;
  @Input() motionLocale: boolean | string = 'en-US';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private stopInView: (() => void) | null = null;
  private currentValue = 0;
  private hasRenderedNumeric = false;
  private isVisible = false;
  private viewReady = false;
  private destroyed = false;
  private runId = 0;

  constructor() {
    afterNextRender(() => {
      this.viewReady = true;
      this.initVisibility();
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.runId++;
      this.controls?.stop();
      this.controls = null;
      this.stopInView?.();
      this.stopInView = null;
    });
  }

  private isNumericValue(raw: unknown): raw is number | string {
    if (raw === null || raw === undefined || raw === '') return false;
    return Number.isFinite(Number(raw));
  }

  ngOnChanges(): void {
    if (!this.viewReady && !this.isVisible) {
      if (!this.isNumericValue(this.targetValue)) {
        this.el.nativeElement.textContent = this.motionPlaceholder;
      }
      return;
    }
    this.startOrUpdate();
  }

  private initVisibility(): void {
    const host = this.el.nativeElement;
    if (this.destroyed) return;
    if (reducedMotionEnabled() || typeof IntersectionObserver === 'undefined') {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    const root = findScrollRoot(host);
    const rect = host.getBoundingClientRect();
    const rootRect = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const isHidden = rect.width === 0 && rect.height === 0;

    if (isHidden || (rect.top < rootRect.bottom + 24 && rect.bottom > rootRect.top)) {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    // Prime cleanly so offscreen elements don't sit at their final number before snapping to 0.
    if (this.isNumericValue(this.targetValue)) {
      this.renderValue(0);
    } else {
      host.textContent = this.motionPlaceholder;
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
    if (this.destroyed) return;
    const myRun = ++this.runId;
    this.controls?.stop();
    this.controls = null;

    const raw = this.targetValue;
    if (!this.isNumericValue(raw)) {
      this.hasRenderedNumeric = false;
      this.currentValue = 0;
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
      this.currentValue = target;
      this.renderValue(target);
      return;
    }

    this.renderValue(startVal);
    this.zone.runOutsideAngular(() => {
      const duration = this.motionDuration > 10 ? this.motionDuration / 1000 : this.motionDuration;
      const ctrl = animate(
        (progress: number) => {
          if (this.destroyed || this.runId !== myRun) return;
          const val = startVal + (target - startVal) * progress;
          this.currentValue = val;
          this.renderValue(progress < 1 ? val : target);
        },
        {
          duration,
          easing: MOTION_EASINGS.outTuple
        }
      );
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        this.currentValue = target;
        this.renderValue(target);
        this.controls = null;
      });
    });
  }

  private renderValue(value: number): void {
    const decimals = Math.max(0, this.motionDecimals);
    const rounded = decimals > 0 ? Number(value.toFixed(decimals)) : Math.round(value);
    const clean = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
    const isNeg = clean < 0;
    const abs = Math.abs(clean);

    let formatted: string;
    if (this.motionLocale === false) {
      formatted = decimals > 0 ? abs.toFixed(decimals) : String(abs);
    } else {
      const locale = typeof this.motionLocale === 'string' ? this.motionLocale : 'en-US';
      formatted = abs.toLocaleString(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    }

    const sign = isNeg ? '-' : this.motionSigned && clean > 0 ? '+' : '';
    this.el.nativeElement.textContent = `${sign}${this.motionPrefix}${formatted}${this.motionSuffix}`;
  }
}
