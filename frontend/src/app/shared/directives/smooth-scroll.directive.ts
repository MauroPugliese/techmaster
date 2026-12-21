// =============================================================================
// shared/directives/smooth-scroll.directive.ts — Zone-Free Native Scroll Helper
// Restores native browser compositor scrolling (no non-passive wheel hijack).
// =============================================================================
import { Directive, ElementRef } from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

@Directive({
  selector: '[appSmoothScroll]',
  standalone: true
})
export class SmoothScrollDirective {
  constructor(private el: ElementRef<HTMLElement>) {}

  scrollToTop(smooth = true): void {
    const host = this.el.nativeElement;
    host.scrollTo({
      top: 0,
      behavior: smooth && !reducedMotionEnabled() ? 'smooth' : 'auto'
    });
  }

  stop(): void {
    // Native compositor scrolling stops automatically without manual rAF cleanup.
  }
}
