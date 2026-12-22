// =============================================================================
// shared/animations/directives/motion-active-indicator.directive.ts
// Gliding spring active pill/bar indicator for lists, palettes, & nav groups.
// Uses a real child indicator element driven by Motion One spring physics.
// =============================================================================
import {
  DestroyRef,
  Directive,
  ElementRef,
  Input,
  NgZone,
  afterNextRender,
  inject
} from '@angular/core';
import { AnimationControls, animate } from 'motion';
import { MotionSpringPreset, createSpring } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionActiveIndicator]',
  standalone: true
})
export class MotionActiveIndicatorDirective {
  /** CSS selector matching the active item inside the host. */
  @Input('appMotionActiveIndicator') activeSelector = '.active, .is-active, [aria-selected="true"]';
  /** Extra CSS class applied to the gliding indicator element. */
  @Input() indicatorClass = 'motion-active-pill';
  /** Border radius of the gliding indicator. */
  @Input() indicatorRadius = '12px';
  /** Spring preset for the glide. */
  @Input() indicatorSpring: MotionSpringPreset = 'snappy';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private indicator: HTMLElement | null = null;
  private mutationObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private controls: AnimationControls | null = null;
  private rafId: number | null = null;
  private placedOnce = false;

  constructor() {
    afterNextRender(() => this.setup());
    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.controls?.stop();
      this.mutationObserver?.disconnect();
      this.resizeObserver?.disconnect();
      this.el.nativeElement.removeEventListener('scroll', this.onScroll);
      this.indicator?.remove();
    });
  }

  private readonly onScroll = () => this.schedule(true);

  private setup(): void {
    const host = this.el.nativeElement;
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    host.classList.add('has-motion-indicator');

    const pill = document.createElement('span');
    pill.className = this.indicatorClass;
    pill.setAttribute('aria-hidden', 'true');
    pill.style.position = 'absolute';
    pill.style.top = '0';
    pill.style.left = '0';
    pill.style.pointerEvents = 'none';
    pill.style.borderRadius = this.indicatorRadius;
    pill.style.opacity = '0';
    pill.style.zIndex = '0';
    host.insertBefore(pill, host.firstChild);
    this.indicator = pill;

    this.zone.runOutsideAngular(() => {
      this.schedule(true);

      this.mutationObserver = new MutationObserver(() => this.schedule(false));
      this.mutationObserver.observe(host, {
        attributes: true,
        attributeFilter: ['class', 'aria-selected'],
        subtree: true,
        childList: true
      });

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.schedule(true));
        this.resizeObserver.observe(host);
      }
      host.addEventListener('scroll', this.onScroll, { passive: true });
    });
  }

  private schedule(instant: boolean): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.measure(instant);
    });
  }

  private measure(instant: boolean): void {
    const host = this.el.nativeElement;
    const pill = this.indicator;
    if (!pill) return;

    const active = host.querySelector<HTMLElement>(this.activeSelector);
    if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
      pill.style.opacity = '0';
      this.placedOnce = false;
      return;
    }

    const hostRect = host.getBoundingClientRect();
    const actRect = active.getBoundingClientRect();
    const x = actRect.left - hostRect.left - host.clientLeft + host.scrollLeft;
    const y = actRect.top - hostRect.top - host.clientTop + host.scrollTop;
    const w = actRect.width;
    const h = actRect.height;

    this.controls?.stop();

    if (instant || !this.placedOnce || reducedMotionEnabled()) {
      pill.style.width = `${w.toFixed(1)}px`;
      pill.style.height = `${h.toFixed(1)}px`;
      pill.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      pill.style.opacity = '1';
      this.placedOnce = true;
      return;
    }

    pill.style.opacity = '1';
    this.controls = animate(
      pill,
      {
        width: `${w.toFixed(1)}px`,
        height: `${h.toFixed(1)}px`,
        transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      },
      { easing: createSpring(this.indicatorSpring) }
    );
  }
}
