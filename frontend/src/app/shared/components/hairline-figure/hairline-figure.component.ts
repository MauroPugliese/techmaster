// =============================================================================
// shared/components/hairline-figure/hairline-figure.component.ts
// Interactive isometric single-stroke SVG figure (inspired by @lucasmarkes/hairline)
// Zero external dependencies, k=100 c=18 spring physics, offscreen IO sleep,
// and strictly static under prefers-reduced-motion: reduce.
// =============================================================================
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnDestroy,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { reducedMotionEnabled } from '../../animations/smart-animations';

export type HairlineVariant =
  | 'hexapod-bay'
  | 'bay-console'
  | 'avionics-compass'
  | 'bay-nominal'
  | 'hardware-original'
  | 'blueprint-doc'
  | 'shift-radar';

@Component({
  selector: 'app-hairline-figure',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div #host
     class="hl-wrap"
     [class.hl-dark]="tone === 'dark'"
     [style.width.px]="size"
     [style.height.px]="heightPx"
     aria-hidden="true">

  <svg [ngSwitch]="variant"
       viewBox="0 0 200 156"
       fill="none"
       class="hl-svg"
       stroke-linecap="round"
       stroke-linejoin="round"
       [attr.width]="size"
       [attr.height]="heightPx">

    <!-- 1. Hexapod Motion Simulator Bay (Auth Showcase) -->
    <ng-container *ngSwitchCase="'hexapod-bay'">
      <!-- Isometric floor reference grid -->
      <path d="M28 118 L100 148 L172 118 L100 88 Z" class="hl-ink-muted" stroke-width="1" />
      <path d="M52 108 L124 138 M76 98 L148 128 M52 128 L124 98 M76 138 L148 108" class="hl-ink-faint" stroke-width="0.9" />
      <!-- Base ring -->
      <polygon points="100,98 144,116 100,134 56,116" class="hl-ink" stroke-width="1.35" />
      <!-- 6 hydraulic actuator struts (static anchor lines) -->
      <g #layerA class="hl-layer">
        <path d="M68 112 L82 76 M68 112 L94 82 M100 128 L94 82 M100 128 L118 82 M132 112 L118 82 M132 112 L106 76"
              class="hl-ink-soft" stroke-width="1.25" />
      </g>
      <!-- Upper cockpit deck & cobalt avionics canopy arc -->
      <g #layerB class="hl-layer">
        <polygon points="100,40 146,59 100,78 54,59" class="hl-ink" stroke-width="1.35" />
        <path d="M54 59 L54 70 L100 89 L146 70 L146 59" class="hl-ink" stroke-width="1.35" />
        <path d="M100 78 L100 89" class="hl-ink" stroke-width="1.2" />
        <!-- Isometric simulator cab shell -->
        <polygon points="100,22 130,35 126,56 100,67 74,56 70,35" class="hl-ink" stroke-width="1.35" />
        <path d="M74 56 L100 45 L126 56 M100 22 L100 45" class="hl-ink-faint" stroke-width="1" />
        <!-- Single cobalt accent stroke: active flight deck visor -->
        <path d="M77 39 Q100 50 123 39 L120 47 Q100 57 80 47 Z" class="hl-accent" stroke-width="1.5" />
        <circle cx="100" cy="31" r="2.2" class="hl-accent" stroke-width="1.35" />
      </g>
    </ng-container>

    <!-- 2. Bay Console (24h Timeline empty state) -->
    <ng-container *ngSwitchCase="'bay-console'">
      <polygon points="100,98 164,124 100,146 36,120" class="hl-ink-muted" stroke-width="1.1" />
      <g #layerA class="hl-layer">
        <path d="M44 104 L44 54 L100 30 L156 54 L156 104 L100 128 Z" class="hl-ink" stroke-width="1.35" />
        <path d="M44 54 L100 78 L156 54 M100 78 L100 128" class="hl-ink-soft" stroke-width="1.15" />
      </g>
      <g #layerB class="hl-layer">
        <!-- Isometric console screen tracks -->
        <path d="M56 68 L88 82 M56 78 L92 94 M56 88 L82 100" class="hl-ink-faint" stroke-width="1.15" />
        <path d="M112 82 L144 68 M112 94 L144 80 M112 104 L134 94" class="hl-ink-faint" stroke-width="1.15" />
        <!-- Single cobalt accent: active timeline NOW cursor -->
        <path d="M100 44 L100 112" class="hl-accent" stroke-width="1.5" stroke-dasharray="3 3" />
        <path d="M74 58 L126 58" class="hl-accent" stroke-width="1.5" />
        <circle cx="100" cy="58" r="3" class="hl-accent" stroke-width="1.4" />
      </g>
    </ng-container>

    <!-- 3. Avionics Compass (Command Palette empty state) -->
    <ng-container *ngSwitchCase="'avionics-compass'">
      <ellipse cx="100" cy="82" rx="58" ry="38" class="hl-ink" stroke-width="1.35" />
      <ellipse cx="100" cy="82" rx="44" ry="28" class="hl-ink-faint" stroke-width="1" stroke-dasharray="3 4" />
      <g #layerA class="hl-layer">
        <path d="M100 44 L100 54 M100 110 L100 120 M42 82 L56 82 M144 82 L158 82" class="hl-ink" stroke-width="1.35" />
        <path d="M62 58 L69 63 M138 58 L131 63 M62 106 L69 101 M138 106 L131 101" class="hl-ink-soft" stroke-width="1.1" />
      </g>
      <g #layerB class="hl-layer">
        <polygon points="100,56 108,82 100,108 92,82" class="hl-accent" stroke-width="1.5" />
        <circle cx="100" cy="82" r="3.5" class="hl-ink" stroke-width="1.35" />
      </g>
    </ng-container>

    <!-- 4. Bay Nominal (Dashboard all-clear state) -->
    <ng-container *ngSwitchCase="'bay-nominal'">
      <polygon points="100,104 152,126 100,146 48,124" class="hl-ink-muted" stroke-width="1" />
      <g #layerA class="hl-layer">
        <polygon points="100,26 144,44 144,92 100,112 56,92 56,44" class="hl-ink" stroke-width="1.35" />
        <path d="M56 44 L100 62 L144 44 M100 62 L100 112" class="hl-ink-faint" stroke-width="1" />
      </g>
      <g #layerB class="hl-layer">
        <path d="M84 74 L96 86 L120 60" class="hl-accent" stroke-width="2" />
      </g>
    </ng-container>

    <!-- 5. Hardware Original (Simulator replaced components empty state) -->
    <ng-container *ngSwitchCase="'hardware-original'">
      <polygon points="100,104 154,126 100,146 46,124" class="hl-ink-muted" stroke-width="1" />
      <g #layerA class="hl-layer">
        <polygon points="100,44 144,62 100,80 56,62" class="hl-ink" stroke-width="1.35" />
        <path d="M56 62 L56 96 L100 114 L144 96 L144 62 M100 80 L100 114" class="hl-ink" stroke-width="1.35" />
      </g>
      <g #layerB class="hl-layer">
        <rect x="86" y="54" width="28" height="16" rx="3" transform="skewY(-12) translate(-12 19)" class="hl-accent" stroke-width="1.45" />
        <path d="M72 78 L80 82 M72 88 L80 92 M128 78 L120 82 M128 88 L120 92" class="hl-ink-soft" stroke-width="1.2" />
      </g>
    </ng-container>

    <!-- 6. Blueprint Doc (Wiki empty state) -->
    <ng-container *ngSwitchCase="'blueprint-doc'">
      <g #layerA class="hl-layer">
        <polygon points="62,48 126,28 156,96 92,116" class="hl-ink-muted" stroke-width="1.2" />
      </g>
      <g #layerB class="hl-layer">
        <polygon points="50,58 116,38 144,106 78,126" class="hl-ink" stroke-width="1.35" />
        <path d="M70 72 L106 61 M76 85 L118 72 M82 98 L112 89" class="hl-accent" stroke-width="1.45" />
        <path d="M88 110 L104 105" class="hl-ink-soft" stroke-width="1.2" />
      </g>
    </ng-container>

    <!-- 7. Shift Radar (Shifts empty state) -->
    <ng-container *ngSwitchCase="'shift-radar'">
      <ellipse cx="100" cy="84" rx="58" ry="38" class="hl-ink" stroke-width="1.35" />
      <ellipse cx="100" cy="84" rx="38" ry="25" class="hl-ink-faint" stroke-width="1" />
      <ellipse cx="100" cy="84" rx="18" ry="12" class="hl-ink-faint" stroke-width="1" />
      <g #layerA class="hl-layer">
        <path d="M42 84 L158 84 M100 46 L100 122" class="hl-ink-soft" stroke-width="1" />
      </g>
      <g #layerB class="hl-layer">
        <path d="M100 84 L140 62" class="hl-accent" stroke-width="1.75" />
        <circle cx="132" cy="67" r="3" class="hl-accent" stroke-width="1.4" />
        <circle cx="100" cy="84" r="2.8" class="hl-ink" stroke-width="1.3" />
      </g>
    </ng-container>

  </svg>
</div>
  `,
  styles: [`
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }

    .hl-wrap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      user-select: none;
    }

    .hl-svg {
      display: block;
      overflow: visible;
    }

    .hl-layer {
      transform-box: fill-box;
      transform-origin: center;
      will-change: transform;
    }

    .hl-ink { stroke: #334155; }
    .hl-ink-soft { stroke: #64748B; }
    .hl-ink-muted { stroke: #94A3B8; }
    .hl-ink-faint { stroke: #CBD5E1; }
    .hl-accent { stroke: #2563EB; }

    .hl-dark .hl-ink { stroke: rgba(226, 232, 240, 0.82); }
    .hl-dark .hl-ink-soft { stroke: rgba(203, 213, 225, 0.56); }
    .hl-dark .hl-ink-muted { stroke: rgba(148, 163, 184, 0.36); }
    .hl-dark .hl-ink-faint { stroke: rgba(148, 163, 184, 0.2); }
    .hl-dark .hl-accent { stroke: #60A5FA; }
  `]
})
export class HairlineFigureComponent implements AfterViewInit, OnDestroy {
  @Input() variant: HairlineVariant = 'bay-console';
  @Input() tone: 'light' | 'dark' = 'light';
  @Input() size = 140;

  @ViewChild('host') hostRef?: ElementRef<HTMLElement>;
  @ViewChild('layerA') layerARef?: ElementRef<SVGGElement>;
  @ViewChild('layerB') layerBRef?: ElementRef<SVGGElement>;

  private io: IntersectionObserver | null = null;
  private rafId: number | null = null;
  private inView = true;
  private destroyed = false;

  // Spring state (k=100, c=18)
  private tx = 0;
  private ty = 0;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private lastTs = 0;

  private readonly onPointerMove = (ev: PointerEvent) => {
    const el = this.hostRef?.nativeElement;
    if (!el || reducedMotionEnabled()) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = Math.max(-1, Math.min(1, (ev.clientX - cx) / 280));
    const dy = Math.max(-1, Math.min(1, (ev.clientY - cy) / 220));
    this.tx = dx;
    this.ty = dy;
    this.ensureLoop();
  };

  private readonly onPointerLeave = () => {
    this.tx = 0;
    this.ty = 0;
    this.ensureLoop();
  };

  constructor(private zone: NgZone) {}

  get heightPx(): number {
    return Math.round(this.size * 0.78);
  }

  ngAfterViewInit(): void {
    if (typeof window === 'undefined' || reducedMotionEnabled()) return;
    const el = this.hostRef?.nativeElement;
    if (!el) return;

    this.zone.runOutsideAngular(() => {
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
      window.addEventListener('pointerleave', this.onPointerLeave, { passive: true });

      if (typeof IntersectionObserver !== 'undefined') {
        this.io = new IntersectionObserver((entries) => {
          this.inView = entries.some(e => e.isIntersecting);
          if (this.inView) {
            this.ensureLoop();
          } else {
            this.stopLoop();
          }
        }, { threshold: 0.05 });
        this.io.observe(el);
      }
      // Subtle initial settle animation
      this.y = -0.35;
      this.ensureLoop();
    });
  }

  private ensureLoop(): void {
    if (this.destroyed || !this.inView || this.rafId !== null || reducedMotionEnabled()) return;
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this.step);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly step = (ts: number) => {
    this.rafId = null;
    if (this.destroyed || !this.inView || reducedMotionEnabled()) return;

    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    // k=100, c=18 damped harmonic oscillator
    const k = 100;
    const c = 18;
    const ax = k * (this.tx - this.x) - c * this.vx;
    const ay = k * (this.ty - this.y) - c * this.vy;
    this.vx += ax * dt;
    this.vy += ay * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    const a = this.layerARef?.nativeElement;
    const b = this.layerBRef?.nativeElement;
    if (a) {
      a.setAttribute('transform', `translate(${(this.x * 2.4).toFixed(2)} ${(this.y * 1.8).toFixed(2)})`);
    }
    if (b) {
      b.setAttribute('transform', `translate(${(this.x * 5.2).toFixed(2)} ${(this.y * 4.2).toFixed(2)}) rotate(${(this.x * 2.2).toFixed(2)})`);
    }

    const energy = Math.abs(this.tx - this.x) + Math.abs(this.ty - this.y) + Math.abs(this.vx) + Math.abs(this.vy);
    if (energy > 0.004) {
      this.rafId = requestAnimationFrame(this.step);
    }
  };

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopLoop();
    this.io?.disconnect();
    this.io = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerleave', this.onPointerLeave);
    }
  }
}
