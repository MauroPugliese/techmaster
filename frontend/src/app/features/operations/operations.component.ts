import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { debounceTime, skip, takeUntil } from 'rxjs/operators';
import {
  ApiService,
  AuthService,
  SocketService
} from '../../core/services/services';
import {
  ExternalCrewSuggestions,
  ShiftUsageStatus,
  Simulator,
  SimulatorDailyLog,
  SimulatorStatus,
  TimelineHoursSummary,
  TimelineMaintenanceBlock,
  TimelineShiftBlock
} from '../../core/models/interfaces';
import { SlidingTabsDirective } from '../../shared/directives/sliding-tabs.directive';
import { CountUpDirective } from '../../shared/directives/count-up.directive';
import {
  MotionCountUpDirective,
  MotionMagneticDirective,
  MotionSpotlightDirective,
  MotionStaggerDirective,
  expandCollapse
} from '../../shared/animations';
import { DropdownComponent, DropdownOptionComponent } from '../../shared/components/dropdown/dropdown.component';
import { ReportButtonComponent } from '../../shared/components/report-button/report-button.component';
import { OperationModalsComponent } from './modals/operation-modals.component';
import { SortieBayTimelineComponent } from './bay-timeline/sortie-bay-timeline.component';
import { StationMntRecordsModalComponent } from '../simulators/modals/station-mnt-records-modal.component';
import {
  DEVICE_CLASS_ORDER,
  SHIFT_USAGE_STATUS_META,
  SIM_STATUS_META,
  STATION_KIND_LABELS,
  formatMinutesHhMm,
  getTestProgramStyle,
  sortByDeviceClass
} from '../simulators/simulator-helpers';

type DeckKind = 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE';
const DECK_KINDS: DeckKind[] = ['TEST_PLACE', 'IOS_CONSOLE', 'PROC_DEVICE'];
const USAGE_RANK: Record<string, number> = { IN_USE: 0, READY: 1, NA: 2 };

