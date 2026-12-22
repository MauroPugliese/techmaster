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
      host.addEventListener('motion-stagger-done', this.onStaggerDone);
    });
  }

  ngOnDestroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.el.nativeElement.removeEventListener('scroll', this.onScroll);
    this.el.nativeElement.removeEventListener('motion-stagger-done', this.onStaggerDone);
  }

  private readonly onScroll = (): void => {
    this.scheduleMeasure();
  };

  private readonly onStaggerDone = (): void => {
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

    let left = 0;
    let top = 0;
    let node: HTMLElement | null = active;
    while (node && node !== host) {
      left += node.offsetLeft;
      top += node.offsetTop;
      node = node.offsetParent as HTMLElement | null;
    }

    let width = active.offsetWidth;
    let height = active.offsetHeight;

    if (node !== host) {
      const hostRect = host.getBoundingClientRect();
      const actRect = active.getBoundingClientRect();
      left = (actRect.left - hostRect.left) - host.clientLeft + host.scrollLeft;
      top = (actRect.top - hostRect.top) - host.clientTop + host.scrollTop;
      width = actRect.width;
      height = actRect.height;
    }

    host.style.setProperty('--st-x', `${left.toFixed(1)}px`);
    host.style.setProperty('--st-y', `${top.toFixed(1)}px`);
    host.style.setProperty('--st-w', `${width.toFixed(1)}px`);
    host.style.setProperty('--st-h', `${height.toFixed(1)}px`);
    host.classList.add('has-sliding-pill');
  }
}
