// =============================================================================
// shared/animations/directives/motion-copy-morph.directive.ts
// Copy-to-clipboard micro-confirmation: brief spring pop + success accent glow.
// Awaits clipboard write when copyText is provided, guards stale .finished races,
// and restores swapped icon ligature cleanly on reset or destroy.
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
import { clearMotionTransformVars, createSpring } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionCopyMorph]',
  standalone: true
})
export class MotionCopyMorphDirective {
  /** Optional text to copy directly; if omitted, only plays confirmation morph. */
  @Input('appMotionCopyMorph') copyText: string | null | undefined = '';
  /** Duration of the copied confirmation state in ms. */
  @Input() copyResetMs = 1500;
  /** Material icon ligature to show while copied (optional). */
  @Input() copySuccessIcon = 'check';

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private controls: AnimationControls | null = null;
  private timer: number | null = null;
  private originalIconText: string | null = null;
  private swappedIconEl: HTMLElement | null = null;
  private destroyed = false;
  private runId = 0;

  constructor() {
    afterNextRender(() => this.bind());
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.runId++;
      if (this.timer !== null) {
        window.clearTimeout(this.timer);
        this.timer = null;
      }
      this.controls?.stop();
      this.controls = null;
      this.restoreIconAndClass();
      clearMotionTransformVars(this.el.nativeElement);
    });
  }

  private restoreIconAndClass(): void {
    this.el.nativeElement.classList.remove('is-copied');
    if (this.swappedIconEl && this.originalIconText !== null) {
      this.swappedIconEl.textContent = this.originalIconText;
    }
    this.swappedIconEl = null;
    this.originalIconText = null;
  }

  private bind(): void {
    const host = this.el.nativeElement;

    const onClick = () => {
      if (this.copyText && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(this.copyText)
          .then(() => {
            if (!this.destroyed) this.triggerFeedback(host);
          })
          .catch(() => {});
        return;
      }
      this.triggerFeedback(host);
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('click', onClick, { passive: true });
      this.destroyRef.onDestroy(() => host.removeEventListener('click', onClick));
    });
  }

  private triggerFeedback(host: HTMLElement): void {
    if (this.destroyed) return;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }

    host.classList.add('is-copied');

    const iconEl = host.querySelector<HTMLElement>('.mat-i, .btn-icon');
    if (iconEl && this.copySuccessIcon && iconEl.children.length === 0) {
      if (this.originalIconText === null) {
        this.originalIconText = iconEl.textContent ?? '';
        this.swappedIconEl = iconEl;
      }
      iconEl.textContent = this.copySuccessIcon;
    }

    if (!reducedMotionEnabled()) {
      const myRun = ++this.runId;
      this.controls?.stop();
      const ctrl = animate(
        host,
        { scale: [0.92, 1.06, 1] },
        { easing: createSpring('bouncy') }
      );
      this.controls = ctrl;
      ctrl.finished.then(() => {
        if (this.destroyed || this.runId !== myRun) return;
        clearMotionTransformVars(host);
        this.controls = null;
      });
    }

    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.restoreIconAndClass();
    }, Math.max(600, this.copyResetMs));
  }
}
