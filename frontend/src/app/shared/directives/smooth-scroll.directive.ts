// =============================================================================
// shared/directives/smooth-scroll.directive.ts — Inertial Smooth Wheel Scroll
// =============================================================================
import { Directive, ElementRef, NgZone, OnDestroy, OnInit } from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

@Directive({
  selector: '[appSmoothScroll]',
  standalone: true
})
export class SmoothScrollDirective implements OnInit, OnDestroy {
  private rafId: number | null = null;
  private lastTime = 0;
  private currentScroll = 0;
  private targetScroll = 0;
  private listenersAttached = false;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngOnInit(): void {
    this.zone.runOutsideAngular(() => {
      const host = this.el.nativeElement;
      host.addEventListener('wheel', this.onWheel, { passive: false });
      host.addEventListener('pointerdown', this.onInterrupt, { passive: true });
      host.addEventListener('touchstart', this.onInterrupt, { passive: true });
      host.addEventListener('keydown', this.onInterrupt);
      this.listenersAttached = true;
    });
  }

  ngOnDestroy(): void {
    this.stop();
    if (this.listenersAttached) {
      const host = this.el.nativeElement;
      host.removeEventListener('wheel', this.onWheel);
      host.removeEventListener('pointerdown', this.onInterrupt);
      host.removeEventListener('touchstart', this.onInterrupt);
      host.removeEventListener('keydown', this.onInterrupt);
      this.listenersAttached = false;
    }
  }

  scrollToTop(smooth = true): void {
    this.stop();
    const host = this.el.nativeElement;
    host.scrollTo({
      top: 0,
      behavior: smooth && !reducedMotionEnabled() ? 'smooth' : 'auto'
    });
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.el.nativeElement.style.scrollBehavior = '';
  }

  private readonly onInterrupt = (): void => {
    this.stop();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (reducedMotionEnabled()) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    // Allow native trackpad high-precision pixel deltas to stay immediate
    if (event.deltaMode === 0 && Math.abs(event.deltaY) > 0 && Math.abs(event.deltaY) < 42) {
      return;
    }
    if (typeof document !== 'undefined' && document.querySelector('.modal-overlay, .drawer-backdrop, .cp-overlay, .mobile-launcher-backdrop, .sidebar-backdrop')) {
      return;
    }

    const host = this.el.nativeElement;
    const maxScroll = host.scrollHeight - host.clientHeight;
    if (maxScroll <= 1) return;

    const pixelDelta = this.normalizeDelta(event, host);
    if (pixelDelta === 0) return;

    if (this.hasScrollableChild(event.target as HTMLElement | null, host, pixelDelta)) {
      return;
    }

    event.preventDefault();

    if (this.rafId === null) {
      this.currentScroll = host.scrollTop;
      this.targetScroll = host.scrollTop;
      host.style.scrollBehavior = 'auto';
    }

    this.targetScroll = Math.max(0, Math.min(maxScroll, this.targetScroll + pixelDelta * 1.05));

    if (this.rafId === null) {
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.step);
    }
  };

  private readonly step = (now: number): void => {
    const host = this.el.nativeElement;
    const maxScroll = Math.max(0, host.scrollHeight - host.clientHeight);
    this.targetScroll = Math.max(0, Math.min(maxScroll, this.targetScroll));

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const factor = 1 - Math.exp(-13 * dt);
    this.currentScroll += (this.targetScroll - this.currentScroll) * factor;

    if (Math.abs(this.targetScroll - this.currentScroll) < 0.6) {
      host.scrollTop = this.targetScroll;
      this.stop();
      return;
    }

    host.scrollTop = this.currentScroll;
    this.rafId = requestAnimationFrame(this.step);
  };

  private normalizeDelta(event: WheelEvent, host: HTMLElement): number {
    if (event.deltaMode === 1) return event.deltaY * 34;
    if (event.deltaMode === 2) return event.deltaY * host.clientHeight;
    return event.deltaY;
  }

  private hasScrollableChild(target: HTMLElement | null, host: HTMLElement, delta: number): boolean {
    let node = target;
    while (node && node !== host) {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
        const scrollable = node.scrollHeight > node.clientHeight + 2;
        if (scrollable) {
          if (delta > 0 && node.scrollTop < node.scrollHeight - node.clientHeight - 1) {
            return true;
          }
          if (delta < 0 && node.scrollTop > 1) {
            return true;
          }
        }
      }
      node = node.parentElement;
    }
    return false;
  }
}
