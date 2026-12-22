// =============================================================================
// shared/animations/directives/motion-in-view.directive.ts
// Scroll-triggered viewport reveal using Motion One `inView()` (never hides
// permanently — clears residual transform immediately after entrance completes).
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
import { AnimationControls, animate, inView } from 'motion';
import {
  MotionSpringPreset,
  clearResidualMotionStyles,
  createSpring
} from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionInView]',
  standalone: true
})
export class MotionInViewDirective {
  @Input() motionInViewDelay = 0; // ms
  @Input() motionInViewDistance = 18; // px
  @Input() motionInViewScale = 0.98;
  @Input() motionInViewAmount: 'any' | 'all' | number = 0.08;
  @Input() motionInViewSpring: MotionSpringPreset = 'smooth';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private stopInView: (() => void) | null = null;
  private controls: AnimationControls | null = null;
  private played = false;

  constructor() {
    afterNextRender(() => this.setup());
    this.destroyRef.onDestroy(() => {
      this.stopInView?.();
      this.stopInView = null;
      this.controls?.stop();
      this.controls = null;
    });
  }

  private setup(): void {
    const host = this.el.nativeElement;
    if (reducedMotionEnabled()) {
      clearResidualMotionStyles(host);
      return;
    }

    const root = host.closest('.page-content') as HTMLElement | null;
    const rect = host.getBoundingClientRect();
    const rootRect = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };

    const play = () => {
      if (this.played) return;
      this.played = true;
      this.stopInView?.();
      this.stopInView = null;

      host.style.willChange = 'transform, opacity';
      this.controls = animate(
        host,
        {
          opacity: [0, 1],
          transform: [
            `translate3d(0, ${this.motionInViewDistance}px, 0) scale(${this.motionInViewScale})`,
            'translate3d(0, 0, 0) scale(1)'
          ]
        },
        {
          delay: Math.max(0, this.motionInViewDelay) / 1000,
          easing: createSpring(this.motionInViewSpring)
        }
      );
      this.controls.finished
        .then(() => {
          clearResidualMotionStyles(host);
          this.controls = null;
        })
        .catch(() => {
          clearResidualMotionStyles(host);
          this.controls = null;
        });
    };

    this.zone.runOutsideAngular(() => {
      // If already visible inside the scroll container, play immediately.
      if (rect.top < rootRect.bottom + 24 && rect.bottom > rootRect.top) {
        play();
        return;
      }

      // Prime initial state cleanly while waiting for viewport intersection.
      host.style.opacity = '0';
      host.style.transform = `translate3d(0, ${this.motionInViewDistance}px, 0) scale(${this.motionInViewScale})`;

      this.stopInView = inView(
        host,
        () => {
          play();
        },
        {
          root: root ?? undefined,
          amount: this.motionInViewAmount
        }
      );
    });
  }
}
