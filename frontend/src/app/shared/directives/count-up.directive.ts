// =============================================================================
// shared/directives/count-up.directive.ts — Smooth GPU-friendly KPI Count-Up
// =============================================================================
import {
  Directive,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy
} from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

@Directive({
  selector: '[appCountUp]',
  standalone: true
})
export class CountUpDirective implements OnChanges, OnDestroy {
  @Input('appCountUp') targetValue: number | null | undefined = null;
  @Input() countUpPrefix = '';
  @Input() countUpSuffix = '';
  @Input() countUpDecimals = 0;
  @Input() countUpDuration = 380;
  @Input() countUpPlaceholder = '—';
  @Input() countUpSigned = false;

  private rafId: number | null = null;
  private currentValue = 0;
  private hasRenderedNumeric = false;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngOnChanges(): void {
    this.cancelAnimation();
    const raw = this.targetValue;
    if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
      this.hasRenderedNumeric = false;
      this.el.nativeElement.textContent = this.countUpPlaceholder;
      return;
    }

    const target = Number(raw);
    if (reducedMotionEnabled() || this.countUpDuration <= 0) {
      this.currentValue = target;
      this.hasRenderedNumeric = true;
      this.renderValue(target);
      return;
    }

    const startVal = this.hasRenderedNumeric ? this.currentValue : 0;
    this.hasRenderedNumeric = true;
    if (Math.abs(target - startVal) < 0.0001) {
      this.renderValue(target);
      return;
    }

    const duration = this.countUpDuration;
    this.zone.runOutsideAngular(() => {
      const startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        // Cubic ease-out
        const eased = 1 - Math.pow(1 - progress, 3);
        const value = startVal + (target - startVal) * eased;
        this.currentValue = value;
        this.renderValue(progress < 1 ? value : target);
        if (progress < 1) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.currentValue = target;
          this.rafId = null;
        }
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  private renderValue(value: number): void {
    const decimals = Math.max(0, this.countUpDecimals);
    const formatted = decimals > 0
      ? value.toFixed(decimals)
      : String(Math.round(value));
    const sign = this.countUpSigned && value > 0 ? '+' : '';
    this.el.nativeElement.textContent = `${this.countUpPrefix}${sign}${formatted}${this.countUpSuffix}`;
  }

  private cancelAnimation(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  ngOnDestroy(): void {
    this.cancelAnimation();
  }
}
