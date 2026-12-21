// =============================================================================
// shared/directives/swipe-dismiss.directive.ts — Mobile Bottom-Sheet Swipe Gesture
// =============================================================================
import { Directive, ElementRef, EventEmitter, Input, NgZone, OnDestroy, OnInit, Output } from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

@Directive({
  selector: '[appSwipeDismiss]',
  standalone: true
})
export class SwipeDismissDirective implements OnInit, OnDestroy {
  @Input() swipeDismissEnabled = true;
  @Output() dismissed = new EventEmitter<void>();

  private startX = 0;
  private startY = 0;
  private startTime = 0;
  private currentDy = 0;
  private tracking = false;
  private dragging = false;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngOnInit(): void {
    this.zone.runOutsideAngular(() => {
      const host = this.el.nativeElement;
      host.addEventListener('touchstart', this.onTouchStart, { passive: true });
      host.addEventListener('touchmove', this.onTouchMove, { passive: false });
      host.addEventListener('touchend', this.onTouchEnd, { passive: true });
      host.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
    });
  }

  ngOnDestroy(): void {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    const host = this.el.nativeElement;
    host.removeEventListener('touchstart', this.onTouchStart);
    host.removeEventListener('touchmove', this.onTouchMove);
    host.removeEventListener('touchend', this.onTouchEnd);
    host.removeEventListener('touchcancel', this.onTouchEnd);
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (!this.swipeDismissEnabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    this.startX = t.clientX;
    this.startY = t.clientY;
    this.startTime = performance.now();
    this.currentDy = 0;
    this.dragging = false;
    this.tracking = !this.isScrolledDown(e.target as HTMLElement | null);
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = t.clientY - this.startY;
    const dx = t.clientX - this.startX;

    if (!this.dragging) {
      if (dy <= 6) {
        if (Math.abs(dx) > 10 || dy < -6) this.tracking = false;
        return;
      }
      if (Math.abs(dx) > dy) {
        this.tracking = false;
        return;
      }
      this.dragging = true;
      this.el.nativeElement.style.transition = 'none';
    }

    if (dy > 0) {
      e.preventDefault();
      this.currentDy = dy;
      this.el.nativeElement.style.transform = `translate3d(0, ${dy}px, 0)`;
    }
  };

  private readonly onTouchEnd = (): void => {
    if (!this.tracking) return;
    this.tracking = false;
    if (!this.dragging) return;
    this.dragging = false;

    const host = this.el.nativeElement;
    const elapsed = Math.max(1, performance.now() - this.startTime);
    const velocity = this.currentDy / elapsed;
    const shouldDismiss = this.currentDy >= 72 || velocity >= 0.55;

    if (shouldDismiss) {
      if (reducedMotionEnabled()) {
        host.style.transform = '';
        host.style.transition = '';
        this.zone.run(() => this.dismissed.emit());
        return;
      }
      if (this.settleTimer) clearTimeout(this.settleTimer);
      host.style.transition = 'transform 160ms cubic-bezier(0.4, 0, 1, 1)';
      host.style.transform = 'translate3d(0, 100%, 0)';
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        host.style.transform = '';
        host.style.transition = '';
        this.zone.run(() => this.dismissed.emit());
      }, 150);
    } else {
      if (this.settleTimer) clearTimeout(this.settleTimer);
      host.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
      host.style.transform = 'translate3d(0, 0, 0)';
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        host.style.transform = '';
        host.style.transition = '';
      }, 190);
    }
  };

  private isScrolledDown(target: HTMLElement | null): boolean {
    const host = this.el.nativeElement;
    let node = target;
    while (node && node !== host) {
      if (node.scrollHeight > node.clientHeight + 2 && node.scrollTop > 0) {
        return true;
      }
      node = node.parentElement;
    }
    return host.scrollTop > 0;
  }
}
