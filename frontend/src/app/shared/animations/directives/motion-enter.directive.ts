// =============================================================================
// shared/animations/directives/motion-enter.directive.ts
// Spring / blur-fade entrance with automatic identity transform cleanup.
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
  MOTION_DURATIONS_S,
  MotionSpringPreset,
  clearResidualMotionStyles,
  createSpring
} from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

export type MotionEnterDirection = 'up' | 'down' | 'left' | 'right' | 'none' | 'pop';

@Directive({
  selector: '[appMotionEnter]',
  standalone: true
})
export class MotionEnterDirective {
  @Input('appMotionEnter') direction: MotionEnterDirection | '' = 'up';
  @Input() motionDelay = 0; // ms
  @Input() motionDistance = 14; // px
  @Input() motionScale = 0.97;
  @Input() motionBlur = false;
  @Input() motionDuration = MOTION_DURATIONS_S.base;
  @Input() motionSpring: MotionSpringPreset | 'ease' = 'snappy';

  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;

  constructor() {
    afterNextRender(() => this.run());
    this.destroyRef.onDestroy(() => {
      this.controls?.stop();
      this.controls = null;
    });
  }

  private run(): void {
    const host = this.el.nativeElement;
    if (reducedMotionEnabled()) {
      clearResidualMotionStyles(host);
      return;
    }

    const dir = (this.direction || 'up') as MotionEnterDirection;
    const dist = this.motionDistance;
    let fromTransform = 'translate3d(0, 0, 0)';
    switch (dir) {
      case 'up':
        fromTransform = `translate3d(0, ${dist}px, 0) scale(${this.motionScale})`;
        break;
      case 'down':
        fromTransform = `translate3d(0, -${dist}px, 0) scale(${this.motionScale})`;
        break;
      case 'left':
        fromTransform = `translate3d(${dist}px, 0, 0) scale(${this.motionScale})`;
        break;
      case 'right':
        fromTransform = `translate3d(-${dist}px, 0, 0) scale(${this.motionScale})`;
        break;
      case 'pop':
        fromTransform = `scale(${Math.min(this.motionScale, 0.92)})`;
        break;
      case 'none':
        fromTransform = `scale(${this.motionScale})`;
        break;
    }

    const keyframes: Record<string, string[] | number[]> = {
      opacity: [0, 1],
      transform: [fromTransform, 'translate3d(0, 0, 0) scale(1)']
    };
    if (this.motionBlur) {
      keyframes['filter'] = ['blur(5px)', 'blur(0px)'];
    }

    this.zone.runOutsideAngular(() => {
      host.style.willChange = 'transform, opacity';
      const easing =
        this.motionSpring === 'ease'
          ? ([0.22, 1, 0.36, 1] as [number, number, number, number])
          : createSpring(this.motionSpring);
      this.controls = animate(host, keyframes as Parameters<typeof animate>[1], {
        delay: Math.max(0, this.motionDelay) / 1000,
        duration: this.motionSpring === 'ease' ? this.motionDuration : undefined,
        easing
      });
      this.controls.finished
        .then(() => {
          clearResidualMotionStyles(host);
          this.controls = null;
        })
        .catch(() => {
          clearResidualMotionStyles(host);
          this.controls = null;
        });
    });
  }
}
