// =============================================================================
// shared/directives/sliding-tabs.directive.ts — GPU Sliding Segmented Tab Pill
// =============================================================================
import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy } from '@angular/core';

@Directive({
  selector: '[appSlidingTabs]',
  standalone: true
})
export class SlidingTabsDirective implements AfterViewInit, OnDestroy {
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
    const active = host.querySelector<HTMLElement>('.ux-seg-tab.active, .active');
    if (!active) {
      host.classList.remove('has-sliding-pill');
      return;
    }

    host.style.setProperty('--st-x', `${active.offsetLeft}px`);
    host.style.setProperty('--st-y', `${active.offsetTop}px`);
    host.style.setProperty('--st-w', `${active.offsetWidth}px`);
    host.style.setProperty('--st-h', `${active.offsetHeight}px`);
    host.classList.add('has-sliding-pill');
  }
}
