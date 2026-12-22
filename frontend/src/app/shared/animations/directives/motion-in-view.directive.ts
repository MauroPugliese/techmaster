// =============================================================================
// shared/animations/directives/motion-in-view.directive.ts
// Scroll-triggered viewport reveal using Motion One `inView()` + numeric spring.
// Uses CSS pending class (reset automatically in print & reduced motion) and
// detects the nearest scrollable ancestor safely.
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
  createSpring,
  findScrollRoot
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
  @Input() motionInViewAmount: 'any' | 'all' | number = 'any';
  @Input() motionInViewSpring: MotionSpringPreset = 'smooth';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private stopInView: (() => void) | null = null;
  private controls: AnimationControls | null = null;
  private played = false;
  private destroyed = false;
  private runId = 0;

  constructor() {
    afterNextRender(() => this.setup());
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.runId++;
      this.stopInView?.();
      this.stopInView = null;
      this.controls?.stop();
      this.controls = null;
      this.el.nativeElement.classList.remove('motion-in-view-pending');
      clearResidualMotionStyles(this.el.nativeElement);
    });
  }

  private setup(): void {
    const host = this.el.nativeElement;
    if (this.destroyed || reducedMotionEnabled() || typeof IntersectionObserver === 'undefined') {
      host.classList.remove('motion-in-view-pending');
      clearResidualMotionStyles(host);
      return;
    }

    const root = findScrollRoot(host);
    const rect = host.getBoundingClientRect();
    const rootRect = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight, height: window.innerHeight };
    const rootHeight = rootRect.height || window.innerHeight;

    const play = () => {
      if (this.played || this.destroyed) return;
      this.played = true;
      this.stopInView?.();
      this.stopInView = null;
      host.classList.remove('motion-in-view-pending');

      if (reducedMotionEnabled()) {
        clearResidualMotionStyles(host);
        return;
      }

      const myRun = ++this.runId;
      host.style.willChange = 'transform, opacity';
      const ctrl = animate(
        host,
        {
          opacity: [0, 1],
          y: [this.motionInViewDistance, 0],
          scale: [this.motionInViewScale, 1]
        },
        {
          delay: Math.max(0, this.motionInViewDelay) / 1000,
          easing: createSpring(this.motionInViewSpring)
        }
      );
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        clearResidualMotionStyles(host);
        this.controls = null;
      });
    };

    this.zone.runOutsideAngular(() => {
      // Already visible or hidden inside a collapsed/zero-size container? Reveal safely.
      const isZeroSize = rect.width === 0 && rect.height === 0;
      if (isZeroSize || (rect.top < rootRect.bottom + 24 && rect.bottom > rootRect.top)) {
        play();
        return;
      }

      const effectiveAmount: 'any' | 'all' | number =
        typeof this.motionInViewAmount === 'number'
          ? (rect.height > rootHeight * 0.7 ? 'any' : Math.min(this.motionInViewAmount, 0.05))
          : this.motionInViewAmount === 'all' && rect.height > rootHeight * 0.85
            ? 'any'
            : this.motionInViewAmount;

      host.classList.add('motion-in-view-pending');

      this.stopInView = inView(
        host,
        () => {
          play();
        },
        {
          root: root ?? undefined,
          amount: effectiveAmount
        }
      );
    });
  }
}
