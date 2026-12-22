// =============================================================================
// shared/animations/directives/motion-magnetic.directive.ts
// Gentle magnetic cursor pull for hero CTAs & floating action triggers.
// Caches untransformed rect to avoid cursor oscillation and resets cleanly
// when disabled (e.g. submit buttons switching to [disabled]="loading").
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
import {
  MOTION_EASINGS,
  clearMotionTransformVars,
  isCoarsePointer
} from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionMagnetic]',
  standalone: true
})
export class MotionMagneticDirective {
  /** Magnetic pull strength (0.12–0.32 recommended). */
  @Input('appMotionMagnetic') strength: number | '' = 0.2;
  /** Max offset in pixels. */
  @Input() motionMagneticMax = 6;

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private attrObserver: MutationObserver | null = null;
  private rafId: number | null = null;
  private destroyed = false;
  private runId = 0;

  constructor() {
    afterNextRender(() => this.bind());
  }

  private isDisabled(host: HTMLElement): boolean {
    return host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true';
  }

  private bind(): void {
    const host = this.el.nativeElement;
    if (isCoarsePointer()) return;
    host.setAttribute('data-motion-transform', 'true');

    let lastX = 0;
    let lastY = 0;
    let active = false;
    let baseRect: DOMRect | null = null;

    const resetImmediate = () => {
      active = false;
      baseRect = null;
      this.runId++;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.controls?.stop();
      this.controls = null;
      host.removeAttribute('data-motion-active');
      host.style.removeProperty('will-change');
      clearMotionTransformVars(host);
    };

    const apply = () => {
      this.rafId = null;
      if (!active || !baseRect || this.destroyed) return;
      if (reducedMotionEnabled() || this.isDisabled(host)) {
        resetImmediate();
        return;
      }
      const factor = Math.min(0.4, Math.max(0.05, Number(this.strength) || 0.2));
      const maxPx = Math.max(2, this.motionMagneticMax);
      const dx = (lastX - (baseRect.left + baseRect.width / 2)) * factor;
      const dy = (lastY - (baseRect.top + baseRect.height / 2)) * factor;
      const clampedX = Math.max(-maxPx, Math.min(maxPx, dx));
      const clampedY = Math.max(-maxPx, Math.min(maxPx, dy));
      host.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    };

    const onEnter = (e: PointerEvent) => {
      if (reducedMotionEnabled() || this.isDisabled(host)) return;
      this.runId++;
      this.controls?.stop();
      this.controls = null;
      clearMotionTransformVars(host);
      baseRect = host.getBoundingClientRect();
      active = true;
      lastX = e.clientX;
      lastY = e.clientY;
      host.setAttribute('data-motion-active', 'true');
      host.style.willChange = 'transform';
      if (this.rafId === null) this.rafId = requestAnimationFrame(apply);
    };

    const onMove = (e: PointerEvent) => {
      if (!active) return;
      if (reducedMotionEnabled() || this.isDisabled(host)) {
        resetImmediate();
        return;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      if (this.rafId === null) this.rafId = requestAnimationFrame(apply);
    };

    const onLeave = () => {
      if (!active && !host.hasAttribute('data-motion-active')) return;
      active = false;
      baseRect = null;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (reducedMotionEnabled()) {
        resetImmediate();
        return;
      }
      const myRun = ++this.runId;
      this.controls?.stop();
      const ctrl = animate(
        host,
        { transform: 'translate3d(0, 0, 0)' },
        { duration: 0.32, easing: MOTION_EASINGS.springTuple }
      );
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        this.controls = null;
        if (!active) {
          host.removeAttribute('data-motion-active');
          host.style.removeProperty('will-change');
          clearMotionTransformVars(host);
        }
      });
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerenter', onEnter, { passive: true });
      host.addEventListener('pointermove', onMove, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });
      host.addEventListener('pointercancel', onLeave, { passive: true });
      window.addEventListener('blur', onLeave, { passive: true });

      if (typeof MutationObserver !== 'undefined') {
        this.attrObserver = new MutationObserver(() => {
          if (this.isDisabled(host)) {
            resetImmediate();
          }
        });
        this.attrObserver.observe(host, {
          attributes: true,
          attributeFilter: ['disabled', 'aria-disabled']
        });
      }

      this.destroyRef.onDestroy(() => {
        this.destroyed = true;
        this.attrObserver?.disconnect();
        this.attrObserver = null;
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerleave', onLeave);
        host.removeEventListener('pointercancel', onLeave);
        window.removeEventListener('blur', onLeave);
        resetImmediate();
      });
    });
  }
}
