import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  Operation,
  ShiftUsageStatus,
  Simulator,
  SimulatorSchedulingMode,
  SimulatorStationKind,
  SimulatorStatus,
  TimelineHoursSummary,
  TimelineMaintenanceBlock,
  TimelineShiftBlock
} from '../../../core/models/interfaces';
import {
  SHIFT_USAGE_STATUS_META,
  SIM_STATUS_META,
  STATION_KIND_LABELS,
  TestProgramStyle,
  buildTestProgramLegend,
  computeOperatingWindowHours,
  getTestProgramStyle,
  resolveSimulatorSchedulingMode
} from '../../simulators/simulator-helpers';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { preferredScrollBehavior } from '../../../shared/animations/smart-animations';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import { HairlineFigureComponent } from '../../../shared/components/hairline-figure/hairline-figure.component';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';

interface PositionedSortie {
  op: Operation;
  leftPct: number;
  widthPct: number;
  topPx: number;
  toneClass: string;
  timeRangeLabel: string;
  primaryLabel: string;
  secondaryLabel: string;
  hasSnag: boolean;
  continuedFromPrev: boolean;
  continuesNextDay: boolean;
  durationLabel: string;
  hasNotes: boolean;
  leaderOrMission: string;
}

export type BarDisplayTier = 'icon' | 'compact' | 'medium' | 'full';

interface PositionedShiftBlock {
  block: TimelineShiftBlock;
  leftPct: number;
  widthPct: number;
  topPx: number;
  isBackground: boolean;
  toneClass: string;
  displayTier: BarDisplayTier;
  programStyle: TestProgramStyle | null;
  compactTag: string;
  tierIcon: string;
  deviceCode: string;
  deviceName: string;
  timeRangeLabel: string;
  primaryLabel: string;
  secondaryLabel: string;
  continuedFromPrev: boolean;
  continuesNextDay: boolean;
  durationLabel: string;
  hasNotes: boolean;
  leaderOrMission: string;
}

interface PositionedMaintenanceBlock {
  block: TimelineMaintenanceBlock;
  leftPct: number;
  widthPct: number;
  topPx: number;
  displayTier: BarDisplayTier;
  deviceCode: string;
  timeRangeLabel: string;
  durationLabel: string;
}

interface OffHoursBand {
  leftPct: number;
  widthPct: number;
}

interface SimLaneMeta {
  heightPx: number;
  bookedHours: number;
  availHours: number;
  utilPct: number;
  mode: SimulatorSchedulingMode;
  offBands: OffHoursBand[];
}

export interface TimelineHoverCard {
  kind: 'SORTIE' | 'SHIFT' | 'MAINTENANCE';
  badge: string;
  title: string;
  timeRange: string;
  duration: string;
  status: string;
  statusLabel?: string;
  statusTone?: 'in-use' | 'ready' | 'na' | 'maint' | 'sortie';
  deviceCode?: string;
  deviceName?: string;
  shiftName?: string;
  testProgram?: string;
  programDot?: string;
  programBg?: string;
  programColor?: string;
  testLeader?: string;
  mission?: string;
  instructor?: string;
  pilots?: string;
  customer?: string;
  scenario?: string;
  weather?: string;
  notes?: string;
  x: number;
  y: number;
  placeAbove: boolean;
}

const KIND_ORDER: Record<SimulatorStationKind, number> = {
  FFS_BAY: 0,
  TEST_PLACE: 1,
  IOS_CONSOLE: 2,
  PROC_DEVICE: 3
};

const ROW_STEP_PX = 56;
const TOP_PAD_PX = 8;

interface TimelineLaneGroup {
  kind: SimulatorStationKind;
  label: string;
  icon: string;
  simulators: Simulator[];
}

const LANE_GROUP_META: Record<SimulatorStationKind, { label: string; icon: string }> = {
  FFS_BAY: { label: 'FFS Bays', icon: 'flight_takeoff' },
  TEST_PLACE: { label: 'Test Places', icon: 'flight_takeoff' },
  IOS_CONSOLE: { label: 'IOS Consoles', icon: 'desktop_windows' },
  PROC_DEVICE: { label: 'Proc. Devices', icon: 'memory' }
};

