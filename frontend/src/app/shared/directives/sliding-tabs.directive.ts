// =============================================================================
// shared/directives/sliding-tabs.directive.ts — Positioned Transform Sliding Pill
// Works seamlessly inside horizontal/vertical scrollable containers, preserves
// box-shadow, accounts for borders (clientLeft/clientTop), and tracks badge updates.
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
        childList: true,
        characterData: true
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

    // Padding-box coordinates (subtract borders, add scroll offset).
    const left = (actRect.left - hostRect.left) - host.clientLeft + host.scrollLeft;
    const top = (actRect.top - hostRect.top) - host.clientTop + host.scrollTop;

    host.style.setProperty('--st-x', `${left.toFixed(1)}px`);
    host.style.setProperty('--st-y', `${top.toFixed(1)}px`);
    host.style.setProperty('--st-w', `${actRect.width.toFixed(1)}px`);
    host.style.setProperty('--st-h', `${actRect.height.toFixed(1)}px`);
    host.classList.add('has-sliding-pill');
  }
}
