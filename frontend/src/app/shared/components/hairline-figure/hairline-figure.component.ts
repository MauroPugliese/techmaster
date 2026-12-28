// =============================================================================
// shared/components/hairline-figure/hairline-figure.component.ts
// Interactive isometric single-stroke SVG figure (inspired by @lucasmarkes/hairline)
// Zero external dependencies, k=100 c=18 spring physics, bespoke per-preset
// mechanics (6-DOF Stewart struts, atan2 compass, radar sweep, LRU Z-lift),
// calm idle breathing, offscreen IO sleep, and static under prefers-reduced-motion.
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

import { reducedMotionEnabled } from '../../animations/smart-animations';

export type HairlineVariant =
  | 'hexapod-bay'
  | 'bay-console'
  | 'avionics-compass'
  | 'bay-nominal'
  | 'hardware-original'
  | 'blueprint-doc'
  | 'shift-radar'
  | 'task-board'
  | 'spares-bin';

const STRUT_BASE: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }> = [
  { x1: 68, y1: 112, x2: 82, y2: 76 },
  { x1: 68, y1: 112, x2: 94, y2: 82 },
  { x1: 100, y1: 128, x2: 94, y2: 82 },
  { x1: 100, y1: 128, x2: 118, y2: 82 },
  { x1: 132, y1: 112, x2: 118, y2: 82 },
  { x1: 132, y1: 112, x2: 106, y2: 76 }
];

