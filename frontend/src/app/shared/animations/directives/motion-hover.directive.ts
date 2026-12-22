// =============================================================================
// shared/animations/directives/motion-hover.directive.ts
// Lively spring hover lift + tactile press recoil (never on [cdkDrag] hosts).
// Uses numeric Motion One props, guards stale .finished races, and resets cleanly
// on blur or when a button transitions to [disabled] / aria-disabled="true".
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
  MotionSpringPreset,
  clearMotionTransformVars,
  createSpring,
  isCoarsePointer
} from '../motion-tokens';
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

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private attrObserver: MutationObserver | null = null;
  private hovering = false;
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
    host.setAttribute('data-motion-transform', 'true');
    const coarse = isCoarsePointer();

    const clearToRest = () => {
      this.hovering = false;
      this.runId++;
      this.controls?.stop();
      this.controls = null;
      host.removeAttribute('data-motion-active');
      clearMotionTransformVars(host);
    };

    const animateTo = (
      y: number,
      scale: number,
      preset: MotionSpringPreset = this.motionHoverSpring,
      isRest = false
    ) => {
      if (this.destroyed) return;
      if (reducedMotionEnabled()) {
        clearToRest();
        return;
      }

      const myRun = ++this.runId;
      this.controls?.stop();
      if (!isRest) {
        host.setAttribute('data-motion-active', 'true');
      }

      const ctrl = animate(host, { y, scale }, { easing: createSpring(preset) });
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        this.controls = null;
        if (isRest && !this.hovering) {
          host.removeAttribute('data-motion-active');
          clearMotionTransformVars(host);
        }
      });
    };

    const onEnter = () => {
      if (coarse || reducedMotionEnabled() || this.isDisabled(host)) return;
      this.hovering = true;
      animateTo(this.motionHoverY, this.motionHoverScale);
    };

    const onLeave = () => {
      this.hovering = false;
      animateTo(0, 1, 'smooth', true);
    };

    const onDown = () => {
      if (reducedMotionEnabled() || this.isDisabled(host)) return;
      animateTo(0, this.motionPressScale, 'bouncy');
    };

    const onUp = () => {
      if (reducedMotionEnabled()) {
        clearToRest();
        return;
      }
      if (this.hovering && !coarse && !this.isDisabled(host)) {
        animateTo(this.motionHoverY, this.motionHoverScale, 'bouncy');
      } else {
        animateTo(0, 1, 'bouncy', true);
      }
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerenter', onEnter, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });
      host.addEventListener('pointerdown', onDown, { passive: true });
      host.addEventListener('pointerup', onUp, { passive: true });
      host.addEventListener('pointercancel', onLeave, { passive: true });
      host.addEventListener('blur', onLeave, { passive: true });

      if (typeof MutationObserver !== 'undefined') {
        this.attrObserver = new MutationObserver(() => {
          if (this.isDisabled(host)) {
            clearToRest();
          }
        });
        this.attrObserver.observe(host, {
          attributes: true,
          attributeFilter: ['disabled', 'aria-disabled']
        });
      }

      this.destroyRef.onDestroy(() => {
        this.destroyed = true;
        this.runId++;
        this.controls?.stop();
        this.controls = null;
        this.attrObserver?.disconnect();
        this.attrObserver = null;
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointerleave', onLeave);
        host.removeEventListener('pointerdown', onDown);
        host.removeEventListener('pointerup', onUp);
        host.removeEventListener('pointercancel', onLeave);
        host.removeEventListener('blur', onLeave);
        host.removeAttribute('data-motion-active');
        clearMotionTransformVars(host);
      });
    });
  }
}
