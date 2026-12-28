// =============================================================================
// shared/ui/ui-section-nav.component.ts — Floating Glass Pill Section-Spy Rail
// Smooth section-to-section navigation for long multi-band pages.
// =============================================================================
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  SimpleChanges
} from '@angular/core';

import { SlidingTabsDirective } from '../directives/sliding-tabs.directive';
import { reducedMotionEnabled } from '../animations/smart-animations';
import { MotionEnterDirective } from '../animations';

export interface SectionNavItem {
  id: string;
  label: string;
  icon?: string;
}

@Component({
  selector: 'app-ui-section-nav',
  standalone: true,
  imports: [SlidingTabsDirective, MotionEnterDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sections.length > 1) {
      <nav class="ui-sec-nav" appMotionEnter="down" [motionDistance]="8" motionSpring="snappy" aria-label="Jump to section">
        <div class="ui-sec-pill" appSlidingTabs role="tablist">
          @for (sec of sections; track trackById($index, sec)) {
            <button
              type="button"
              role="tab"
              class="ui-sec-btn"
              [class.active]="activeId === sec.id"
              [attr.aria-selected]="activeId === sec.id"
              (click)="jumpTo(sec.id)">
              @if (sec.icon) {
                <span class="mat-i ui-sec-ic" aria-hidden="true">{{ sec.icon }}</span>
              }
              <span>{{ sec.label }}</span>
            </button>
          }
        </div>
      </nav>
    }
    `,
  styles: [`
    :host {
      display: block;
      position: sticky;
      top: var(--sticky-top, 84px);
      z-index: 60;
      margin-bottom: 14px;
      pointer-events: none;
    }

    .ui-sec-nav {
      display: flex;
      justify-content: flex-start;
      max-width: 100%;
    }

    .ui-sec-pill {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 4px;
      max-width: 100%;
      overflow-x: auto;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      border-radius: var(--radius-pill, 999px);
      background: rgba(255, 255, 255, 0.84);
      backdrop-filter: blur(14px) saturate(160%);
      -webkit-backdrop-filter: blur(14px) saturate(160%);
      border: 1px solid var(--border, rgba(15, 23, 42, 0.08));
      box-shadow: var(--shadow-sm);
      position: relative;

      &::-webkit-scrollbar { display: none; }
    }

    .ui-sec-btn {
      position: relative;
      z-index: 1;
      border: 0;
      background: transparent;
      color: var(--text-secondary);
      font-family: var(--font-sans);
      font-size: 0.78rem;
      font-weight: 600;
      padding: 6px 13px;
      min-height: 30px;
      border-radius: var(--radius-pill, 999px);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      transition: color 180ms var(--ease-ui), transform 140ms var(--ease-ui);

      &:hover:not(.active) {
        color: var(--text-primary);
      }

      &:active {
        transform: scale(0.96);
      }

      &.active {
        color: var(--text-on-primary, #FFFFFF);
        background: var(--sidebar-bg, #0B172A);
      }
    }

    .ui-sec-pill.has-sliding-pill::before {
      background: var(--sidebar-bg, #0B172A);
      box-shadow: 0 3px 10px rgba(11, 23, 42, 0.18);
    }

    .ui-sec-pill.has-sliding-pill .ui-sec-btn.active {
      background: transparent;
    }

    .ui-sec-ic {
      font-family: var(--font-icon);
      font-size: 15px;
      line-height: 1;
      opacity: 0.85;
    }

    @media (max-width: 768px) {
      :host {
        margin-bottom: 10px;
      }

      .ui-sec-pill {
        width: 100%;
      }

      .ui-sec-btn {
        min-height: 34px;
        padding: 6px 12px;
      }
    }
  `]
})
export class UiSectionNavComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  @Input() sections: SectionNavItem[] = [];
  activeId = '';

  private observer: IntersectionObserver | null = null;
  private domObserver: MutationObserver | null = null;
  private observedIds = new Set<string>();
  private scrollRoot: HTMLElement | null = null;
  private rafId: number | null = null;
  private suppressSpyUntil = 0;
  private detachUserCancel: (() => void) | null = null;

  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.activeId = this.sections[0]?.id || '';
  }

  ngAfterViewInit(): void {
    if (!this.activeId && this.sections.length) {
      this.activeId = this.sections[0].id;
      this.cdr.markForCheck();
    }
    this.setupObserver();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['sections'] && !changes['sections'].firstChange) {
      if (!this.sections.some(s => s.id === this.activeId)) {
        this.activeId = this.sections[0]?.id || '';
      }
      this.setupObserver();
    }
  }

  ngOnDestroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.detachUserCancel?.();
    this.detachUserCancel = null;
    this.observer?.disconnect();
    this.observer = null;
    this.domObserver?.disconnect();
    this.domObserver = null;
  }

  trackById(_: number, item: SectionNavItem): string {
    return item.id;
  }

  jumpTo(id: string): void {
    const target = document.getElementById(id);
    if (!target) return;

    this.activeId = id;
    this.suppressSpyUntil = performance.now() + 700;
    this.cdr.markForCheck();

    const root = this.el.nativeElement.closest('.page-content') as HTMLElement | null;
    if (!root) {
      target.scrollIntoView({ behavior: reducedMotionEnabled() ? 'auto' : 'smooth', block: 'start' });
      return;
    }

    const stickyOffset = this.getStickyOffset();
    const targetRect = target.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const desiredTop = Math.max(0, root.scrollTop + (targetRect.top - rootRect.top) - stickyOffset - 44);

    if (reducedMotionEnabled()) {
      root.scrollTop = desiredTop;
      return;
    }

    this.animateScroll(root, desiredTop);
  }

  private getStickyOffset(): number {
    const header = document.querySelector<HTMLElement>('.app-header');
    if (header) {
      return Math.max(60, Math.round(header.getBoundingClientRect().bottom + 12));
    }
    const hostTop = parseFloat(getComputedStyle(this.el.nativeElement).top);
    return Number.isFinite(hostTop) && hostTop > 0 ? hostTop : 84;
  }

  private animateScroll(container: HTMLElement, targetTop: number): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.detachUserCancel?.();
    const startTop = container.scrollTop;
    const delta = targetTop - startTop;
    if (Math.abs(delta) < 2) return;

    const duration = Math.min(540, Math.max(260, Math.abs(delta) * 0.35));
    const startTime = performance.now();

    const cancelOnUser = () => {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.detachUserCancel?.();
      this.detachUserCancel = null;
    };

    this.detachUserCancel = () => {
      container.removeEventListener('wheel', cancelOnUser);
      container.removeEventListener('touchstart', cancelOnUser);
    };

    container.addEventListener('wheel', cancelOnUser, { passive: true, once: true });
    container.addEventListener('touchstart', cancelOnUser, { passive: true, once: true });

    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 4);
        container.scrollTop = startTop + delta * eased;
        if (t < 1) {
          this.rafId = requestAnimationFrame(step);
        } else {
          this.rafId = null;
          this.detachUserCancel?.();
          this.detachUserCancel = null;
        }
      };
      this.rafId = requestAnimationFrame(step);
    });
  }

  private setupObserver(): void {
    this.observer?.disconnect();
    this.domObserver?.disconnect();
    this.observedIds.clear();
    if (typeof IntersectionObserver === 'undefined' || this.sections.length === 0) return;

    this.zone.runOutsideAngular(() => {
      this.scrollRoot = this.el.nativeElement.closest('.page-content') as HTMLElement | null;
      const visibleRatios = new Map<string, number>();

      this.observer = new IntersectionObserver(
        (entries) => {
          if (performance.now() < this.suppressSpyUntil) return;
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).id;
            if (entry.isIntersecting) {
              visibleRatios.set(id, entry.intersectionRatio);
            } else {
              visibleRatios.delete(id);
            }
          }
          if (visibleRatios.size === 0) return;
          let bestId = this.activeId;
          let bestScore = -1;
          for (const sec of this.sections) {
            const score = visibleRatios.get(sec.id) ?? -1;
            if (score > bestScore) {
              bestScore = score;
              bestId = sec.id;
            }
          }
          if (bestId && bestId !== this.activeId) {
            this.zone.run(() => {
              this.activeId = bestId;
              this.cdr.markForCheck();
            });
          }
        },
        {
          root: this.scrollRoot,
          rootMargin: '-120px 0px -45% 0px',
          threshold: [0, 0.15, 0.35, 0.6, 1]
        }
      );

      const attachMissing = () => {
        for (const sec of this.sections) {
          if (this.observedIds.has(sec.id)) continue;
          const node = document.getElementById(sec.id);
          if (node) {
            this.observer?.observe(node);
            this.observedIds.add(sec.id);
          }
        }
        if (this.observedIds.size >= this.sections.length) {
          this.domObserver?.disconnect();
          this.domObserver = null;
        }
      };

      requestAnimationFrame(() => {
        attachMissing();
        if (this.observedIds.size < this.sections.length && this.scrollRoot && typeof MutationObserver !== 'undefined') {
          this.domObserver = new MutationObserver(() => attachMissing());
          this.domObserver.observe(this.scrollRoot, { childList: true, subtree: true });
        }
      });
    });
  }
}
