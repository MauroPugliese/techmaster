// =============================================================================
// shared/animations/directives/motion-tilt.directive.ts
// Subtle pointer-reactive 3D micro-tilt (max 2–4deg) on KPI & hero cards.
// Automatically disabled on coarse-pointer (touch) devices & reduced motion.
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
import { createSpring, isCoarsePointer } from '../motion-tokens';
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

  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private rafId: number | null = null;

  constructor() {
    afterNextRender(() => this.bind());
  }

  private bind(): void {
    const host = this.el.nativeElement;
    if (reducedMotionEnabled() || isCoarsePointer()) return;
    host.setAttribute('data-motion-transform', 'true');

    const max = Math.min(5, Math.max(1, Number(this.maxDeg) || 3));
    let lastX = 0;
    let lastY = 0;
    let active = false;

    const apply = () => {
      this.rafId = null;
      if (!active) return;
      const rect = host.getBoundingClientRect();
      const px = (lastX - rect.left) / Math.max(1, rect.width) - 0.5;
      const py = (lastY - rect.top) / Math.max(1, rect.height) - 0.5;
      const rotY = px * max * 2;
      const rotX = -py * max * 2;
      host.style.transform = `perspective(900px) translate3d(0, ${this.motionTiltLift}px, 0) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    };

    const onEnter = (e: PointerEvent) => {
      this.controls?.stop();
      this.controls = null;
      active = true;
      lastX = e.clientX;
      lastY = e.clientY;
      host.style.willChange = 'transform';
      if (this.rafId === null) this.rafId = requestAnimationFrame(apply);
    };

    const onMove = (e: PointerEvent) => {
      if (!active) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (this.rafId === null) this.rafId = requestAnimationFrame(apply);
    };

    const onLeave = () => {
      active = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.controls?.stop();
      this.controls = animate(
        host,
        { transform: 'perspective(900px) translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg)' },
        { easing: createSpring('smooth') }
      );
      this.controls.finished
        .then(() => {
          if (!active) {
            host.style.removeProperty('transform');
            host.style.removeProperty('will-change');
          }
          this.controls = null;
        })
        .catch(() => {
          if (!active) {
            host.style.removeProperty('transform');
            host.style.removeProperty('will-change');
          }
          this.controls = null;
        });
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerenter', onEnter, { passive: true });
      host.addEventListener('pointermove', onMove, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });

      this.destroyRef.onDestroy(() => {
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        this.controls?.stop();
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerleave', onLeave);
      });
    });
  }
}
