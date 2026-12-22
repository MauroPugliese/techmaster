// =============================================================================
// shared/animations/directives/motion-tilt.directive.ts
// Subtle pointer-reactive 3D micro-tilt (max 2–4deg) on KPI & hero cards.
// Caches untransformed rect to prevent feedback jitter and clears on blur/cancel.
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
  selector: '[appMotionTilt]',
  standalone: true
})
export class MotionTiltDirective {
  /** Maximum tilt angle in degrees (clamped gently between 1 and 5). */
  @Input('appMotionTilt') maxDeg: number | '' = 3;
  /** Subtle vertical lift on hover (px). */
  @Input() motionTiltLift = -2;

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private rafId: number | null = null;
  private destroyed = false;
  private runId = 0;

  constructor() {
    afterNextRender(() => this.bind());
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
      if (reducedMotionEnabled()) {
        resetImmediate();
        return;
      }
      const max = Math.min(5, Math.max(1, Number(this.maxDeg) || 3));
      const rawPx = (lastX - baseRect.left) / Math.max(1, baseRect.width) - 0.5;
      const rawPy = (lastY - baseRect.top) / Math.max(1, baseRect.height) - 0.5;
      const px = Math.max(-0.5, Math.min(0.5, rawPx));
      const py = Math.max(-0.5, Math.min(0.5, rawPy));
      const rotY = px * max * 2;
      const rotX = -py * max * 2;
      host.style.transform = `perspective(900px) translate3d(0, ${this.motionTiltLift}px, 0) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    };

    const onEnter = (e: PointerEvent) => {
      if (reducedMotionEnabled()) {
        resetImmediate();
        return;
      }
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
      if (reducedMotionEnabled()) {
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
        { transform: 'perspective(900px) translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg)' },
        { duration: 0.34, easing: MOTION_EASINGS.springSoftTuple }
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

      this.destroyRef.onDestroy(() => {
        this.destroyed = true;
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