@Component({
    selector: 'app-operations',
    imports: [
    FormsModule,
    SlidingTabsDirective,
    CountUpDirective,
    MotionStaggerDirective,
    MotionSpotlightDirective,
    MotionCountUpDirective,
    MotionMagneticDirective,
    RouterLink,
    DropdownComponent,
    DropdownOptionComponent,
    OperationModalsComponent,
    SortieBayTimelineComponent,
    ReportButtonComponent,
    StationMntRecordsModalComponent
],
    templateUrl: './operations.component.html',
    styleUrls: ['./operations.component.scss'],
    animations: [expandCollapse],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class OperationsComponent implements OnInit, OnDestroy {
  @ViewChild(OperationModalsComponent) modals?: OperationModalsComponent;
  @ViewChild('mntRecordsModal') mntRecordsModal?: StationMntRecordsModalComponent;
  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;

  private destroy$ = new Subject<void>();
  private actionHandled = false;
  private pendingNewAction = false;
  private shiftsLoaded = false;
  private timelineReqSeq = 0;

  timelineShiftBlocks: TimelineShiftBlock[] = [];
  timelineMaintenanceBlocks: TimelineMaintenanceBlock[] = [];
  timelineShiftStatuses: Record<number, ShiftUsageStatus> = {};
  timelineShiftsByKind: Record<string, Array<{ id: number; shift_number: number; shift_name: string }>> = {};
  hoursSummary: TimelineHoursSummary | null = null;
  simulators: Simulator[] = [];
  crewSuggestions: ExternalCrewSuggestions = { instructors: [], pilots: [], missions: [], scenarios: [], customers: [] };

  viewMode: 'timeline' | 'log' = 'timeline';
  timelineDate = SortieBayTimelineComponent.todayIso();
  showFleetDeck = false;
  deckKindFilter: DeckKind | 'ALL' = 'ALL';
  deckSimulators: Simulator[] = [];
  /** Devices of the 24h timeline: the deck narrowed down by the search text. */
  timelineSimulators: Simulator[] = [];
  /** Rows of the Shift Log for the current filters. */
  filteredShiftLogBlocks: TimelineShiftBlock[] = [];
  testPlaceCount = 0;
  iosConsoleCount = 0;
  procDeviceCount = 0;
  todayPlantLog: SimulatorDailyLog | null = null;

  searchQuery = '';
  simulatorFilter: number | '' = '';

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private socketService: SocketService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.applyQueryParams(this.route.snapshot.queryParams, false);

    this.route.queryParams.pipe(skip(1), takeUntil(this.destroy$)).subscribe(qp => {
      this.applyQueryParams(qp, true);
    });

    this.loadSimulators();
    this.loadTimelineShiftBlocks();
    this.loadCrewSuggestions();

    this.socketService.domainUpdates$
      .pipe(debounceTime(450), takeUntil(this.destroy$))
      .subscribe(evt => {
        const d = evt?.domain;
        if (!d || d === 'operations' || d === 'daily-ops' || d === 'simulators' || d === 'maintenance') {
          this.loadTimelineShiftBlocks();
          this.loadSimulators();
        }
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadSimulators(): void {
    this.api.get<any>('/simulators').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const nonFfs = (res?.data || []).filter((s: Simulator) => (s.station_kind || 'TEST_PLACE') !== 'FFS_BAY');
        this.simulators = sortByDeviceClass(nonFfs);
        this.refreshView();
        this.openPendingEntry();
      }
    });
  }

  loadCrewSuggestions(): void {
    this.api.get<{ data: ExternalCrewSuggestions }>('/simulators/crew-suggestions')
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          if (res?.data) {
            this.crewSuggestions = res.data;
            this.cdr.markForCheck();
          }
        },
        error: () => {}
      });
  }

  loadTimelineShiftBlocks(): void {
    const seq = ++this.timelineReqSeq;
    const params: Record<string, string> = { date: this.timelineDate };
    if (this.deckKindFilter !== 'ALL') {
      params['station_kind'] = this.deckKindFilter;
    }
    this.api
      .get<any>('/simulators/daily-sheet/timeline', params)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          if (seq !== this.timelineReqSeq) return;
          const data = res?.data;
          this.timelineShiftBlocks = data?.blocks || [];
          this.timelineMaintenanceBlocks = data?.maintenanceBlocks || [];
          this.timelineShiftStatuses = data?.statusBySimulator || {};
          this.timelineShiftsByKind = data?.shiftsByKind || {};
          this.hoursSummary = data?.hoursSummary || null;
          const hours = data?.operatingHours;
          this.todayPlantLog = hours?.TEST_PLACE || hours?.IOS_CONSOLE || hours?.PROC_DEVICE || null;
          this.shiftsLoaded = true;
          this.refreshView();
          this.openPendingEntry();
        }
      });
  }

  openShiftBlockInSimulators(block: TimelineShiftBlock): void {
    const sim = this.simulators.find(s => Number(s.id) === Number(block.simulator_id));
    if (this.auth.canWrite && sim && this.modals) {
      const kind = sim.station_kind || block.station_kind || 'TEST_PLACE';
      this.modals.openQuickShiftModal({
        simulator: sim,
        dateIso: this.timelineDate,
        block,
        availableShifts: this.timelineShiftsByKind[kind] || []
      });
      return;
    }
    this.navigateToDailySheet({ stationKind: block.station_kind, dateIso: this.timelineDate });
  }

  navigateToDailySheet(ev: { stationKind: string; dateIso: string }): void {
    const view = ev.stationKind === 'IOS_CONSOLE'
      ? 'ios-consoles'
      : ev.stationKind === 'PROC_DEVICE'
        ? 'proc-devices'
        : (ev.stationKind === 'FFS_BAY' ? 'ffs-shifts' : 'test-places');
    this.router.navigate(['/simulators'], {
      queryParams: { view, date: ev.dateIso || this.timelineDate }
    });
  }

  openMaintenanceBlock(block: TimelineMaintenanceBlock): void {
    if (block.source === 'PLANNED_MAINT') {
      this.router.navigate(['/maintenance/planned']);
    } else {
      this.router.navigate(['/maintenance'], { queryParams: { simulatorId: block.simulator_id } });
    }
  }

  deckChipDotColor(sim: Simulator): string {
    const shiftSt = this.timelineShiftStatuses[sim.id];
    if (shiftSt && SHIFT_USAGE_STATUS_META[shiftSt]) {
      return SHIFT_USAGE_STATUS_META[shiftSt].dot;
    }
    return this.simStatusMeta(sim.status).color;
  }

  deckChipStatusLabel(sim: Simulator): string {
    const shiftSt = this.timelineShiftStatuses[sim.id];
    if (shiftSt && SHIFT_USAGE_STATUS_META[shiftSt]) {
      return SHIFT_USAGE_STATUS_META[shiftSt].label;
    }
    return this.simStatusMeta(sim.status).label;
  }

  setDeckKindFilter(kind: DeckKind | 'ALL'): void {
    if (this.deckKindFilter === kind) return;
    this.deckKindFilter = kind;
    if (kind !== 'ALL' && this.simulatorFilter !== '') {
      const selected = this.simulators.find(s => Number(s.id) === Number(this.simulatorFilter));
      if (!selected || (selected.station_kind || 'TEST_PLACE') !== kind) {
        this.simulatorFilter = '';
      }
    }
    this.refreshView();
    this.loadTimelineShiftBlocks();
  }

  get kindScopedSimulators(): Simulator[] {
    if (this.deckKindFilter === 'ALL') return this.simulators;
    return this.simulators.filter(s => (s.station_kind || 'TEST_PLACE') === this.deckKindFilter);
  }

  simModeMeta(sim: Simulator) {
    const k = sim.station_kind || 'TEST_PLACE';
    if (k === 'IOS_CONSOLE') return { label: 'IOS Console', short: 'IOS', bg: '#ECFEFF', color: '#0E7490' };
    if (k === 'PROC_DEVICE') return { label: 'Proc. Device', short: 'PD', bg: '#F5F3FF', color: '#6D28D9' };
    return { label: 'Test Place', short: 'TP', bg: '#EFF6FF', color: '#1D4ED8' };
  }

  /** Applies the device, class and text filters to the deck, the timeline and the log. */
  private refreshView(): void {
    const countOf = (kind: DeckKind) => this.simulators.filter(s => (s.station_kind || 'TEST_PLACE') === kind).length;
    [this.testPlaceCount, this.iosConsoleCount, this.procDeviceCount] = DECK_KINDS.map(countOf);

    this.deckSimulators = this.kindScopedSimulators.filter(
      s => this.simulatorFilter === '' || Number(s.id) === Number(this.simulatorFilter)
    );
    this.filteredShiftLogBlocks = this.buildShiftLog();

    const q = this.searchQuery.trim().toLowerCase();
    const withMatchingShift = new Set(this.filteredShiftLogBlocks.map(b => Number(b.simulator_id)));
    this.timelineSimulators = q
      ? this.deckSimulators.filter(s => withMatchingShift.has(Number(s.id)) || this.deviceText(s).includes(q))
      : this.deckSimulators;
    this.cdr.markForCheck();
  }

  trackBySimId(_: number, sim: Simulator): number {
    return sim.id;
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable;
    if (isEditable) return;
    if (this.searchInput?.nativeElement) {
      e.preventDefault();
      this.searchInput.nativeElement.focus();
    }
  }

  private applyQueryParams(qp: Record<string, any>, reload: boolean): void {
    const date = String(qp['date'] || '');
    const opensDay = /^\d{4}-\d{2}-\d{2}$/.test(date);
    if (opensDay) {
      // A link to a day (global search) shows exactly what it points to: filters left on the page are dropped
      this.timelineDate = date;
      this.deckKindFilter = 'ALL';
      this.searchQuery = '';
      this.simulatorFilter = '';
    }
    if (qp['view'] === 'log' || qp['view'] === 'timeline') {
      this.viewMode = qp['view'];
    }
    if (qp['simulatorId'] !== undefined) {
      const simId = Number(qp['simulatorId']);
      this.simulatorFilter = simId > 0 ? simId : '';
    }
    if (qp['search'] !== undefined) {
      this.searchQuery = String(qp['search'] || '');
    }
    this.refreshView();
    if (reload && opensDay) {
      this.loadTimelineShiftBlocks();
    }

    const opensForm = qp['action'] === 'new' && !this.actionHandled;
    this.actionHandled = qp['action'] === 'new';
    if (opensForm || opensDay) {
      setTimeout(() => {
        if (opensForm) this.openQuickShiftEntry();
        // Off the address once applied, so the same link works again after the page has moved on
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { action: null, date: null, view: null },
          queryParamsHandling: 'merge',
          replaceUrl: true
        });
      }, 0);
    }
  }

  onSearchModelChange(val: string): void {
    this.searchQuery = val;
    this.refreshView();
  }

  clearSearch(): void {
    this.onSearchModelChange('');
  }

  applyFilters(): void {
    this.refreshView();
  }

  get hasActiveFilters(): boolean {
    return this.searchQuery.trim() !== '' || this.simulatorFilter !== '';
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.simulatorFilter = '';
    this.deckKindFilter = 'ALL';
    this.refreshView();
    this.loadTimelineShiftBlocks();
  }

  selectDeckSimulator(simId: number): void {
    this.simulatorFilter = this.simulatorFilter === simId ? '' : simId;
    this.applyFilters();
  }

  get isTimelineToday(): boolean {
    return this.timelineDate === SortieBayTimelineComponent.todayIso();
  }

  shiftTimelineDay(delta: number): void {
    const [y, m, d] = this.timelineDate.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
    const next = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    this.onTimelineDateChange(next);
  }

  goTimelineToday(): void {
    this.onTimelineDateChange(SortieBayTimelineComponent.todayIso());
  }

  onTimelineDateChange(dateIso: string): void {
    this.timelineDate = dateIso;
    this.loadTimelineShiftBlocks();
  }

  onTimelineScheduleSlot(evt: { simulatorId: number; simulator?: Simulator; hour: number }): void {
    if (!this.auth.canWrite) return;
    const sim = evt.simulator || this.simulators.find(s => Number(s.id) === Number(evt.simulatorId));
    if (!sim) return;
    const kind = sim.station_kind || 'TEST_PLACE';
    this.modals?.openQuickShiftModal({
      simulator: sim,
      dateIso: this.timelineDate,
      startHour: evt.hour,
      availableShifts: this.timelineShiftsByKind[kind] || []
    });
  }

  openSimulatorWorkspace(simId: number, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(['/simulators'], { queryParams: { id: simId } });
  }

  openStationMnt(sim: Simulator, event: Event): void {
    event.stopPropagation();
    this.mntRecordsModal?.open(sim.id, sim.name);
  }

  onMntMutated(): void {
    this.loadSimulators();
  }

  // ── Modal & Mutation Triggers ──────────────────────────────────────────────
  /** "Log Test Shift" links open the form as soon as devices and shifts of the day are there. */
  private openPendingEntry(): void {
    if (!this.pendingNewAction || !this.shiftsLoaded || !this.simulators.length) return;
    this.pendingNewAction = false;
    this.openQuickShiftEntry();
  }

  openQuickShiftEntry(): void {
    // With a device filter on, the deck holds just that device
    const sim = this.deckSimulators[0] || this.simulators[0];
    if (!sim || !this.shiftsLoaded) {
      this.pendingNewAction = true;
      return;
    }
    const kind = sim.station_kind || 'TEST_PLACE';
    this.modals?.openQuickShiftModal({
      simulator: sim,
      dateIso: this.timelineDate,
      availableShifts: this.timelineShiftsByKind[kind] || []
    });
  }

  private buildShiftLog(): TimelineShiftBlock[] {
    const visibleIds = new Set(this.deckSimulators.map(s => Number(s.id)));
    const q = this.searchQuery.trim().toLowerCase();
    const kindRank = (b: TimelineShiftBlock) => DEVICE_CLASS_ORDER[b.station_kind || 'TEST_PLACE'] ?? 99;
    const deviceName = (b: TimelineShiftBlock) => {
      const device = this.blockDevice(b);
      return String(device?.bay_code || device?.code || '');
    };
    return this.timelineShiftBlocks
      .filter(b => visibleIds.has(Number(b.simulator_id)) && (!q || this.blockText(b).includes(q)))
      .sort((a, b) =>
        kindRank(a) - kindRank(b)
        || (USAGE_RANK[a.usage_status] ?? 3) - (USAGE_RANK[b.usage_status] ?? 3)
        || (a.shift_number || 1) - (b.shift_number || 1)
        || deviceName(a).localeCompare(deviceName(b), undefined, { numeric: true, sensitivity: 'base' })
      );
  }

  private deviceText(sim?: Simulator): string {
    return [sim?.bay_code, sim?.code, sim?.name].filter(Boolean).join(' ').toLowerCase();
  }

  private blockText(b: TimelineShiftBlock): string {
    const written = [
      b.shift_name, b.test_program, b.test_leader_name, b.mission_name,
      b.instructor_name, b.pilot_name, b.copilot_name, b.scenario_code, b.notes, b.usage_status
    ].filter(Boolean).join(' ').toLowerCase();
    return `${this.deviceText(this.blockDevice(b))} ${written}`;
  }

  blockDevice(block: TimelineShiftBlock): Simulator | undefined {
    return this.simulators.find(s => Number(s.id) === Number(block.simulator_id));
  }

  blockKindLabel(block: TimelineShiftBlock): string {
    return STATION_KIND_LABELS[block.station_kind || 'TEST_PLACE'] || 'Test Place';
  }

  blockStatusMeta(block: TimelineShiftBlock) {
    return SHIFT_USAGE_STATUS_META[block.usage_status] || SHIFT_USAGE_STATUS_META.READY;
  }

  blockDurationLabel(block: TimelineShiftBlock): string {
    if (block.usage_status !== 'IN_USE') return '—';
    return formatMinutesHhMm(block.duration_minutes);
  }

  deviceActualHours(sim: Simulator): number {
    return this.hoursSummary?.bySimulator?.[sim.id]?.actualHours
      ?? sim.telemetry?.todayActualHours
      ?? 0;
  }

  deviceScheduledHours(sim: Simulator): number {
    return this.hoursSummary?.bySimulator?.[sim.id]?.scheduledHours
      ?? sim.telemetry?.todayScheduledHours
      ?? 12;
  }

  trackByBlockId(_: number, b: TimelineShiftBlock): string {
    return b.id;
  }

  onMutated(): void {
    this.api.notifyNavBadgesChanged();
    this.loadTimelineShiftBlocks();
    this.loadSimulators();
    this.loadCrewSuggestions();
  }

  simStatusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  programStyle(program?: string | null) { return getTestProgramStyle(program); }
}
