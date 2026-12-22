// =============================================================================
// shared/animations/directives/motion-copy-morph.directive.ts
// Copy-to-clipboard micro-confirmation: brief spring pop + success accent glow.
// Pairs seamlessly with Material Icons ligatures (optional icon text morph).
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
import { createSpring } from '../motion-tokens';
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

  constructor() {
    afterNextRender(() => this.bind());
    this.destroyRef.onDestroy(() => {
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.controls?.stop();
    });
  }

  private bind(): void {
    const host = this.el.nativeElement;

    const onClick = () => {
      if (this.copyText && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(this.copyText).catch(() => {});
      }
      this.triggerFeedback(host);
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('click', onClick, { passive: true });
      this.destroyRef.onDestroy(() => host.removeEventListener('click', onClick));
    });
  }

  private triggerFeedback(host: HTMLElement): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }

    host.classList.add('is-copied');

    const iconEl = host.querySelector<HTMLElement>('.mat-i, .btn-icon');
    if (iconEl && this.copySuccessIcon) {
      if (this.originalIconText === null) {
        this.originalIconText = iconEl.textContent ?? '';
      }
      iconEl.textContent = this.copySuccessIcon;
    }

    if (!reducedMotionEnabled()) {
      this.controls?.stop();
      this.controls = animate(
        host,
        { transform: ['scale(0.92)', 'scale(1.06)', 'scale(1)'] },
        { easing: createSpring('bouncy') }
      );
      this.controls.finished
        .then(() => {
          host.style.removeProperty('transform');
          this.controls = null;
        })
        .catch(() => {
          host.style.removeProperty('transform');
          this.controls = null;
        });
    }

    this.timer = window.setTimeout(() => {
      host.classList.remove('is-copied');
      if (iconEl && this.originalIconText !== null) {
        iconEl.textContent = this.originalIconText;
        this.originalIconText = null;
      }
      this.timer = null;
    }, Math.max(600, this.copyResetMs));
  }
}