@Component({
  selector: 'app-sortie-bay-timeline',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, DateTimePickerComponent, HairlineFigureComponent, SlidingTabsDirective],
  templateUrl: './sortie-bay-timeline.component.html',
  styleUrls: ['./sortie-bay-timeline.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SortieBayTimelineComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('tlScroll') tlScroll?: ElementRef<HTMLDivElement>;

  @Input() simulators: Simulator[] = [];
  @Input() operations: Operation[] = [];
  @Input() shiftBlocks: TimelineShiftBlock[] = [];
  @Input() maintenanceBlocks: TimelineMaintenanceBlock[] = [];
  @Input() shiftStatusBySimulator: Record<number, ShiftUsageStatus> = {};
  @Input() hoursSummary: TimelineHoursSummary | null = null;
  @Input() selectedDate = SortieBayTimelineComponent.todayIso();
  @Input() canWrite = true;

  @Output() dateChange = new EventEmitter<string>();
  @Output() selectSortie = new EventEmitter<Operation>();
  @Output() selectShiftBlock = new EventEmitter<TimelineShiftBlock>();
  @Output() selectMaintenance = new EventEmitter<TimelineMaintenanceBlock>();
  @Output() scheduleSlot = new EventEmitter<{ simulatorId: number; simulator: Simulator; hour: number }>();
  @Output() openSimulator = new EventEmitter<number>();

  viewWindow: '24h' | 'prime' = '24h';
  hours: number[] = Array.from({ length: 24 }, (_, i) => i);

  sortedSimulators: Simulator[] = [];
  laneGroups: TimelineLaneGroup[] = [];
  showGroupHeaders = false;
  barsBySimulator = new Map<number, PositionedSortie[]>();
  shiftBarsBySimulator = new Map<number, PositionedShiftBlock[]>();
  maintBarsBySimulator = new Map<number, PositionedMaintenanceBlock[]>();
  laneMetaBySimulator = new Map<number, SimLaneMeta>();
  unassignedBars: PositionedSortie[] = [];
  unassignedHeightPx = 70;
  programLegend: TestProgramStyle[] = buildTestProgramLegend();

  nowLinePct: number | null = null;
  nowPillPct: number | null = null;
  nowTimeLabel = '';
  currentHour: number | null = null;
  hoveredHour: number | null = null;
  highlightedProgramKey: string | null = null;
  daySortieCount = 0;
  dayShiftInUseCount = 0;
  dayShiftReadyCount = 0;
  dayMaintCount = 0;
  totalScheduledHours = 0;
  totalActualHours = 0;
  totalUtilPct = 0;
  displayDateObj = new Date();
  hoverCard: TimelineHoverCard | null = null;

  private lastDateIso = '';
  private nowTimer: ReturnType<typeof setInterval> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeRafId: number | null = null;
  private hoverIntentTimer: ReturnType<typeof setTimeout> | null = null;
  private autoScrollTimer: ReturnType<typeof setTimeout> | null = null;
  private realTrackWidthPx = 0;
  private hasAutoScrolledToNow = false;

  constructor(private cdr: ChangeDetectorRef, private zone: NgZone) {}

  static todayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  ngOnInit(): void {
    this.nowTimer = setInterval(() => {
      this.updateNowMarker();
      this.cdr.markForCheck();
    }, 60_000);
  }

  ngAfterViewInit(): void {
    this.attachResizeObserver();
    this.scheduleInitialAutoScrollToNow();
  }

  ngOnChanges(_: SimpleChanges): void {
    this.cancelHoverIntent();
    this.hoverCard = null;
    this.rebuildTimeline();
    this.scheduleInitialAutoScrollToNow();
  }

  ngOnDestroy(): void {
    this.cancelHoverIntent();
    if (this.autoScrollTimer) {
      clearTimeout(this.autoScrollTimer);
      this.autoScrollTimer = null;
    }
    if (this.resizeRafId !== null) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.nowTimer) {
      clearInterval(this.nowTimer);
      this.nowTimer = null;
    }
  }

  private attachResizeObserver(): void {
    const container = this.tlScroll?.nativeElement;
    if (!container || typeof ResizeObserver === 'undefined') return;
    this.updateMeasuredTrackWidth(container);
    this.zone.runOutsideAngular(() => {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeRafId !== null) return;
        this.resizeRafId = requestAnimationFrame(() => {
          this.resizeRafId = null;
          const changed = this.updateMeasuredTrackWidth(container);
          if (changed) {
            this.zone.run(() => {
              this.rebuildTimeline();
              this.cdr.markForCheck();
            });
          }
        });
      });
      this.resizeObserver.observe(container);
    });
  }

  private updateMeasuredTrackWidth(container: HTMLDivElement): boolean {
    const bayColPx = container.querySelector('.tl-bay-col')?.clientWidth || 226;
    const measured = Math.max(400, container.scrollWidth - bayColPx);
    if (Math.abs(measured - this.realTrackWidthPx) < 12) return false;
    this.realTrackWidthPx = measured;
    return true;
  }

  private scheduleInitialAutoScrollToNow(): void {
    if (this.hasAutoScrolledToNow || !this.isTodaySelected || this.nowLinePct === null) return;
    if (!this.tlScroll?.nativeElement || this.sortedSimulators.length === 0) return;
    this.hasAutoScrolledToNow = true;
    if (this.autoScrollTimer) clearTimeout(this.autoScrollTimer);
    this.autoScrollTimer = setTimeout(() => {
      this.autoScrollTimer = null;
      this.jumpToNow(true);
    }, 80);
  }

  @HostListener('window:keydown', ['$event'])
  onTimelineShortcut(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
    }
    if (hasBlockingTopOverlay()) return;

    if (event.key === '[') {
      event.preventDefault();
      this.shiftDay(-1);
    } else if (event.key === ']') {
      event.preventDefault();
      this.shiftDay(1);
    } else if (event.key.toLowerCase() === 't') {
      event.preventDefault();
      this.goToday();
    } else if (event.key.toLowerCase() === 'w') {
      event.preventDefault();
      this.setViewWindow(this.viewWindow === '24h' ? 'prime' : '24h');
    }
  }

  get viewStartMin(): number {
    return this.viewWindow === 'prime' ? 6 * 60 : 0;
  }

  get viewEndMin(): number {
    return this.viewWindow === 'prime' ? 22 * 60 : 24 * 60;
  }

  get viewSpanMin(): number {
    return this.viewEndMin - this.viewStartMin;
  }

  get isTodaySelected(): boolean {
    return this.selectedDate === SortieBayTimelineComponent.todayIso();
  }

  setViewWindow(mode: '24h' | 'prime'): void {
    if (this.viewWindow === mode) return;
    this.viewWindow = mode;
    this.hours = mode === 'prime'
      ? Array.from({ length: 16 }, (_, i) => i + 6)
      : Array.from({ length: 24 }, (_, i) => i);
    this.hoverCard = null;
    this.rebuildTimeline();
    this.cdr.markForCheck();
  }

  jumpToNow(initial = false): void {
    if (!this.tlScroll?.nativeElement || this.nowLinePct === null) return;
    const container = this.tlScroll.nativeElement;
    const bayColPx = container.querySelector('.tl-bay-col')?.clientWidth || 226;
    const trackWidth = Math.max(0, container.scrollWidth - bayColPx);
    const targetX = bayColPx + (this.nowLinePct / 100) * trackWidth - container.clientWidth / 2;
    container.scrollTo({ left: Math.max(0, targetX), behavior: initial ? preferredScrollBehavior() : 'smooth' });
  }

  shiftDay(delta: number): void {
    const base = this.parseIsoDay(this.selectedDate);
    base.setDate(base.getDate() + delta);
    const next = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
    this.dateChange.emit(next);
  }

  goToday(): void {
    this.dateChange.emit(SortieBayTimelineComponent.todayIso());
  }

  onDatePick(d: Date | null): void {
    if (!d) return;
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (next !== this.selectedDate) {
      this.dateChange.emit(next);
    }
  }

  kindBadge(sim: Simulator): { label: string; bg: string; color: string; border: string } {
    const k = sim.station_kind || 'TEST_PLACE';
    if (k === 'IOS_CONSOLE') {
      return { label: 'IOS', bg: '#ECFEFF', color: '#0E7490', border: '#A5F3FC' };
    }
    if (k === 'PROC_DEVICE') {
      return { label: 'PD', bg: '#F5F3FF', color: '#6D28D9', border: '#DDD6FE' };
    }
    return { label: 'TP', bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' };
  }

  kindFullLabel(sim: Simulator): string {
    return STATION_KIND_LABELS[sim.station_kind || 'TEST_PLACE'] || 'Test Place';
  }

  laneStatusBadge(sim: Simulator): { label: string; bg: string; color: string } {
    const shiftSt = this.shiftStatusBySimulator?.[sim.id];
    if (shiftSt && SHIFT_USAGE_STATUS_META[shiftSt]) {
      const m = SHIFT_USAGE_STATUS_META[shiftSt];
      return { label: m.label, bg: m.bg, color: m.color };
    }
    return this.statusMeta(sim.status);
  }

  statusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  hourLabel(h: number): string {
    return `${String(h).padStart(2, '0')}:00`;
  }

  hourShort(h: number): string {
    return `${String(h).padStart(2, '0')}h`;
  }

  setHoveredHour(h: number | null): void {
    if (this.hoveredHour === h) return;
    this.hoveredHour = h;
    this.cdr.markForCheck();
  }

  onTimelineScroll(): void {
    this.hoveredHour = null;
    this.clearHover();
  }

  toggleProgramHighlight(key: string): void {
    this.highlightedProgramKey = this.highlightedProgramKey === key ? null : key;
    this.cdr.markForCheck();
  }

  clearProgramHighlight(): void {
    if (this.highlightedProgramKey === null) return;
    this.highlightedProgramKey = null;
    this.cdr.markForCheck();
  }

  isShiftBarDimmed(sb: PositionedShiftBlock): boolean {
    return !!this.highlightedProgramKey && sb.programStyle?.key !== this.highlightedProgramKey;
  }

  isShiftBarHighlighted(sb: PositionedShiftBlock): boolean {
    return !!this.highlightedProgramKey && sb.programStyle?.key === this.highlightedProgramKey;
  }

  utilToneClass(pct: number): string {
    if (pct >= 90) return 'util-high';
    if (pct >= 65) return 'util-med';
    return 'util-low';
  }

  slotCellTitle(sim: Simulator, h: number): string {
    return `Log shift on ${sim.bay_code} at ${this.hourLabel(h)}`;
  }

  barsForSim(simId: number): PositionedSortie[] {
    return this.barsBySimulator.get(simId) || [];
  }

  shiftBarsForSim(simId: number): PositionedShiftBlock[] {
    return this.shiftBarsBySimulator.get(simId) || [];
  }

  maintBarsForSim(simId: number): PositionedMaintenanceBlock[] {
    return this.maintBarsBySimulator.get(simId) || [];
  }

  get hoveredHourGuidePct(): number | null {
    if (this.hoveredHour === null || !this.hours.length) return null;
    const idx = this.hours.indexOf(this.hoveredHour);
    if (idx < 0) return null;
    return ((idx + 0.5) / this.hours.length) * 100;
  }

  mobileReadySummary(simId: number): string | null {
    const readyBars = this.shiftBarsForSim(simId).filter(sb => sb.isBackground);
    if (!readyBars.length) return null;
    if (readyBars.length === 1) return `Ready ${readyBars[0].timeRangeLabel}`;
    return `${readyBars.length} Ready slots`;
  }

  hasMobileSlots(simId: number): boolean {
    return this.shiftBarsForSim(simId).some(sb => !sb.isBackground) || this.maintBarsForSim(simId).length > 0;
  }

  laneMeta(simId: number): SimLaneMeta {
    return this.laneMetaBySimulator.get(simId) || {
      heightPx: 70,
      bookedHours: 0,
      availHours: 16,
      utilPct: 0,
      mode: 'SORTIES',
      offBands: []
    };
  }

  // ── Rich Floating Hover Preview ────────────────────────────────────────────
  showSortieHover(bar: PositionedSortie, ev: MouseEvent | FocusEvent): void {
    const op = bar.op;
    const pilots = [op.pilot_name, op.copilot_name].filter(Boolean).join(' / ');
    this.openHoverCard(ev, {
      kind: 'SORTIE',
      badge: op.sortie_code || op.type?.name || 'SORTIE',
      title: op.mission_name || op.title,
      timeRange: `${bar.continuedFromPrev ? '← ' : ''}${bar.timeRangeLabel}${bar.continuesNextDay ? ' → +1d' : ''}`,
      duration: bar.durationLabel,
      status: op.status || 'PLANNED',
      mission: op.mission_name && op.mission_name !== op.title ? op.title : undefined,
      instructor: op.instructor_name || undefined,
      pilots: pilots || undefined,
      customer: op.customer_operator || undefined,
      scenario: op.scenario_code || undefined,
      weather: op.weather_profile || undefined,
      notes: op.snag_summary || op.notes || undefined
    });
  }

  showShiftHover(sb: PositionedShiftBlock, ev: MouseEvent | FocusEvent): void {
    const b = sb.block;
    const pilots = [b.pilot_name, b.copilot_name].filter(Boolean).join(' / ');
    const statusLabel = b.usage_status === 'IN_USE'
      ? 'In Use'
      : (b.usage_status === 'NA' ? 'NA / Offline' : 'Ready');
    const statusTone: TimelineHoverCard['statusTone'] = b.usage_status === 'IN_USE'
      ? 'in-use'
      : (b.usage_status === 'NA' ? 'na' : 'ready');
    const title = b.test_program
      ? `${b.shift_name} · ${b.test_program}`
      : (b.mission_name || (b.usage_status === 'NA' ? `${b.shift_name} · Offline / NA` : (b.usage_status === 'READY' ? `${b.shift_name} · Ready` : b.shift_name)));

    this.openHoverCard(ev, {
      kind: 'SHIFT',
      badge: b.shift_name,
      statusLabel,
      statusTone,
      deviceCode: sb.deviceCode,
      deviceName: sb.deviceName,
      shiftName: b.shift_name,
      testProgram: b.test_program || undefined,
      programDot: sb.programStyle?.dot,
      programBg: sb.programStyle?.bg,
      programColor: sb.programStyle?.color,
      title,
      timeRange: `${sb.continuedFromPrev ? '← -1d · ' : ''}${sb.timeRangeLabel}${sb.continuesNextDay ? ' → +1d' : ''}`,
      duration: sb.durationLabel,
      status: b.usage_status,
      testLeader: b.test_leader_name || undefined,
      mission: b.mission_name || undefined,
      instructor: b.instructor_name || undefined,
      pilots: pilots || undefined,
      scenario: b.scenario_code || undefined,
      weather: b.weather_profile || undefined,
      notes: b.notes || undefined
    });
  }

  showMaintHover(mb: PositionedMaintenanceBlock, ev: MouseEvent | FocusEvent): void {
    this.openHoverCard(ev, {
      kind: 'MAINTENANCE',
      badge: mb.block.source === 'PLANNED_MAINT' ? 'PLANNED PM' : `MAINT · ${mb.block.severity || 'WO'}`,
      statusLabel: mb.block.status || 'SCHEDULED',
      statusTone: 'maint',
      deviceCode: mb.deviceCode,
      title: mb.block.title,
      timeRange: mb.timeRangeLabel,
      duration: mb.durationLabel,
      status: mb.block.status || 'SCHEDULED'
    });
  }

  clearHover(): void {
    this.cancelHoverIntent();
    if (this.hoverCard) {
      this.hoverCard = null;
      this.cdr.markForCheck();
    }
  }

  private cancelHoverIntent(): void {
    if (this.hoverIntentTimer) {
      clearTimeout(this.hoverIntentTimer);
      this.hoverIntentTimer = null;
    }
  }

  private openHoverCard(
    ev: MouseEvent | FocusEvent,
    data: Omit<TimelineHoverCard, 'x' | 'y' | 'placeAbove'>
  ): void {
    this.cancelHoverIntent();
    const target = ev.currentTarget as HTMLElement | null;
    const rect = target?.getBoundingClientRect();
    const fallbackX = ev instanceof MouseEvent ? ev.clientX : 240;
    const fallbackY = ev instanceof MouseEvent ? ev.clientY : 200;
    const delayMs = ev instanceof FocusEvent ? 0 : 120;

    const commit = () => {
      const cardW = 324;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

      let x = rect ? rect.left + rect.width / 2 - cardW / 2 : fallbackX - cardW / 2;
      x = Math.max(12, Math.min(vw - cardW - 12, x));

      const spaceBelow = rect ? vh - rect.bottom : vh - fallbackY;
      const placeAbove = spaceBelow < 250;
      let y = rect ? (placeAbove ? rect.top - 8 : rect.bottom + 8) : fallbackY + 12;
      if (placeAbove && y < 220) {
        y = Math.max(12, rect ? rect.bottom + 8 : 12);
      }

      this.hoverCard = { ...data, x, y, placeAbove: placeAbove && y > 220 };
      this.cdr.markForCheck();
    };

    if (delayMs === 0) {
      commit();
    } else {
      this.hoverIntentTimer = setTimeout(() => {
        this.hoverIntentTimer = null;
        commit();
      }, delayMs);
    }
  }

  // ── Time & Geometry Helpers ────────────────────────────────────────────────
  private parseIsoDay(iso: string): Date {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
    }
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
  }

  private hhMmToMinutes(hhmm: string): number {
    const raw = String(hhmm || '00:00').trim();
    if (raw === '24:00') return 24 * 60;
    const parts = raw.split(':').map(Number);
    if (parts.length !== 2 || parts.some(Number.isNaN)) return 0;
    return Math.max(0, Math.min(24 * 60, parts[0] * 60 + parts[1]));
  }

  private fmtMinsDuration(mins: number): string {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h === 0) return `${rem}m`;
    return rem === 0 ? `${h}h` : `${h}h ${String(rem).padStart(2, '0')}m`;
  }

  private resolveDisplayTier(widthPct: number): BarDisplayTier {
    const trackPx = this.realTrackWidthPx > 0
      ? this.realTrackWidthPx
      : (this.viewWindow === 'prime' ? 920 : 1106);
    const estPx = (widthPct / 100) * trackPx;
    if (estPx < 54) return 'icon';
    if (estPx < 108) return 'compact';
    if (estPx < 190) return 'medium';
    return 'full';
  }

  private shortenShiftName(name?: string | null): string {
    const clean = String(name || '').trim().toUpperCase();
    const m = /^SHIFT\s*(\d+)$/.exec(clean);
    if (m) return `S${m[1]}`;
    return clean.slice(0, 5) || 'SH';
  }

  private projectRange(startMin: number, endMin: number): { leftPct: number; widthPct: number } | null {
    const vs = this.viewStartMin;
    const ve = this.viewEndMin;
    if (endMin <= vs || startMin >= ve) return null;
    const cs = Math.max(startMin, vs);
    const ce = Math.min(endMin, ve);
    const span = this.viewSpanMin;
    const leftPct = ((cs - vs) / span) * 100;
    const widthPct = Math.max(2.6, ((ce - cs) / span) * 100);
    return { leftPct, widthPct: Math.min(100 - leftPct, widthPct) };
  }

  private computeOffHoursBands(sim: Simulator): OffHoursBand[] {
    const mode = resolveSimulatorSchedulingMode(sim);
    const opStart = this.hhMmToMinutes(sim.schedule_config?.operating_start || (mode === 'SHIFTS' ? '06:30' : '06:00'));
    const opEnd = this.hhMmToMinutes(sim.schedule_config?.operating_end || (mode === 'SHIFTS' ? '18:00' : '22:00'));
    const bands: OffHoursBand[] = [];

    const pushInterval = (s: number, e: number) => {
      if (e <= s) return;
      const proj = this.projectRange(s, e);
      if (proj) bands.push(proj);
    };

    if (opEnd > opStart) {
      pushInterval(0, opStart);
      pushInterval(opEnd, 1440);
    } else if (opStart > opEnd) {
      // Overnight operating window: off-hours are strictly between opEnd and opStart
      pushInterval(opEnd, opStart);
    }
    return bands;
  }

  private updateNowMarker(): void {
    const dayStart = this.parseIsoDay(this.selectedDate);
    const dayStartMs = dayStart.getTime();
    const dayEndMs = dayStartMs + 24 * 3600 * 1000;
    const now = new Date();
    if (now.getTime() >= dayStartMs && now.getTime() < dayEndMs) {
      const nowMin = (now.getTime() - dayStartMs) / 60000;
      if (nowMin >= this.viewStartMin && nowMin <= this.viewEndMin) {
        const pct = ((nowMin - this.viewStartMin) / this.viewSpanMin) * 100;
        this.nowLinePct = pct;
        this.nowPillPct = Math.min(96.5, Math.max(3.5, pct));
      } else {
        this.nowLinePct = null;
        this.nowPillPct = null;
      }
      this.currentHour = now.getHours();
      this.nowTimeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    } else {
      this.nowLinePct = null;
      this.nowPillPct = null;
      this.currentHour = null;
      this.nowTimeLabel = '';
    }
  }

  /**
   * Greedy interval packer: keeps back-to-back events on row 0 and stacks
   * genuinely overlapping intervals cleanly onto separate sub-rows.
   */
  private packIntervals<T extends { startMin: number; endMin: number; laneIndex: number }>(items: T[]): number {
    if (items.length === 0) return 1;
    const ordered = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
    const laneEnds: number[] = [];
    for (const item of ordered) {
      let assigned = -1;
      for (let i = 0; i < laneEnds.length; i++) {
        if (laneEnds[i] <= item.startMin + 1) {
          assigned = i;
          break;
        }
      }
      if (assigned === -1) {
        assigned = laneEnds.length;
        laneEnds.push(item.endMin);
      } else {
        laneEnds[assigned] = item.endMin;
      }
      item.laneIndex = assigned;
    }
    return Math.max(1, laneEnds.length);
  }

  private rebuildTimeline(): void {
    const dayStart = this.parseIsoDay(this.selectedDate);
    if (this.selectedDate !== this.lastDateIso) {
      this.lastDateIso = this.selectedDate;
      this.displayDateObj = dayStart;
    }
    const dayStartMs = dayStart.getTime();
    const dayEndMs = dayStartMs + 24 * 3600 * 1000;

    this.sortedSimulators = [...(this.simulators || [])]
      .filter((s) => (s.station_kind || 'TEST_PLACE') !== 'FFS_BAY')
      .sort((a, b) => {
        const ka = KIND_ORDER[a.station_kind || 'TEST_PLACE'] ?? 1;
        const kb = KIND_ORDER[b.station_kind || 'TEST_PLACE'] ?? 1;
        if (ka !== kb) return ka - kb;
        const oa = Number(a.sort_order ?? 100);
        const ob = Number(b.sort_order ?? 100);
        if (oa !== ob) return oa - ob;
        return String(a.bay_code || a.code).localeCompare(String(b.bay_code || b.code));
      });

    const groupMap = new Map<SimulatorStationKind, TimelineLaneGroup>();
    for (const sim of this.sortedSimulators) {
      const kind: SimulatorStationKind = sim.station_kind || 'TEST_PLACE';
      let group = groupMap.get(kind);
      if (!group) {
        const meta = LANE_GROUP_META[kind] || { label: 'Test Devices', icon: 'devices' };
        group = { kind, label: meta.label, icon: meta.icon, simulators: [] };
        groupMap.set(kind, group);
      }
      group.simulators.push(sim);
    }
    this.laneGroups = Array.from(groupMap.values());
    this.showGroupHeaders = this.laneGroups.length > 1;

    const visibleSimIds = new Set(this.sortedSimulators.map((s) => s.id));
    const simById = new Map(this.sortedSimulators.map((s) => [Number(s.id), s]));
    this.programLegend = buildTestProgramLegend((this.shiftBlocks || []).map((b) => b.test_program));
    if (this.highlightedProgramKey && !this.programLegend.some(p => p.key === this.highlightedProgramKey)) {
      this.highlightedProgramKey = null;
    }
    this.updateNowMarker();

    type PackedWrapper = {
      kind: 'sortie' | 'shift' | 'maint';
      startMin: number;
      endMin: number;
      laneIndex: number;
      ref: any;
    };

    const wrappersBySim = new Map<number, PackedWrapper[]>();
    const bgShiftsBySim = new Map<number, PositionedShiftBlock[]>();
    const bookedMinBySim = new Map<number, number>();
    const unassignedWrappers: PackedWrapper[] = [];

    const addWrapper = (simId: number, w: PackedWrapper) => {
      const list = wrappersBySim.get(simId) || [];
      list.push(w);
      wrappersBySim.set(simId, list);
    };
    const addBooked = (simId: number, mins: number) => {
      bookedMinBySim.set(simId, (bookedMinBySim.get(simId) || 0) + Math.max(0, mins));
    };

    let sortieCount = 0;
    let shiftInUse = 0;
    let shiftReady = 0;
    let maintCount = 0;

    // 1. Daily Station Shift Blocks (including cross-midnight splits)
    for (const block of this.shiftBlocks || []) {
      const simId = Number(block.simulator_id);
      if (!simId || !visibleSimIds.has(simId)) continue;

      const startMin = this.hhMmToMinutes(block.start_time);
      let endMin = this.hhMmToMinutes(block.end_time);
      let continuesNextDay = Boolean(block.continues_next_day);
      const continuedFromPrev = Boolean(block.continued_from_prev_day);

      if (endMin <= startMin && block.end_time !== '24:00') {
        if (block.block_kind === 'SHIFT_IN_USE' && block.end_time !== '00:00') {
          endMin = 1440;
          continuesNextDay = true;
        } else {
          endMin = Math.min(1440, startMin + 60);
        }
      }

      if (block.block_kind === 'SHIFT_IN_USE') {
        shiftInUse += 1;
        addBooked(simId, endMin - startMin);
      } else if (block.block_kind === 'SHIFT_READY') {
        shiftReady += 1;
      }

      const proj = this.projectRange(startMin, endMin);
      if (!proj) continue;

      const dispStart = block.display_start_time || block.start_time;
      const dispEnd = block.display_end_time || block.end_time;
      const timeRangeLabel = `${dispStart}–${dispEnd}`;
      const durationLabel = this.fmtMinsDuration(block.duration_minutes || (endMin - startMin));
      const simObj = simById.get(simId);
      const isBackground = block.block_kind === 'SHIFT_READY';
      const programStyle = block.block_kind === 'SHIFT_IN_USE' ? getTestProgramStyle(block.test_program) : null;

      let toneClass = 'tone-shift-ready';
      let primaryLabel = 'READY';
      let tierIcon = 'check_circle';
      if (block.block_kind === 'SHIFT_IN_USE') {
        toneClass = 'tone-shift-in-use';
        primaryLabel = block.shift_name;
        tierIcon = programStyle?.icon || 'play_circle';
      } else if (block.block_kind === 'SHIFT_NA') {
        toneClass = 'tone-shift-na';
        primaryLabel = `${block.shift_name} · NA`;
        tierIcon = 'block';
      }

      const displayTier: BarDisplayTier = isBackground
        ? (proj.widthPct < 9 ? 'compact' : 'full')
        : this.resolveDisplayTier(proj.widthPct);

      const compactTag = block.block_kind === 'SHIFT_NA'
        ? 'NA'
        : (programStyle ? programStyle.shortLabel : this.shortenShiftName(block.shift_name));

      const detailBits: string[] = [];
      if (block.test_leader_name) detailBits.push(block.test_leader_name);
      if (block.notes) detailBits.push(block.notes);
      if (!detailBits.length && block.mission_name) detailBits.push(block.mission_name);
      const secondaryLabel = detailBits.length > 0
        ? detailBits.join(' · ')
        : (block.block_kind === 'SHIFT_READY'
          ? 'Ready for testing'
          : (block.block_kind === 'SHIFT_NA' ? 'Not available' : (programStyle?.label || 'Active shift')));

      const posBlock: PositionedShiftBlock = {
        block,
        leftPct: proj.leftPct,
        widthPct: proj.widthPct,
        topPx: TOP_PAD_PX,
        isBackground,
        toneClass,
        displayTier,
        programStyle,
        compactTag,
        tierIcon,
        deviceCode: simObj?.bay_code || simObj?.code || `#${simId}`,
        deviceName: simObj?.name || '',
        timeRangeLabel,
        primaryLabel,
        secondaryLabel,
        continuedFromPrev,
        continuesNextDay,
        durationLabel,
        hasNotes: Boolean(block.notes && block.notes.trim()),
        leaderOrMission: [block.test_leader_name, block.mission_name].filter(Boolean).join(' · ')
      };

      if (isBackground) {
        const list = bgShiftsBySim.get(simId) || [];
        list.push(posBlock);
        bgShiftsBySim.set(simId, list);
      } else {
        addWrapper(simId, { kind: 'shift', startMin, endMin, laneIndex: 0, ref: posBlock });
      }
    }

    // 3. Maintenance Windows (exact local time when ISO timestamps are present)
    for (const mb of this.maintenanceBlocks || []) {
      const simId = Number(mb.simulator_id);
      if (!simId || !visibleSimIds.has(simId)) continue;

      let startMin: number;
      let endMin: number;
      let timeRangeLabel = `${mb.start_time}–${mb.end_time}`;

      if (mb.start_date && mb.end_date) {
        const sMs = new Date(mb.start_date).getTime();
        const eMs = new Date(mb.end_date).getTime();
        if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs <= dayStartMs || sMs >= dayEndMs) continue;
        startMin = Math.max(0, (sMs - dayStartMs) / 60000);
        endMin = Math.min(1440, (eMs - dayStartMs) / 60000);
        const sLocal = new Date(sMs);
        const eLocal = new Date(eMs);
        timeRangeLabel = `${String(sLocal.getHours()).padStart(2, '0')}:${String(sLocal.getMinutes()).padStart(2, '0')}–${String(eLocal.getHours()).padStart(2, '0')}:${String(eLocal.getMinutes()).padStart(2, '0')}`;
      } else {
        startMin = this.hhMmToMinutes(mb.start_time);
        endMin = this.hhMmToMinutes(mb.end_time);
        if (endMin <= startMin) endMin = Math.min(1440, startMin + 90);
      }

      maintCount += 1;
      const proj = this.projectRange(startMin, endMin);
      if (!proj) continue;

      const simObj = simById.get(simId);
      const posMaint: PositionedMaintenanceBlock = {
        block: mb,
        leftPct: proj.leftPct,
        widthPct: proj.widthPct,
        topPx: TOP_PAD_PX,
        displayTier: this.resolveDisplayTier(proj.widthPct),
        deviceCode: simObj?.bay_code || simObj?.code || `#${simId}`,
        timeRangeLabel,
        durationLabel: this.fmtMinsDuration(endMin - startMin)
      };

      addWrapper(simId, { kind: 'maint', startMin, endMin, laneIndex: 0, ref: posMaint });
    }

    // 4. Pack Sub-Lanes per Simulator (Zero Overlaps!) & Compute Utilization
    const nextSortieMap = new Map<number, PositionedSortie[]>();
    const nextShiftMap = new Map<number, PositionedShiftBlock[]>();
    const nextMaintMap = new Map<number, PositionedMaintenanceBlock[]>();
    const nextMetaMap = new Map<number, SimLaneMeta>();

    for (const sim of this.sortedSimulators) {
      const simId = sim.id;
      const wraps = wrappersBySim.get(simId) || [];
      const rowCount = this.packIntervals(wraps);
      const heightPx = Math.max(70, rowCount * ROW_STEP_PX + TOP_PAD_PX * 2);

      const sBars: PositionedSortie[] = [];
      const shBars: PositionedShiftBlock[] = [...(bgShiftsBySim.get(simId) || [])];
      const mBars: PositionedMaintenanceBlock[] = [];

      for (const w of wraps) {
        w.ref.topPx = TOP_PAD_PX + w.laneIndex * ROW_STEP_PX;
        if (w.kind === 'sortie') sBars.push(w.ref);
        else if (w.kind === 'shift') shBars.push(w.ref);
        else mBars.push(w.ref);
      }

      const mode = resolveSimulatorSchedulingMode(sim);
      const backendSimHours = this.hoursSummary?.bySimulator?.[simId];
      const cfg = sim.schedule_config;
      const availHours = backendSimHours?.scheduledHours !== undefined
        ? backendSimHours.scheduledHours
        : (cfg?.operating_start && cfg?.operating_end
          ? computeOperatingWindowHours(cfg.operating_start, cfg.operating_end)
          : (Number(sim.daily_available_hours) || 12));
      const bookedHours = backendSimHours?.actualHours !== undefined
        ? backendSimHours.actualHours
        : Math.round(((bookedMinBySim.get(simId) || 0) / 60) * 10) / 10;
      const utilPct = availHours > 0 ? Math.min(100, Math.round((bookedHours / availHours) * 100)) : 0;

      nextSortieMap.set(simId, sBars);
      nextShiftMap.set(simId, shBars);
      nextMaintMap.set(simId, mBars);
      nextMetaMap.set(simId, {
        heightPx,
        bookedHours,
        availHours,
        utilPct,
        mode,
        offBands: this.computeOffHoursBands(sim)
      });
    }

    this.unassignedHeightPx = 70;
    this.unassignedBars = [];

    this.barsBySimulator = nextSortieMap;
    this.shiftBarsBySimulator = nextShiftMap;
    this.maintBarsBySimulator = nextMaintMap;
    this.laneMetaBySimulator = nextMetaMap;
    this.daySortieCount = sortieCount;
    this.dayShiftInUseCount = shiftInUse;
    this.dayShiftReadyCount = shiftReady;
    this.dayMaintCount = maintCount;

    let sumActual = 0;
    let sumSched = 0;
    for (const meta of nextMetaMap.values()) {
      sumActual += meta.bookedHours;
      sumSched += meta.availHours;
    }
    this.totalActualHours = Math.round(sumActual * 10) / 10;
    this.totalScheduledHours = Math.round(sumSched * 10) / 10;
    this.totalUtilPct = this.totalScheduledHours > 0
      ? Math.min(100, Math.round((this.totalActualHours / this.totalScheduledHours) * 100))
      : 0;
  }

  private resolveTone(op: Operation): string {
    if (op.status === 'CANCELLED') return 'tone-cancelled';
    if (op.outcome === 'INTERRUPTED_TECH') return 'tone-tech-abort';
    if (op.outcome === 'COMPLETED_WITH_SNAGS') return 'tone-snag';
    if (op.status === 'IN_PROGRESS') return 'tone-live';
    if (op.status === 'COMPLETED' || op.outcome === 'CLEAN') return 'tone-clean';
    if (op.status === 'ON_HOLD') return 'tone-hold';
    return 'tone-planned';
  }

  trackByGroupKind(_: number, g: TimelineLaneGroup): string { return g.kind; }
  trackBySimId(_: number, s: Simulator): number { return s.id; }
  trackByBarId(_: number, b: PositionedSortie): number { return b.op.id; }
  trackByShiftBlockId(_: number, b: PositionedShiftBlock): string { return b.block.id; }
  trackByMaintBlockId(_: number, b: PositionedMaintenanceBlock): string { return b.block.id; }
}
