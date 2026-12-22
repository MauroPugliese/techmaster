// =============================================================================
// shared/directives/smooth-scroll.directive.ts — Zone-Free Scroll Choreography
// Native compositor scrolling for user input + interruptible rAF ease-out quart
// for programmatic section jumps + passive --scroll-progress / --scroll-y vars.
// =============================================================================
import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy } from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

@Directive({
  selector: '[appSmoothScroll]',
  standalone: true
})
export class SmoothScrollDirective implements AfterViewInit, OnDestroy {
  private rafId: number | null = null;
  private telemetryRafId: number | null = null;
  private shellEl: HTMLElement | null = null;
  private detachUserCancel: (() => void) | null = null;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    const host = this.el.nativeElement;
    this.shellEl = host.closest('.app-shell') as HTMLElement | null;

    this.zone.runOutsideAngular(() => {
      host.addEventListener('scroll', this.onScroll, { passive: true });
      this.publishScrollVars();
    });
  }

  ngOnDestroy(): void {
    this.stop();
    if (this.telemetryRafId !== null) {
      cancelAnimationFrame(this.telemetryRafId);
      this.telemetryRafId = null;
    }
    this.el.nativeElement.removeEventListener('scroll', this.onScroll);
  }

  scrollToTop(smooth = true): void {
    this.scrollToPosition(0, smooth);
  }

  scrollToSection(target: string | HTMLElement, offsetPx?: number): void {
    const host = this.el.nativeElement;
    const node = typeof target === 'string'
      ? (host.querySelector<HTMLElement>(target) ?? document.querySelector<HTMLElement>(target))
      : target;
    if (!node) return;

    const stickyOffset = offsetPx ?? this.readStickyTop();
    const targetRect = node.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const desiredTop = Math.max(0, host.scrollTop + (targetRect.top - hostRect.top) - stickyOffset);
    this.scrollToPosition(desiredTop, true);
  }

  scrollToPosition(targetTop: number, smooth = true): void {
    const host = this.el.nativeElement;
    const maxScroll = Math.max(0, host.scrollHeight - host.clientHeight);
    const clampedTop = Math.max(0, Math.min(targetTop, maxScroll));

    this.stop();

    if (!smooth || reducedMotionEnabled()) {
      host.scrollTop = clampedTop;
      this.publishScrollVars();
      return;
    }

    const startTop = host.scrollTop;
    const delta = clampedTop - startTop;
    if (Math.abs(delta) < 2) return;

    const duration = Math.min(560, Math.max(240, Math.abs(delta) * 0.34));
    const startTime = performance.now();

    const cancelOnInput = () => this.stop();
    this.detachUserCancel = () => {
      host.removeEventListener('wheel', cancelOnInput);
      host.removeEventListener('touchstart', cancelOnInput);
    };
    host.addEventListener('wheel', cancelOnInput, { passive: true, once: true });
    host.addEventListener('touchstart', cancelOnInput, { passive: true, once: true });

    this.zone.runOutsideAngular(() => {
      const tick = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 4);
        host.scrollTop = startTop + delta * eased;
        this.publishScrollVars();
        if (t < 1) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.rafId = null;
          this.detachUserCancel?.();
          this.detachUserCancel = null;
        }
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachUserCancel?.();
    this.detachUserCancel = null;
  }

  private readonly onScroll = (): void => {
    if (this.telemetryRafId !== null) return;
    this.telemetryRafId = requestAnimationFrame(() => {
      this.telemetryRafId = null;
      this.publishScrollVars();
    });
  };

  private publishScrollVars(): void {
    const host = this.el.nativeElement;
    const target = this.shellEl ?? host;
    const maxScroll = Math.max(1, host.scrollHeight - host.clientHeight);
    const progress = host.scrollHeight <= host.clientHeight + 2
      ? 0
      : Math.max(0, Math.min(1, host.scrollTop / maxScroll));

    target.style.setProperty('--scroll-progress', progress.toFixed(4));
    target.style.setProperty('--scroll-y', `${Math.round(host.scrollTop)}px`);
  }

  private readStickyTop(): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--sticky-top').trim();
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 84;
  }
}
