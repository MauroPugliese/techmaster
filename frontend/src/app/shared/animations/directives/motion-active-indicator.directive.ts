// =============================================================================
// shared/animations/directives/motion-active-indicator.directive.ts
// Gliding spring active pill/bar indicator for lists, palettes, & nav groups.
// Uses transform-immune layout offsets, numeric Motion One spring glides,
// removes has-motion-indicator when hidden/destroyed, and re-measures after
// sibling appMotionStagger settles.
// =============================================================================
import {
  DestroyRef,
  Directive,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  SimpleChanges,
  afterNextRender,
  inject
} from '@angular/core';
import { AnimationControls, animate } from 'motion';
import { MotionSpringPreset, createSpring } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

const DEFAULT_ACTIVE_SELECTOR = '.active, .is-active, [aria-selected="true"]';

@Directive({
  selector: '[appMotionActiveIndicator]',
  standalone: true
})
export class MotionActiveIndicatorDirective implements OnChanges {
  /** CSS selector matching the active item inside the host. */
  @Input('appMotionActiveIndicator') activeSelector: string | '' = DEFAULT_ACTIVE_SELECTOR;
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
  private observedActive: HTMLElement | null = null;
  private controls: AnimationControls | null = null;
  private rafId: number | null = null;
  private placedOnce = false;
  private initialized = false;
  private destroyed = false;
  private lastRect = { x: NaN, y: NaN, w: NaN, h: NaN };

  private readonly onStaggerDone = () => this.schedule(true);

  constructor() {
    afterNextRender(() => {
      this.initialized = true;
      this.setup();
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.controls?.stop();
      this.controls = null;
      this.mutationObserver?.disconnect();
      this.resizeObserver?.disconnect();
      const host = this.el.nativeElement;
      host.removeEventListener('motion-stagger-done', this.onStaggerDone);
      host.classList.remove('has-motion-indicator');
      this.indicator?.remove();
      this.indicator = null;
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.initialized || this.destroyed) return;
    const pill = this.indicator;
    if (!pill) return;
    if ('indicatorClass' in changes) {
      this.applyPillClass(pill);
    }
    if ('indicatorRadius' in changes) {
      pill.style.borderRadius = this.indicatorRadius;
    }
    if ('activeSelector' in changes) {
      this.schedule(true);
    }
  }

  private applyPillClass(pill: HTMLElement): void {
    const extra = (this.indicatorClass || '').trim();
    pill.className = extra && extra !== 'motion-active-pill'
      ? `motion-active-pill ${extra}`
      : 'motion-active-pill';
  }

  private setup(): void {
    const host = this.el.nativeElement;
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }

    const pill = document.createElement('span');
    this.applyPillClass(pill);
    pill.setAttribute('data-motion-indicator', 'true');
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
      host.addEventListener('motion-stagger-done', this.onStaggerDone);

      if (typeof MutationObserver !== 'undefined') {
        this.mutationObserver = new MutationObserver(() => this.schedule(false));
        this.mutationObserver.observe(host, {
          attributes: true,
          attributeFilter: ['class', 'aria-selected', 'aria-current'],
          subtree: true,
          childList: true,
          characterData: true
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.schedule(true));
        this.resizeObserver.observe(host);
      }
    });
  }

  private schedule(instant: boolean): void {
    if (this.destroyed) return;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.measure(instant);
    });
  }

  private computeLayoutRect(host: HTMLElement, active: HTMLElement): { x: number; y: number; w: number; h: number } {
    let x = 0;
    let y = 0;
    let node: HTMLElement | null = active;
    while (node && node !== host) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent as HTMLElement | null;
    }
    if (node === host) {
      return { x, y, w: active.offsetWidth, h: active.offsetHeight };
    }
    const hostRect = host.getBoundingClientRect();
    const actRect = active.getBoundingClientRect();
    return {
      x: actRect.left - hostRect.left - host.clientLeft + host.scrollLeft,
      y: actRect.top - hostRect.top - host.clientTop + host.scrollTop,
      w: actRect.width,
      h: actRect.height
    };
  }

  private measure(instant: boolean): void {
    if (this.destroyed) return;
    const host = this.el.nativeElement;
    const pill = this.indicator;
    if (!pill) return;

    const selector = (this.activeSelector || '').trim() || DEFAULT_ACTIVE_SELECTOR;
    const active = host.querySelector<HTMLElement>(selector);
    if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
      pill.style.opacity = '0';
      host.classList.remove('has-motion-indicator');
      if (this.observedActive && this.resizeObserver) {
        this.resizeObserver.unobserve(this.observedActive);
        this.observedActive = null;
      }
      this.placedOnce = false;
      this.lastRect = { x: NaN, y: NaN, w: NaN, h: NaN };
      return;
    }

    if (this.observedActive !== active && this.resizeObserver) {
      if (this.observedActive) this.resizeObserver.unobserve(this.observedActive);
      this.resizeObserver.observe(active);
      this.observedActive = active;
    }

    const { x, y, w, h } = this.computeLayoutRect(host, active);
    const sameRect =
      this.placedOnce &&
      Math.abs(x - this.lastRect.x) < 0.5 &&
      Math.abs(y - this.lastRect.y) < 0.5 &&
      Math.abs(w - this.lastRect.w) < 0.5 &&
      Math.abs(h - this.lastRect.h) < 0.5;
    if (sameRect) {
      return;
    }

    this.lastRect = { x, y, w, h };
    host.classList.add('has-motion-indicator');
    this.controls?.stop();

    // Motion adds units to x/y only: a plain number for width or height is ignored,
    // which left the pill empty and the active label white on white
    pill.style.width = `${w}px`;
    pill.style.height = `${h}px`;

    if (instant || !this.placedOnce || reducedMotionEnabled()) {
      this.controls = animate(pill, { x, y }, { duration: 0 });
      pill.style.opacity = '1';
      this.placedOnce = true;
      return;
    }

    pill.style.opacity = '1';
    this.controls = animate(pill, { x, y }, { easing: createSpring(this.indicatorSpring) });
  }
}