@Component({
    selector: 'app-hairline-figure',
    imports: [],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
<div #host
  class="hl-wrap"
  [class.hl-dark]="tone === 'dark'"
  [style.width.px]="size"
  [style.height.px]="heightPx"
  aria-hidden="true">

  <svg
    viewBox="0 0 200 156"
    fill="none"
    class="hl-svg"
    stroke-linecap="round"
    stroke-linejoin="round"
    [attr.width]="size"
    [attr.height]="heightPx">
    @switch (variant) {
      <!-- 1. Hexapod Motion Simulator Bay (Coupled 6-DOF Stewart Struts) -->
      @case ('hexapod-bay') {
        <ng-container>
          <path d="M28 118 L100 148 L172 118 L100 88 Z" class="hl-ink-muted" stroke-width="1" />
          <path d="M52 108 L124 138 M76 98 L148 128 M52 128 L124 98 M76 138 L148 108" class="hl-ink-faint" stroke-width="0.9" />
          <polygon points="100,98 144,116 100,134 56,116" class="hl-ink" stroke-width="1.35" />
          <g #layerA class="hl-layer">
            <line #s0 x1="68" y1="112" x2="82" y2="76" class="hl-ink-soft" stroke-width="1.25" />
            <line #s1 x1="68" y1="112" x2="94" y2="82" class="hl-ink-soft" stroke-width="1.25" />
            <line #s2 x1="100" y1="128" x2="94" y2="82" class="hl-ink-soft" stroke-width="1.25" />
            <line #s3 x1="100" y1="128" x2="118" y2="82" class="hl-ink-soft" stroke-width="1.25" />
            <line #s4 x1="132" y1="112" x2="118" y2="82" class="hl-ink-soft" stroke-width="1.25" />
            <line #s5 x1="132" y1="112" x2="106" y2="76" class="hl-ink-soft" stroke-width="1.25" />
          </g>
          <g #layerB class="hl-layer">
            <polygon points="100,40 146,59 100,78 54,59" class="hl-ink" stroke-width="1.35" />
            <path d="M54 59 L54 70 L100 89 L146 70 L146 59" class="hl-ink" stroke-width="1.35" />
            <path d="M100 78 L100 89" class="hl-ink" stroke-width="1.2" />
            <polygon points="100,22 130,35 126,56 100,67 74,56 70,35" class="hl-ink" stroke-width="1.35" />
            <path d="M74 56 L100 45 L126 56 M100 22 L100 45" class="hl-ink-faint" stroke-width="1" />
            <path d="M77 39 Q100 50 123 39 L120 47 Q100 57 80 47 Z" class="hl-accent" stroke-width="1.5" />
            <circle cx="100" cy="31" r="2.2" class="hl-accent" stroke-width="1.35" />
          </g>
        </ng-container>
      }
      <!-- 2. Bay Console (Horizontal NOW Track Cursor) -->
      @case ('bay-console') {
        <ng-container>
          <polygon points="100,98 164,124 100,146 36,120" class="hl-ink-muted" stroke-width="1.1" />
          <g #layerA class="hl-layer">
            <path d="M44 104 L44 54 L100 30 L156 54 L156 104 L100 128 Z" class="hl-ink" stroke-width="1.35" />
            <path d="M44 54 L100 78 L156 54 M100 78 L100 128" class="hl-ink-soft" stroke-width="1.15" />
            <path d="M56 68 L88 82 M56 78 L92 94 M56 88 L82 100" class="hl-ink-faint" stroke-width="1.15" />
            <path d="M112 82 L144 68 M112 94 L144 80 M112 104 L134 94" class="hl-ink-faint" stroke-width="1.15" />
          </g>
          <g #layerB class="hl-layer">
            <path d="M100 44 L100 112" class="hl-accent" stroke-width="1.5" stroke-dasharray="3 3" />
            <path d="M84 58 L116 58" class="hl-accent" stroke-width="1.5" />
            <circle cx="100" cy="58" r="3" class="hl-accent" stroke-width="1.4" />
          </g>
        </ng-container>
      }
      <!-- 3. Avionics Compass (Real atan2 Cursor Needle) -->
      @case ('avionics-compass') {
        <ng-container>
          <ellipse cx="100" cy="82" rx="58" ry="38" class="hl-ink" stroke-width="1.35" />
          <ellipse cx="100" cy="82" rx="44" ry="28" class="hl-ink-faint" stroke-width="1" stroke-dasharray="3 4" />
          <g #layerA class="hl-layer">
            <path d="M100 44 L100 54 M100 110 L100 120 M42 82 L56 82 M144 82 L158 82" class="hl-ink" stroke-width="1.35" />
            <path d="M62 58 L69 63 M138 58 L131 63 M62 106 L69 101 M138 106 L131 101" class="hl-ink-soft" stroke-width="1.1" />
          </g>
          <g #layerB class="hl-layer">
            <polygon points="100,54 107,82 100,110 93,82" class="hl-accent" stroke-width="1.55" />
            <circle cx="100" cy="82" r="3.5" class="hl-ink" stroke-width="1.35" />
          </g>
        </ng-container>
      }
      <!-- 4. Bay Nominal (Lock-In Checkmark) -->
      @case ('bay-nominal') {
        <ng-container>
          <polygon points="100,104 152,126 100,146 48,124" class="hl-ink-muted" stroke-width="1" />
          <g #layerA class="hl-layer">
            <polygon points="100,26 144,44 144,92 100,112 56,92 56,44" class="hl-ink" stroke-width="1.35" />
            <path d="M56 44 L100 62 L144 44 M100 62 L100 112" class="hl-ink-faint" stroke-width="1" />
          </g>
          <g #layerB class="hl-layer">
            <path d="M84 74 L96 86 L120 60" class="hl-accent" stroke-width="2.1" />
          </g>
        </ng-container>
      }
      <!-- 5. Hardware Original (Isometric Z-Lift LRU Module) -->
      @case ('hardware-original') {
        <ng-container>
          <polygon points="100,104 154,126 100,146 46,124" class="hl-ink-muted" stroke-width="1" />
          <g #layerA class="hl-layer">
            <polygon points="100,44 144,62 100,80 56,62" class="hl-ink" stroke-width="1.35" />
            <path d="M56 62 L56 96 L100 114 L144 96 L144 62 M100 80 L100 114" class="hl-ink" stroke-width="1.35" />
            <path d="M72 78 L80 82 M72 88 L80 92 M128 78 L120 82 M128 88 L120 92" class="hl-ink-soft" stroke-width="1.2" />
          </g>
          <g #layerB class="hl-layer">
            <polygon points="100,48 122,57 100,66 78,57" class="hl-accent" stroke-width="1.5" />
            <path d="M78 57 L78 65 L100 74 L122 65 L122 57" class="hl-accent" stroke-width="1.4" />
          </g>
        </ng-container>
      }
      <!-- 6. Blueprint Doc (Angular Fan/Peel Sheet) -->
      @case ('blueprint-doc') {
        <ng-container>
          <g #layerA class="hl-layer">
            <polygon points="62,48 126,28 156,96 92,116" class="hl-ink-muted" stroke-width="1.2" />
          </g>
          <g #layerB class="hl-layer">
            <polygon points="50,58 116,38 144,106 78,126" class="hl-ink" stroke-width="1.35" />
            <path d="M70 72 L106 61 M76 85 L118 72 M82 98 L112 89" class="hl-accent" stroke-width="1.45" />
            <path d="M88 110 L104 105" class="hl-ink-soft" stroke-width="1.2" />
          </g>
        </ng-container>
      }
      <!-- 7. Shift Radar (Rotating Sweep Arm) -->
      @case ('shift-radar') {
        <ng-container>
          <ellipse cx="100" cy="84" rx="58" ry="38" class="hl-ink" stroke-width="1.35" />
          <ellipse cx="100" cy="84" rx="38" ry="25" class="hl-ink-faint" stroke-width="1" />
          <ellipse cx="100" cy="84" rx="18" ry="12" class="hl-ink-faint" stroke-width="1" />
          <g #layerA class="hl-layer">
            <path d="M42 84 L158 84 M100 46 L100 122" class="hl-ink-soft" stroke-width="1" />
          </g>
          <g #layerB class="hl-layer">
            <path d="M100 84 L140 62" class="hl-accent" stroke-width="1.8" />
            <circle cx="132" cy="67" r="3.2" class="hl-accent" stroke-width="1.4" />
            <circle cx="100" cy="84" r="2.8" class="hl-ink" stroke-width="1.3" />
          </g>
        </ng-container>
      }
      <!-- 8. Task Board (Isometric Kanban Stack — New Preset) -->
      @case ('task-board') {
        <ng-container>
          <polygon points="100,104 162,126 100,146 38,124" class="hl-ink-muted" stroke-width="1" />
          <g #layerA class="hl-layer">
            <rect x="48" y="42" width="30" height="72" rx="6" class="hl-ink-soft" stroke-width="1.2" />
            <rect x="85" y="34" width="30" height="80" rx="6" class="hl-ink" stroke-width="1.35" />
            <rect x="122" y="48" width="30" height="66" rx="6" class="hl-ink-soft" stroke-width="1.2" />
            <path d="M55 58 H71 M55 70 H67 M129 64 H145" class="hl-ink-faint" stroke-width="1.2" />
          </g>
          <g #layerB class="hl-layer">
            <rect x="89" y="46" width="22" height="18" rx="4" class="hl-accent" stroke-width="1.5" />
            <path d="M94 55 L98 59 L106 51" class="hl-accent" stroke-width="1.5" />
          </g>
        </ng-container>
      }
      <!-- 9. Spares Bin (Isometric Open Warehouse Crate — New Preset) -->
      @case ('spares-bin') {
        <ng-container>
          <polygon points="100,106 154,126 100,146 46,126" class="hl-ink-muted" stroke-width="1" />
          <g #layerA class="hl-layer">
            <polygon points="100,56 144,74 144,104 100,122 56,104 56,74" class="hl-ink" stroke-width="1.35" />
            <path d="M56 74 L100 92 L144 74 M100 92 L100 122" class="hl-ink-soft" stroke-width="1.2" />
            <path d="M56 74 L44 58 L88 40 L100 56 M144 74 L156 58 L112 40 L100 56" class="hl-ink-soft" stroke-width="1.15" />
          </g>
          <g #layerB class="hl-layer">
            <polygon points="100,32 118,40 100,48 82,40" class="hl-accent" stroke-width="1.5" />
            <path d="M82 40 L82 52 L100 60 L118 52 L118 40" class="hl-accent" stroke-width="1.4" />
          </g>
        </ng-container>
      }
    }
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
      will-change: transform;
    }

    .hl-ink { stroke: var(--text-secondary); }
    .hl-ink-soft { stroke: var(--text-muted); }
    .hl-ink-muted { stroke: var(--border-strong); }
    .hl-ink-faint { stroke: var(--border); }
    .hl-accent { stroke: var(--primary); }

    .hl-dark .hl-ink { stroke: rgba(226, 232, 240, 0.84); }
    .hl-dark .hl-ink-soft { stroke: rgba(203, 213, 225, 0.56); }
    .hl-dark .hl-ink-muted { stroke: rgba(148, 163, 184, 0.36); }
    .hl-dark .hl-ink-faint { stroke: rgba(148, 163, 184, 0.22); }
    .hl-dark .hl-accent { stroke: var(--accent); }
  `]
})
export class HairlineFigureComponent implements AfterViewInit, OnDestroy {
  @Input() variant: HairlineVariant = 'bay-console';
  @Input() tone: 'light' | 'dark' = 'light';
  @Input() size = 140;

  @ViewChild('host') hostRef?: ElementRef<HTMLElement>;
  @ViewChild('layerA') layerARef?: ElementRef<SVGGElement>;
  @ViewChild('layerB') layerBRef?: ElementRef<SVGGElement>;
  @ViewChild('s0') s0?: ElementRef<SVGLineElement>;
  @ViewChild('s1') s1?: ElementRef<SVGLineElement>;
  @ViewChild('s2') s2?: ElementRef<SVGLineElement>;
  @ViewChild('s3') s3?: ElementRef<SVGLineElement>;
  @ViewChild('s4') s4?: ElementRef<SVGLineElement>;
  @ViewChild('s5') s5?: ElementRef<SVGLineElement>;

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
  private targetAngle = 0;
  private angle = 0;
  private vAngle = 0;
  private lastTs = 0;
  private lastPointerTs = 0;

  private readonly onPointerMove = (ev: PointerEvent) => {
    const el = this.hostRef?.nativeElement;
    if (!el || reducedMotionEnabled()) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const rx = ev.clientX - cx;
    const ry = ev.clientY - cy;
    this.tx = Math.max(-1, Math.min(1, rx / 280));
    this.ty = Math.max(-1, Math.min(1, ry / 220));
    if (this.variant === 'avionics-compass') {
      this.targetAngle = (Math.atan2(ry, rx) * 180) / Math.PI + 90;
    } else if (this.variant === 'shift-radar') {
      this.targetAngle = (Math.atan2(ry, rx) * 180) / Math.PI + 28;
    }
    this.lastPointerTs = performance.now();
    this.ensureLoop();
  };

  private readonly onPointerLeave = () => {
    this.tx = 0;
    this.ty = 0;
    this.targetAngle = 0;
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
      document.documentElement.addEventListener('pointerleave', this.onPointerLeave, { passive: true });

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

      // Gentle entrance settle
      this.y = -0.32;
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

    // Gentle idle breathing when pointer has rested >2.4s
    const idle = (ts - this.lastPointerTs) > 2400;
    const breatheX = idle ? Math.sin(ts * 0.00095) * 0.14 : 0;
    const breatheY = idle ? Math.cos(ts * 0.00072) * 0.1 : 0;
    const gx = this.tx + breatheX;
    const gy = this.ty + breatheY;

    const k = 100;
    const c = 18;
    this.vx += (k * (gx - this.x) - c * this.vx) * dt;
    this.vy += (k * (gy - this.y) - c * this.vy) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Shortest-path angular spring
    let diff = ((this.targetAngle - this.angle + 540) % 360) - 180;
    if (idle && this.variant === 'shift-radar') {
      diff = 0.65;
    }
    this.vAngle += (k * 0.5 * diff - c * 0.85 * this.vAngle) * dt;
    this.angle += this.vAngle * dt;

    this.applyGeometry();

    // Sleep cleanly once settled so we never burn 60fps CPU indefinitely while idle.
    const energy = Math.abs(gx - this.x) + Math.abs(gy - this.y) + Math.abs(this.vx) + Math.abs(this.vy) + Math.abs(this.vAngle) * 0.05;
    if (energy > 0.004 || !idle) {
      this.rafId = requestAnimationFrame(this.step);
    }
  };

  private applyGeometry(): void {
    const a = this.layerARef?.nativeElement;
    const b = this.layerBRef?.nativeElement;

    switch (this.variant) {
      case 'hexapod-bay': {
        const dx = this.x * 5.6;
        const dy = this.y * 4.4;
        const tilt = this.x * 3.0;
        const rad = (tilt * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const pivX = 100;
        const pivY = 59;
        if (b) {
          b.setAttribute('transform', `translate(${dx.toFixed(2)} ${dy.toFixed(2)}) rotate(${tilt.toFixed(2)} ${pivX} ${pivY})`);
        }
        const refs = [this.s0, this.s1, this.s2, this.s3, this.s4, this.s5];
        for (let i = 0; i < STRUT_BASE.length; i++) {
          const line = refs[i]?.nativeElement;
          if (!line) continue;
          const rx = STRUT_BASE[i].x2 - pivX;
          const ry = STRUT_BASE[i].y2 - pivY;
          const nx = pivX + (rx * cos - ry * sin) + dx;
          const ny = pivY + (rx * sin + ry * cos) + dy;
          line.setAttribute('x2', nx.toFixed(2));
          line.setAttribute('y2', ny.toFixed(2));
        }
        break;
      }
      case 'avionics-compass': {
        if (a) a.setAttribute('transform', `translate(${(this.x * 1.4).toFixed(2)} ${(this.y * 1.1).toFixed(2)})`);
        if (b) b.setAttribute('transform', `rotate(${this.angle.toFixed(2)} 100 82)`);
        break;
      }
      case 'shift-radar': {
        if (b) b.setAttribute('transform', `rotate(${this.angle.toFixed(2)} 100 84)`);
        break;
      }
      case 'bay-console': {
        if (a) a.setAttribute('transform', `translate(${(this.x * 1.5).toFixed(2)} ${(this.y * 1.1).toFixed(2)})`);
        if (b) b.setAttribute('transform', `translate(${(this.x * 14).toFixed(2)} 0)`);
        break;
      }
      case 'hardware-original': {
        if (a) a.setAttribute('transform', `translate(${(this.x * 1.2).toFixed(2)} ${(this.y * 0.9).toFixed(2)})`);
        const lift = -4 - Math.abs(this.x) * 4 + this.y * 5;
        if (b) b.setAttribute('transform', `translate(${(this.x * 2).toFixed(2)} ${lift.toFixed(2)})`);
        break;
      }
      case 'blueprint-doc': {
        if (a) a.setAttribute('transform', `translate(${(-this.x * 2).toFixed(2)} ${(this.y * 1.2).toFixed(2)})`);
        if (b) b.setAttribute('transform', `translate(${(this.x * 4.5).toFixed(2)} ${(this.y * 3.4).toFixed(2)}) rotate(${(this.x * 3.2).toFixed(2)} 97 82)`);
        break;
      }
      case 'task-board':
      case 'spares-bin': {
        if (a) a.setAttribute('transform', `translate(${(this.x * 1.5).toFixed(2)} ${(this.y * 1.1).toFixed(2)})`);
        const lift = -3 + this.y * 4.5;
        if (b) b.setAttribute('transform', `translate(${(this.x * 3.6).toFixed(2)} ${lift.toFixed(2)}) rotate(${(this.x * 1.8).toFixed(2)} 100 55)`);
        break;
      }
      case 'bay-nominal':
      default: {
        if (a) a.setAttribute('transform', `translate(${(this.x * 2.0).toFixed(2)} ${(this.y * 1.5).toFixed(2)})`);
        if (b) b.setAttribute('transform', `translate(${(this.x * 4.2).toFixed(2)} ${(this.y * 3.2).toFixed(2)}) rotate(${(this.x * 1.8).toFixed(2)} 100 74)`);
        break;
      }
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopLoop();
    this.io?.disconnect();
    this.io = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMove);
      document.documentElement.removeEventListener('pointerleave', this.onPointerLeave);
    }
  }
}
