// =============================================================================
// shared/animations/directives/motion-magnetic.directive.ts
// Gentle magnetic cursor pull for hero CTAs & floating action triggers.
// Disabled automatically on coarse pointers and prefers-reduced-motion.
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
  selector: '[appMotionMagnetic]',
  standalone: true
})
export class MotionMagneticDirective {
  /** Magnetic pull strength (0.12–0.32 recommended). */
  @Input('appMotionMagnetic') strength: number | '' = 0.2;
  /** Max offset in pixels. */
  @Input() motionMagneticMax = 6;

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

    const factor = Math.min(0.4, Math.max(0.05, Number(this.strength) || 0.2));
    const maxPx = Math.max(2, this.motionMagneticMax);
    let lastX = 0;
    let lastY = 0;
    let active = false;

    const apply = () => {
      this.rafId = null;
      if (!active) return;
      const rect = host.getBoundingClientRect();
      const dx = (lastX - (rect.left + rect.width / 2)) * factor;
      const dy = (lastY - (rect.top + rect.height / 2)) * factor;
      const clampedX = Math.max(-maxPx, Math.min(maxPx, dx));
      const clampedY = Math.max(-maxPx, Math.min(maxPx, dy));
      host.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    };

    const onEnter = (e: PointerEvent) => {
      if (host.hasAttribute('disabled')) return;
      this.controls?.stop();
      active = true;
      lastX = e.clientX;
      lastY = e.clientY;
      host.style.willChange = 'transform';
      if (this.rafId === null) this.rafId = requestAnimationFrame(apply);
    };

    const onMove = (e: PointerEvent) => {
      if (!active || host.hasAttribute('disabled')) return;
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
        { transform: 'translate3d(0, 0, 0)' },
        { easing: createSpring('bouncy') }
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
