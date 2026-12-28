// =============================================================================
// shared/animations/directives/motion-enter.directive.ts
// Spring / blur-fade entrance with automatic identity transform cleanup.
// Uses numeric Motion One transform props so spring() physics run natively.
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
import { AnimationControls, MotionKeyframesDefinition, animate } from 'motion';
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
  @Input() motionDuration: number = MOTION_DURATIONS_S.base;
  @Input() motionSpring: MotionSpringPreset | 'ease' = 'snappy';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private runId = 0;
  private destroyed = false;

  constructor() {
    if (!reducedMotionEnabled()) {
      this.el.nativeElement.style.opacity = '0';
    }
    afterNextRender(() => this.run());
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.runId++;
      this.controls?.stop();
      this.controls = null;
      clearResidualMotionStyles(this.el.nativeElement);
    });
  }

  private run(): void {
    const host = this.el.nativeElement;
    if (this.destroyed || reducedMotionEnabled()) {
      clearResidualMotionStyles(host);
      return;
    }

    const dir = (this.direction || 'up') as MotionEnterDirection;
    const dist = this.motionDistance;
    const s = this.motionScale;
    const keyframes: MotionKeyframesDefinition = {
      opacity: [0, 1]
    };

    switch (dir) {
      case 'up':
        keyframes.y = [dist, 0];
        keyframes.scale = [s, 1];
        break;
      case 'down':
        keyframes.y = [-dist, 0];
        keyframes.scale = [s, 1];
        break;
      case 'left':
        keyframes.x = [dist, 0];
        keyframes.scale = [s, 1];
        break;
      case 'right':
        keyframes.x = [-dist, 0];
        keyframes.scale = [s, 1];
        break;
      case 'pop':
        keyframes.scale = [Math.min(s, 0.92), 1];
        break;
      case 'none':
        keyframes.scale = [s, 1];
        break;
    }

    if (this.motionBlur) {
      keyframes.filter = ['blur(5px)', 'blur(0px)'];
    }

    const normalizedDur = this.motionDuration > 10 ? this.motionDuration / 1000 : this.motionDuration;
    const myRun = ++this.runId;

    this.zone.runOutsideAngular(() => {
      host.style.willChange = 'transform, opacity';
      const easing =
        this.motionSpring === 'ease'
          ? ([0.22, 1, 0.36, 1] as [number, number, number, number])
          : createSpring(this.motionSpring);
      const ctrl = animate(host, keyframes, {
        delay: Math.max(0, this.motionDelay) / 1000,
        duration: this.motionSpring === 'ease' ? normalizedDur : undefined,
        easing
      });
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        clearResidualMotionStyles(host);
        this.controls = null;
      });
    });
  }
}
