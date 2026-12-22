// =============================================================================
// shared/animations/directives/motion-hover.directive.ts
// Lively spring hover lift + tactile press recoil (never on [cdkDrag] hosts).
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
import { MotionSpringPreset, createSpring, isCoarsePointer } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionHover]',
  standalone: true
})
export class MotionHoverDirective {
  /** Lift distance on hover in px (negative moves up). */
  @Input() motionHoverY = -3;
  /** Scale multiplier on hover. */
  @Input() motionHoverScale = 1.015;
  /** Scale multiplier on pointer press. */
  @Input() motionPressScale = 0.965;
  /** Spring preset. */
  @Input() motionHoverSpring: MotionSpringPreset = 'snappy';

  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private hovering = false;

  constructor() {
    afterNextRender(() => this.bind());
  }

  private bind(): void {
    const host = this.el.nativeElement;
    if (reducedMotionEnabled()) return;
    host.setAttribute('data-motion-transform', 'true');

    const coarse = isCoarsePointer();

    const animateTo = (transform: string, preset: MotionSpringPreset = this.motionHoverSpring) => {
      if (reducedMotionEnabled()) return;
      this.controls?.stop();
      this.controls = animate(
        host,
        { transform },
        { easing: createSpring(preset) }
      );
      if (transform === 'translate3d(0, 0, 0) scale(1)') {
        this.controls.finished
          .then(() => {
            if (!this.hovering) {
              host.style.removeProperty('transform');
            }
          })
          .catch(() => {});
      }
    };

    const onEnter = () => {
      if (coarse || host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') return;
      this.hovering = true;
      animateTo(`translate3d(0, ${this.motionHoverY}px, 0) scale(${this.motionHoverScale})`);
    };

    const onLeave = () => {
      this.hovering = false;
      animateTo('translate3d(0, 0, 0) scale(1)', 'smooth');
    };

    const onDown = () => {
      if (host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') return;
      animateTo(`translate3d(0, 0, 0) scale(${this.motionPressScale})`, 'bouncy');
    };

    const onUp = () => {
      if (this.hovering && !coarse) {
        animateTo(`translate3d(0, ${this.motionHoverY}px, 0) scale(${this.motionHoverScale})`, 'bouncy');
      } else {
        animateTo('translate3d(0, 0, 0) scale(1)', 'bouncy');
      }
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerenter', onEnter, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });
      host.addEventListener('pointerdown', onDown, { passive: true });
      host.addEventListener('pointerup', onUp, { passive: true });
      host.addEventListener('pointercancel', onLeave, { passive: true });

      this.destroyRef.onDestroy(() => {
        this.controls?.stop();
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointerleave', onLeave);
        host.removeEventListener('pointerdown', onDown);
        host.removeEventListener('pointerup', onUp);
        host.removeEventListener('pointercancel', onLeave);
      });
    });
  }
}
