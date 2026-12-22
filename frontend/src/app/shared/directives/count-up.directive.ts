// =============================================================================
// shared/directives/count-up.directive.ts — Viewport-Aware Locale KPI Count-Up
// =============================================================================
import {
  AfterViewInit,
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
export class CountUpDirective implements AfterViewInit, OnChanges, OnDestroy {
  @Input('appCountUp') targetValue: number | null | undefined = null;
  @Input() countUpPrefix = '';
  @Input() countUpSuffix = '';
  @Input() countUpDecimals = 0;
  @Input() countUpDuration = 440;
  @Input() countUpPlaceholder = '—';
  @Input() countUpSigned = false;
  @Input() countUpLocale = true;

  private rafId: number | null = null;
  private observer: IntersectionObserver | null = null;
  private currentValue = 0;
  private hasRenderedNumeric = false;
  private isVisible = false;
  private viewReady = false;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    if (reducedMotionEnabled() || typeof IntersectionObserver === 'undefined') {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    const host = this.el.nativeElement;
    const root = host.closest('.page-content');
    const rect = host.getBoundingClientRect();
    const rootBottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
    if (rect.top < rootBottom + 24) {
      this.isVisible = true;
      this.startOrUpdate();
      return;
    }

    this.zone.runOutsideAngular(() => {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some(e => e.isIntersecting)) {
            this.isVisible = true;
            this.observer?.disconnect();
            this.observer = null;
            this.startOrUpdate();
          }
        },
        { root, threshold: 0.1 }
      );
      this.observer.observe(host);
    });
  }

  ngOnChanges(): void {
    if (!this.viewReady && !this.isVisible) {
      // Wait for ngAfterViewInit so offscreen numbers animate when scrolled into view.
      const raw = this.targetValue;
      if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
        this.el.nativeElement.textContent = this.countUpPlaceholder;
      }
      return;
    }
    this.startOrUpdate();
  }

  private startOrUpdate(): void {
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

    if (!this.isVisible) {
      // Hold at 0 until IntersectionObserver confirms visibility so offscreen KPIs animate smoothly.
      if (!this.hasRenderedNumeric) {
        this.renderValue(0);
      }
      return;
    }

    const startVal = this.hasRenderedNumeric ? this.currentValue : 0;
    this.hasRenderedNumeric = true;
    if (Math.abs(target - startVal) < 0.0001) {
      this.renderValue(target);
      return;
    }

    // Paint start value synchronously to prevent a 1-frame flash of the final interpolation.
    this.renderValue(startVal);

    const duration = this.countUpDuration;
    this.zone.runOutsideAngular(() => {
      const startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        // Quartic ease-out for silky deceleration into the final digit.
        const eased = 1 - Math.pow(1 - progress, 4);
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
    const num = decimals > 0 ? Number(value.toFixed(decimals)) : Math.round(value);
    let formatted: string;
    if (this.countUpLocale) {
      formatted = num.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    } else {
      formatted = decimals > 0 ? num.toFixed(decimals) : String(num);
    }
    const sign = this.countUpSigned && num > 0 ? '+' : '';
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
    this.observer?.disconnect();
    this.observer = null;
  }
}
