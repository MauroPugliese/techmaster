// =============================================================================
// shared/animations/directives/motion-stagger.directive.ts
// Cascading spring entrance for grids, KPI rows, lists & compact tables.
// Caps animated children, skips hidden nodes, clears transforms on finish, and
// sets data-motion-managed="true" so global CSS KPI stagger never doubles up.
// =============================================================================
import {
  DestroyRef,
  Directive,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  SimpleChanges,
  afterNextRender,
  inject
} from '@angular/core';
import { AnimationControls, animate, stagger } from 'motion';
import {
  MOTION_STAGGER,
  MotionSpringPreset,
  clearResidualMotionStyles,
  createSpring
} from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionStagger]',
  standalone: true
})
export class MotionStaggerDirective implements OnChanges {
  /** Optional selector matching children to stagger; defaults to direct children. */
  @Input('appMotionStagger') childSelector = '';
  /** Delay step between consecutive elements in milliseconds. */
  @Input() motionStaggerStep = MOTION_STAGGER.baseMs;
  /** Maximum number of visible items to stagger so large tables stay instant. */
  @Input() motionStaggerMax = MOTION_STAGGER.maxItems;
  /** Initial delay before the first child animates (ms). */
  @Input() motionStaggerDelay = 0;
  /** Vertical offset in pixels. */
  @Input() motionStaggerDistance = 12;
  /** Initial scale factor. */
  @Input() motionStaggerScale = 0.975;
  /** Spring preset name. */
  @Input() motionStaggerSpring: MotionSpringPreset = 'snappy';
  /** Change this key (e.g. active filter/tab/count) to replay the cascade. */
  @Input() motionStaggerKey: unknown;

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private initialized = false;
  private replayRaf: number | null = null;

  constructor() {
    this.el.nativeElement.setAttribute('data-motion-managed', 'true');
    afterNextRender(() => {
      this.initialized = true;
      this.runCascade();
    });
    this.destroyRef.onDestroy(() => {
      if (this.replayRaf !== null) cancelAnimationFrame(this.replayRaf);
      this.controls?.stop();
      this.controls = null;
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.initialized) return;
    if ('motionStaggerKey' in changes && !changes['motionStaggerKey'].firstChange) {
      if (this.replayRaf !== null) cancelAnimationFrame(this.replayRaf);
      this.replayRaf = requestAnimationFrame(() => {
        this.replayRaf = null;
        this.runCascade();
      });
    }
  }

  private getTargets(): HTMLElement[] {
    const host = this.el.nativeElement;
    const raw: HTMLElement[] = this.childSelector
      ? Array.from(host.querySelectorAll<HTMLElement>(this.childSelector))
      : Array.from(host.children).filter((n): n is HTMLElement => n instanceof HTMLElement);

    return raw
      .filter(node => {
        if (node.hidden || node.classList.contains('cdk-drag-placeholder')) return false;
        const style = getComputedStyle(node);
        return style.display !== 'none' && style.visibility !== 'hidden';
      })
      .slice(0, Math.max(1, this.motionStaggerMax));
  }

  private runCascade(): void {
    this.controls?.stop();
    this.controls = null;

    const targets = this.getTargets();
    if (targets.length === 0) return;

    if (reducedMotionEnabled()) {
      targets.forEach(clearResidualMotionStyles);
      return;
    }

    const dist = this.motionStaggerDistance;
    const scale = this.motionStaggerScale;
    const stepS = Math.max(0.016, this.motionStaggerStep / 1000);
    const delayS = Math.max(0, this.motionStaggerDelay / 1000);

    this.zone.runOutsideAngular(() => {
      for (const el of targets) {
        el.style.willChange = 'transform, opacity';
      }
      this.controls = animate(
        targets,
        {
          opacity: [0, 1],
          transform: [
            `translate3d(0, ${dist}px, 0) scale(${scale})`,
            'translate3d(0, 0, 0) scale(1)'
          ]
        },
        {
          delay: stagger(stepS, { start: delayS }),
          easing: createSpring(this.motionStaggerSpring)
        }
      );
      this.controls.finished
        .then(() => {
          targets.forEach(clearResidualMotionStyles);
          this.controls = null;
        })
        .catch(() => {
          targets.forEach(clearResidualMotionStyles);
          this.controls = null;
        });
    });
  }
}
