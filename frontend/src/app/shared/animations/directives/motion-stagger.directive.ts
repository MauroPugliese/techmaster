// =============================================================================
// shared/animations/directives/motion-stagger.directive.ts
// Cascading spring entrance for grids, KPI rows, lists & compact tables.
// Uses numeric Motion One transform props, handles async DOM arrival, guards
// stale .finished races, and preserves active hover/tilt transforms on children.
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
  @Input() motionStaggerStep: number = MOTION_STAGGER.baseMs;
  /** Maximum number of visible items to stagger so large tables stay instant. */
  @Input() motionStaggerMax: number = MOTION_STAGGER.maxItems;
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
  private lastTargets: HTMLElement[] = [];
  private initialized = false;
  private destroyed = false;
  private runId = 0;
  private replayRaf: number | null = null;
  private asyncObserver: MutationObserver | null = null;

  constructor() {
    this.el.nativeElement.setAttribute('data-motion-managed', 'true');
    afterNextRender(() => {
      this.initialized = true;
      this.runCascade(true);
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.runId++;
      if (this.replayRaf !== null) {
        cancelAnimationFrame(this.replayRaf);
        this.replayRaf = null;
      }
      this.disconnectAsyncObserver();
      this.controls?.stop();
      this.controls = null;
      this.lastTargets.forEach(t => clearResidualMotionStyles(t, { preserveTransformIfActive: true }));
      this.lastTargets = [];
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.initialized || this.destroyed) return;
    if ('motionStaggerKey' in changes && !changes['motionStaggerKey'].firstChange) {
      this.disconnectAsyncObserver();
      this.zone.runOutsideAngular(() => {
        if (this.replayRaf !== null) cancelAnimationFrame(this.replayRaf);
        this.replayRaf = requestAnimationFrame(() => {
          this.replayRaf = null;
          this.runCascade(false);
        });
      });
    }
  }

  private disconnectAsyncObserver(): void {
    this.asyncObserver?.disconnect();
    this.asyncObserver = null;
  }

  private observeAsyncArrival(): void {
    if (this.asyncObserver || this.destroyed || typeof MutationObserver === 'undefined') return;
    const host = this.el.nativeElement;
    this.zone.runOutsideAngular(() => {
      this.asyncObserver = new MutationObserver(() => {
        if (this.destroyed) {
          this.disconnectAsyncObserver();
          return;
        }
        const targets = this.getTargets();
        if (targets.length > 0) {
          this.disconnectAsyncObserver();
          this.runCascade(false);
        }
      });
      this.asyncObserver.observe(host, {
        childList: true,
        subtree: Boolean(this.childSelector)
      });
    });
  }

  private getTargets(): HTMLElement[] {
    const host = this.el.nativeElement;
    const raw: HTMLElement[] = this.childSelector
      ? Array.from(host.querySelectorAll<HTMLElement>(this.childSelector))
      : Array.from(host.children).filter((n): n is HTMLElement => n instanceof HTMLElement);

    return raw
      .filter(node => {
        if (node.hidden || node.classList.contains('cdk-drag-placeholder') || node.hasAttribute('data-motion-indicator')) {
          return false;
        }
        const style = getComputedStyle(node);
        return style.display !== 'none' && style.visibility !== 'hidden';
      })
      .slice(0, Math.max(1, this.motionStaggerMax));
  }

  private emitDone(): void {
    this.el.nativeElement.dispatchEvent(new CustomEvent('motion-stagger-done'));
  }

  private runCascade(watchIfEmpty: boolean): void {
    if (this.destroyed) return;
    this.runId++;
    const myRun = this.runId;

    this.controls?.stop();
    this.controls = null;
    if (this.lastTargets.length > 0) {
      this.lastTargets.forEach(t => clearResidualMotionStyles(t, { preserveTransformIfActive: true }));
      this.lastTargets = [];
    }

    const targets = this.getTargets();
    if (targets.length === 0) {
      if (watchIfEmpty) {
        this.observeAsyncArrival();
      }
      return;
    }

    if (reducedMotionEnabled()) {
      targets.forEach(t => clearResidualMotionStyles(t, { preserveTransformIfActive: true }));
      this.emitDone();
      return;
    }

    this.disconnectAsyncObserver();
    this.lastTargets = targets;

    const dist = this.motionStaggerDistance;
    const scale = this.motionStaggerScale;
    const stepS = Math.max(0.016, this.motionStaggerStep / 1000);
    const delayS = Math.max(0, this.motionStaggerDelay / 1000);

    this.zone.runOutsideAngular(() => {
      for (const el of targets) {
        el.style.willChange = 'transform, opacity';
      }
      const ctrl = animate(
        targets,
        {
          opacity: [0, 1],
          y: [dist, 0],
          scale: [scale, 1]
        },
        {
          delay: stagger(stepS, { start: delayS }),
          easing: createSpring(this.motionStaggerSpring)
        }
      );
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        targets.forEach(t => clearResidualMotionStyles(t, { preserveTransformIfActive: true }));
        this.lastTargets = [];
        this.controls = null;
        this.emitDone();
      });
    });
  }
}
