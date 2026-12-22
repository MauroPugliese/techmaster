// =============================================================================
// shared/animations/directives/motion-spotlight.directive.ts
// Pointer-tracking radial spotlight & border highlight using CSS custom props.
// Automatically adapts to light surfaces and dark navy anchor cards via token.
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
import { isCoarsePointer } from '../motion-tokens';
import { reducedMotionEnabled } from '../smart-animations';

@Directive({
  selector: '[appMotionSpotlight]',
  standalone: true
})
export class MotionSpotlightDirective {
  /** 'light' for white/subtle cards, 'dark' for dark-navy anchor/sidebar tiles. */
  @Input('appMotionSpotlight') variant: 'light' | 'dark' | '' = 'light';
  /** Enable subtle animated border sheen on hover. */
  @Input() motionBorderGlow = false;

  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private rafId: number | null = null;

  constructor() {
    afterNextRender(() => this.bind());
  }

  private bind(): void {
    const host = this.el.nativeElement;
    if (isCoarsePointer()) return;

    const isDark = this.variant === 'dark';
    host.classList.add(isDark ? 'motion-spotlight-dark' : 'motion-spotlight-host');
    if (this.motionBorderGlow) {
      host.classList.add('motion-border-glow');
    }

    let lastX = 0;
    let lastY = 0;

    const flush = () => {
      this.rafId = null;
      if (reducedMotionEnabled()) {
        host.classList.remove('is-spotlight-active');
        return;
      }
      const rect = host.getBoundingClientRect();
      const x = ((lastX - rect.left) / Math.max(1, rect.width)) * 100;
      const y = ((lastY - rect.top) / Math.max(1, rect.height)) * 100;
      host.style.setProperty('--spot-x', `${x.toFixed(1)}%`);
      host.style.setProperty('--spot-y', `${y.toFixed(1)}%`);
    };

    const onMove = (e: PointerEvent) => {
      if (reducedMotionEnabled()) {
        host.classList.remove('is-spotlight-active');
        return;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      if (this.rafId === null) {
        this.rafId = requestAnimationFrame(flush);
      }
    };

    const onEnter = (e: PointerEvent) => {
      if (reducedMotionEnabled()) {
        host.classList.remove('is-spotlight-active');
        return;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      flush();
      host.classList.add('is-spotlight-active');
    };

    const onLeave = () => {
      host.classList.remove('is-spotlight-active');
    };

    this.zone.runOutsideAngular(() => {
      host.addEventListener('pointerenter', onEnter, { passive: true });
      host.addEventListener('pointermove', onMove, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });
      host.addEventListener('pointercancel', onLeave, { passive: true });

      this.destroyRef.onDestroy(() => {
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        host.classList.remove('is-spotlight-active');
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerleave', onLeave);
        host.removeEventListener('pointercancel', onLeave);
      });
    });
  }
}
