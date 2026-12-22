// =============================================================================
// shared/directives/sliding-tabs.directive.ts — GPU Sliding Pill (clip-path)
// Zero layout thrash: animates clip-path inset() on an inset:0 ::before layer.
// Works seamlessly on both horizontal segmented bars and vertical nav lists.
// =============================================================================
import { AfterViewInit, Directive, ElementRef, Input, NgZone, OnDestroy } from '@angular/core';

@Directive({
  selector: '[appSlidingTabs]',
  standalone: true
})
export class SlidingTabsDirective implements AfterViewInit, OnDestroy {
  @Input() slidingSelector = '.ux-seg-tab.active, .active';
  @Input() slidingRadius = '999px';

  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      const host = this.el.nativeElement;
      host.style.setProperty('--st-radius', this.slidingRadius);
      this.scheduleMeasure();

      this.mutationObserver = new MutationObserver(() => this.scheduleMeasure());
      this.mutationObserver.observe(host, {
        attributes: true,
        attributeFilter: ['class', 'aria-selected'],
        subtree: true,
        childList: true
      });

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.scheduleMeasure());
        this.resizeObserver.observe(host);
      }

      host.addEventListener('scroll', this.onScroll, { passive: true });
    });
  }

  ngOnDestroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.el.nativeElement.removeEventListener('scroll', this.onScroll);
  }

  private readonly onScroll = (): void => {
    this.scheduleMeasure();
  };

  private scheduleMeasure(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.measure();
    });
  }

  private measure(): void {
    const host = this.el.nativeElement;
    const active = host.querySelector<HTMLElement>(this.slidingSelector);
    if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
      host.classList.remove('has-sliding-pill');
      return;
    }

    const hostRect = host.getBoundingClientRect();
    const actRect = active.getBoundingClientRect();

    // Coordinates relative to host's scrolled inner content box.
    const top = Math.max(0, (actRect.top - hostRect.top) + host.scrollTop);
    const left = Math.max(0, (actRect.left - hostRect.left) + host.scrollLeft);
    const contentW = Math.max(host.scrollWidth, host.clientWidth);
    const contentH = Math.max(host.scrollHeight, host.clientHeight);
    const right = Math.max(0, contentW - (left + actRect.width));
    const bottom = Math.max(0, contentH - (top + actRect.height));

    // Legacy vars kept for any custom consumer.
    host.style.setProperty('--st-x', `${left.toFixed(1)}px`);
    host.style.setProperty('--st-y', `${top.toFixed(1)}px`);
    host.style.setProperty('--st-w', `${actRect.width.toFixed(1)}px`);
    host.style.setProperty('--st-h', `${actRect.height.toFixed(1)}px`);

    // GPU-composited clip-path vars (zero width/height layout thrash).
    host.style.setProperty('--st-t', `${top.toFixed(1)}px`);
    host.style.setProperty('--st-r', `${right.toFixed(1)}px`);
    host.style.setProperty('--st-b', `${bottom.toFixed(1)}px`);
    host.style.setProperty('--st-l', `${left.toFixed(1)}px`);
    host.style.setProperty('--st-clip', `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round ${this.slidingRadius})`);
    host.classList.add('has-sliding-pill');
  }
}
