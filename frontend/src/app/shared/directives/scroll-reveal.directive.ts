// =============================================================================
// shared/directives/scroll-reveal.directive.ts — Zone-Free Scroll Reveal
// Uses a single shared IntersectionObserver to add .is-revealed once.
// Respects prefers-reduced-motion: reduce (shows immediately).
// =============================================================================
import { AfterViewInit, Directive, ElementRef, Input, NgZone, OnDestroy } from '@angular/core';
import { reducedMotionEnabled } from '../animations/smart-animations';

interface SharedObserverEntry {
  observer: IntersectionObserver;
  callbacks: WeakMap<Element, () => void>;
}

const sharedObservers = new WeakMap<Element | Document, SharedObserverEntry>();

function getSharedObserver(root: Element | null): SharedObserverEntry {
  const key: Element | Document = root ?? document;
  const existing = sharedObservers.get(key);
  if (existing) return existing;

  const callbacks = new WeakMap<Element, () => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const cb = callbacks.get(entry.target);
        if (cb) {
          cb();
          callbacks.delete(entry.target);
        }
        observer.unobserve(entry.target);
      }
    },
    {
      root,
      threshold: 0.04,
      rootMargin: '0px 0px -16px 0px'
    }
  );

  const bundle = { observer, callbacks };
  sharedObservers.set(key, bundle);
  return bundle;
}

@Directive({
  selector: '[appScrollReveal]',
  standalone: true
})
export class ScrollRevealDirective implements AfterViewInit, OnDestroy {
  @Input() srDelay = 0;

  private cleanup: (() => void) | null = null;
  private raf1: number | null = null;
  private raf2: number | null = null;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    const host = this.el.nativeElement;
    if (this.srDelay > 0) {
      host.style.setProperty('--sr-delay', `${Math.min(this.srDelay, 320)}ms`);
    }

    if (reducedMotionEnabled() || typeof IntersectionObserver === 'undefined') {
      host.classList.add('is-revealed');
      return;
    }

    host.classList.add('sr-item');

    this.zone.runOutsideAngular(() => {
      const root = host.closest('.page-content');
      const rect = host.getBoundingClientRect();
      const rootRect = root ? root.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };

      if (rect.top < rootRect.bottom - 16 && rect.bottom > rootRect.top) {
        this.raf1 = requestAnimationFrame(() => {
          this.raf2 = requestAnimationFrame(() => {
            host.classList.add('is-revealed');
          });
        });
        return;
      }

      const bundle = getSharedObserver(root);
      const reveal = () => host.classList.add('is-revealed');
      bundle.callbacks.set(host, reveal);
      bundle.observer.observe(host);

      this.cleanup = () => {
        bundle.callbacks.delete(host);
        bundle.observer.unobserve(host);
      };
    });
  }

  ngOnDestroy(): void {
    if (this.raf1 !== null) cancelAnimationFrame(this.raf1);
    if (this.raf2 !== null) cancelAnimationFrame(this.raf2);
    this.cleanup?.();
    this.cleanup = null;
  }
}
