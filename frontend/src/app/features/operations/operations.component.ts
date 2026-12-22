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
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { debounceTime, distinctUntilChanged, skip, takeUntil } from 'rxjs/operators';
import {
  ApiService,
  AuthService,
  ConfirmService,
  DateFilterService,
  SocketService,
  ToastService,
  UiCustomizationService,
  UiSectionPreferences
} from '../../core/services/services';
import {
  ExternalCrewSuggestions,
  Operation,
  OperationStatus,
  OperationSummary,
  OperationType,
  ShiftUsageStatus,
  Simulator,
  SimulatorDailyLog,
  SimulatorSchedulingMode,
  SimulatorStationKind,
  SimulatorStatus,
  SortieOutcome,
  TimelineHoursSummary,
  TimelineMaintenanceBlock,
  TimelineShiftBlock,
  User
} from '../../core/models/interfaces';
import { ExportMenuComponent } from '../../shared/components/export-menu/export-menu.component';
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
  resolveSimulatorSchedulingMode,
  sortByDeviceClass
} from '../simulators/simulator-helpers';
import {
  SORTIE_OUTCOME_META,
  formatDurationMinutes,
  formatDurationRange,
  formatEnumLabel,
  getOutcomeMeta,
  getPriorityBadgeClass,
  getStatusBadgeClass,
  getUserDisplayName,
  getUserInitials,
  isOperationOverdue
} from './operation-helpers';

@Component({
  selector: 'app-operations',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DatePipe,
    SlidingTabsDirective,
    CountUpDirective,
    MotionStaggerDirective,
    MotionSpotlightDirective,
    MotionCountUpDirective,
    MotionMagneticDirective,
    RouterLink,
    ExportMenuComponent,
    DropdownComponent,
    DropdownOptionComponent,
    OperationModalsComponent,
    SortieBayTimelineComponent,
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
  private search$ = new Subject<string>();
  private actionHandled = false;
  private pendingNewAction = false;
  private pendingNewSimId: number | undefined;
  private opsReqSeq = 0;
  private timelineReqSeq = 0;
  private readonly emptyOps: Operation[] = [];
  private boardByStatus: Record<string, Operation[]> = {};
  Math = Math;

  operations: Operation[] = [];
  timelineOps: Operation[] = [];
  timelineShiftBlocks: TimelineShiftBlock[] = [];
  timelineMaintenanceBlocks: TimelineMaintenanceBlock[] = [];
  timelineShiftStatuses: Record<number, ShiftUsageStatus> = {};
  timelineShiftsByKind: Record<string, Array<{ id: number; shift_number: number; shift_name: string }>> = {};
  hoursSummary: TimelineHoursSummary | null = null;
  simulators: Simulator[] = [];
  opTypes: OperationType[] = [];
  staffUsers: Partial<User>[] = [];
  crewSuggestions: ExternalCrewSuggestions = { instructors: [], pilots: [], missions: [], scenarios: [], customers: [] };
  summary: OperationSummary | null = null;
  uiPrefs: UiSectionPreferences | null = null;

  loading = true;
  total = 0;
  page = 1;
  pageSize = 20;
  readonly pageSizeOptions = [10, 20, 50, 100];
  viewMode: 'timeline' | 'log' = 'timeline';
  timelineDate = SortieBayTimelineComponent.todayIso();
  showFleetDeck = false;
  deckKindFilter: 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE' | 'ALL' = 'ALL';
  deckModeFilter: 'ALL' | SimulatorSchedulingMode = 'ALL';
  deckSimulators: Simulator[] = [];
  ffsBayCount = 0;
  testPlaceCount = 0;
  iosConsoleCount = 0;
  procDeviceCount = 0;
  sortiesModeCount = 0;
  shiftsModeCount = 0;
  exportParams: Record<string, any> = {};
  todayPlantLog: SimulatorDailyLog | null = null;

  searchQuery = '';
  statusFilter = '';
  priorityFilter = '';
  typeFilter: number | '' = '';
  simulatorFilter: number | '' = '';
  outcomeFilter: '' | SortieOutcome = '';
  showAdvancedFilters = false;
  sortBy = 'start_date';
  sortDir: 'ASC' | 'DESC' = 'DESC';

  readonly outcomeOptions: Array<{ value: SortieOutcome; label: string }> = [
    { value: 'PENDING', label: SORTIE_OUTCOME_META.PENDING.label },
    { value: 'CLEAN', label: SORTIE_OUTCOME_META.CLEAN.label },
    { value: 'COMPLETED_WITH_SNAGS', label: SORTIE_OUTCOME_META.COMPLETED_WITH_SNAGS.label },
    { value: 'INTERRUPTED_TECH', label: SORTIE_OUTCOME_META.INTERRUPTED_TECH.label },
    { value: 'NO_SHOW', label: SORTIE_OUTCOME_META.NO_SHOW.label },
    { value: 'CANCELLED', label: SORTIE_OUTCOME_META.CANCELLED.label }
  ];

  openMenuOpId: number | null = null;
  selectedIds = new Set<number>();
  bulkStatus = '';
  bulkPriority = '';
  bulkBusy = false;

  readonly boardColumns: { status: OperationStatus; label: string; color: string }[] = [
    { status: 'PLANNED', label: 'Planned', color: '#5C6BC0' },
    { status: 'IN_PROGRESS', label: 'In Progress', color: '#0288D1' },
    { status: 'ON_HOLD', label: 'On Hold', color: '#D97706' },
    { status: 'COMPLETED', label: 'Completed', color: '#16A34A' }
  ];

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private dateFilter: DateFilterService,
    private socketService: SocketService,
    private uiCustomization: UiCustomizationService,
    private toast: ToastService,
    private confirm: ConfirmService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.applyQueryParams(this.route.snapshot.queryParams, false);

    this.route.queryParams.pipe(skip(1), takeUntil(this.destroy$)).subscribe(qp => {
      this.applyQueryParams(qp, true);
    });

    this.api.get<any>('/operations/types').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => { this.opTypes = res?.data || []; this.cdr.markForCheck(); }
    });

    this.api.get<any>('/operations/staff').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => { this.staffUsers = res?.data || []; this.cdr.markForCheck(); }
    });

    this.loadSimulators();
    this.loadTimelineShiftBlocks();
    this.loadCrewSuggestions();

    this.search$
      .pipe(debounceTime(280), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(val => {
        this.searchQuery = val;
        this.page = 1;
        this.loadOperations();
        this.loadTimelineOps();
      });

    this.dateFilter.range$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.page = 1;
        this.loadSummary();
        this.loadOperations();
        this.loadTimelineOps();
      });

    this.socketService.domainUpdates$
      .pipe(debounceTime(450), takeUntil(this.destroy$))
      .subscribe(evt => {
        const d = evt?.domain;
        if (!d || d === 'operations' || d === 'daily-ops' || d === 'simulators' || d === 'maintenance') {
          this.loadSummary();
          this.loadOperations();
          this.loadTimelineOps();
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
        this.recomputeDeckSimulators();
        if (this.pendingNewAction && this.simulators.length > 0) {
          this.pendingNewAction = false;
          const simId = this.pendingNewSimId;
          this.pendingNewSimId = undefined;
          this.openQuickShiftEntry(simId);
        }
        this.cdr.markForCheck();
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
    const params: Record<string, string> = { date: this.timelineDate };
    if (this.deckKindFilter !== 'ALL') {
      params['station_kind'] = this.deckKindFilter;
    }
    this.api
      .get<any>('/simulators/daily-sheet/timeline', params)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          const data = res?.data;
          this.timelineShiftBlocks = data?.blocks || [];
          this.timelineMaintenanceBlocks = data?.maintenanceBlocks || [];
          this.timelineShiftStatuses = data?.statusBySimulator || {};
          this.timelineShiftsByKind = data?.shiftsByKind || {};
          this.hoursSummary = data?.hoursSummary || null;
          if (data?.operatingHours?.TEST_PLACE) {
            this.todayPlantLog = data.operatingHours.TEST_PLACE;
          } else if (data?.operatingHours?.IOS_CONSOLE) {
            this.todayPlantLog = data.operatingHours.IOS_CONSOLE;
          } else if (data?.operatingHours?.PROC_DEVICE) {
            this.todayPlantLog = data.operatingHours.PROC_DEVICE;
          }
          this.cdr.markForCheck();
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

  setDeckKindFilter(kind: 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE' | 'ALL'): void {
    if (this.deckKindFilter === kind) return;
    this.deckKindFilter = kind;
    if (kind !== 'ALL' && this.simulatorFilter !== '') {
      const selected = this.simulators.find(s => Number(s.id) === Number(this.simulatorFilter));
      if (!selected || (selected.station_kind || 'TEST_PLACE') !== kind) {
        this.simulatorFilter = '';
      }
    }
    this.recomputeDeckSimulators();
    this.syncExportParams();
    this.loadTimelineShiftBlocks();
    this.cdr.markForCheck();
  }

  get kindScopedSimulators(): Simulator[] {
    if (this.deckKindFilter === 'ALL') return this.simulators;
    return this.simulators.filter(s => (s.station_kind || 'TEST_PLACE') === this.deckKindFilter);
  }

  setDeckModeFilter(mode: 'ALL' | SimulatorSchedulingMode): void {
    if (this.deckModeFilter === mode) return;
    this.deckModeFilter = mode;
    this.recomputeDeckSimulators();
    this.cdr.markForCheck();
  }

  simModeMeta(sim: Simulator) {
    const k = sim.station_kind || 'TEST_PLACE';
    if (k === 'IOS_CONSOLE') return { label: 'IOS Console', short: 'IOS', bg: '#ECFEFF', color: '#0E7490' };
    if (k === 'PROC_DEVICE') return { label: 'Proc. Device', short: 'PD', bg: '#F5F3FF', color: '#6D28D9' };
    return { label: 'Test Place', short: 'TP', bg: '#EFF6FF', color: '#1D4ED8' };
  }

  private recomputeDeckSimulators(): void {
    let tp = 0;
    let ios = 0;
    let pd = 0;
    for (const s of this.simulators) {
      const k = s.station_kind || 'TEST_PLACE';
      if (k === 'TEST_PLACE') tp += 1;
      else if (k === 'IOS_CONSOLE') ios += 1;
      else if (k === 'PROC_DEVICE') pd += 1;
    }
    this.ffsBayCount = 0;
    this.testPlaceCount = tp;
    this.iosConsoleCount = ios;
    this.procDeviceCount = pd;
    this.sortiesModeCount = 0;
    this.shiftsModeCount = this.simulators.length;

    const selectedSimId = this.simulatorFilter !== '' ? Number(this.simulatorFilter) : null;
    this.deckSimulators = this.simulators.filter(s => {
      if (selectedSimId && Number(s.id) !== selectedSimId) {
        return false;
      }
      if (this.deckKindFilter !== 'ALL' && (s.station_kind || 'TEST_PLACE') !== this.deckKindFilter) {
        return false;
      }
      return true;
    });
  }

  private syncExportParams(): void {
    this.exportParams = {
      status: this.statusFilter,
      priority: this.priorityFilter,
      type_id: this.typeFilter,
      simulator_id: this.simulatorFilter,
      station_kind: this.deckKindFilter !== 'ALL' ? this.deckKindFilter : '',
      outcome: this.outcomeFilter,
      search: this.searchQuery
    };
  }

  trackBySimId(_: number, sim: Simulator): number {
    return sim.id;
  }

  trackByOpId(_: number, op: Operation): number {
    return op.id;
  }

  loadTimelineOps(): void {
    const seq = ++this.timelineReqSeq;
    this.api.get<any>('/operations', {
      date: this.timelineDate,
      simulator_id: this.simulatorFilter || '',
      outcome: this.outcomeFilter || '',
      status: this.statusFilter || '',
      priority: this.priorityFilter || '',
      type_id: this.typeFilter || '',
      search: this.searchQuery.trim(),
      limit: 200
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        if (seq !== this.timelineReqSeq) return;
        this.timelineOps = res?.data?.items || [];
        this.cdr.markForCheck();
      }
    });
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.openMenuOpId !== null) {
      this.openMenuOpId = null;
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && this.openMenuOpId !== null) {
      this.openMenuOpId = null;
      return;
    }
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
    let changed = false;
    if (qp['status'] !== undefined) {
      const st = String(qp['status'] || '').toUpperCase();
      const allowed = ['', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'OVERDUE'];
      if (allowed.includes(st) && this.statusFilter !== st) {
        this.statusFilter = st;
        changed = true;
      }
    }
    if (qp['simulatorId'] !== undefined) {
      const simId = qp['simulatorId'] ? Number(qp['simulatorId']) : '';
      const validId = simId && Number.isFinite(simId) ? simId : '';
      if (this.simulatorFilter !== validId) {
        this.simulatorFilter = validId;
        changed = true;
      }
    }
    if (qp['search'] !== undefined) {
      const q = String(qp['search'] || '');
      if (this.searchQuery !== q) {
        this.searchQuery = q;
        changed = true;
      }
    }
    if (qp['action'] !== 'new') {
      this.actionHandled = false;
    }
    if (qp['action'] === 'new' && !this.actionHandled) {
      this.actionHandled = true;
      const preSim = qp['simulatorId'] ? Number(qp['simulatorId']) : (this.simulatorFilter || undefined);
      setTimeout(() => {
        this.openModal(undefined, typeof preSim === 'number' && Number.isFinite(preSim) ? preSim : undefined);
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { action: null },
          queryParamsHandling: 'merge',
          replaceUrl: true
        });
      }, 0);
    }
    if (reload && changed) {
      this.page = 1;
      this.loadOperations();
      this.loadTimelineOps();
    }
    this.cdr.markForCheck();
  }

  loadSummary(): void {
    this.api.get<any>('/operations/summary', {
      simulator_id: this.simulatorFilter || ''
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.summary = res?.data || null;
        this.cdr.markForCheck();
      }
    });
  }

  loadOperations(): void {
    const seq = ++this.opsReqSeq;
    this.loading = true;
    this.openMenuOpId = null;
    this.syncExportParams();

    this.api.get<any>('/operations', {
      status: this.statusFilter,
      priority: this.priorityFilter,
      type_id: this.typeFilter || '',
      simulator_id: this.simulatorFilter || '',
      outcome: this.outcomeFilter || '',
      search: this.searchQuery.trim(),
      sort_by: this.sortBy,
      sort_dir: this.sortDir,
      page: this.page,
      limit: this.pageSize
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        if (seq !== this.opsReqSeq) return;
        this.operations = res?.data?.items || [];
        this.total = res?.data?.total ?? this.operations.length;
        this.recomputeBoardGroups();
        const visibleIds = new Set(this.operations.map(o => o.id));
        this.selectedIds = new Set([...this.selectedIds].filter(id => visibleIds.has(id)));
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.opsReqSeq) return;
        this.loading = false;
        this.cdr.markForCheck();
      }
    });
  }

  private recomputeBoardGroups(): void {
    const map: Record<string, Operation[]> = {};
    for (const col of this.boardColumns) map[col.status] = [];
    for (const op of this.operations) {
      if (!map[op.status]) map[op.status] = [];
      map[op.status].push(op);
    }
    this.boardByStatus = map;
  }

  onSearchModelChange(val: string): void {
    this.searchQuery = val;
    this.search$.next(val);
    this.cdr.markForCheck();
  }

  clearSearch(): void {
    this.searchQuery = '';
    this.search$.next('');
    this.page = 1;
    this.loadOperations();
    this.cdr.markForCheck();
  }

  applyFilters(): void {
    this.page = 1;
    this.recomputeDeckSimulators();
    this.loadOperations();
    this.loadTimelineOps();
    this.loadSummary();
    this.cdr.markForCheck();
  }

  filterByKpi(status: string): void {
    this.statusFilter = this.statusFilter === status ? '' : status;
    this.applyFilters();
  }

  filterBySnags(): void {
    this.outcomeFilter = this.outcomeFilter === 'COMPLETED_WITH_SNAGS' ? '' : 'COMPLETED_WITH_SNAGS';
    this.applyFilters();
  }

  get advancedFilterCount(): number {
    let count = 0;
    if (this.outcomeFilter !== '') count++;
    if (this.typeFilter !== '') count++;
    if (this.priorityFilter !== '') count++;
    return count;
  }

  get hasActiveFilters(): boolean {
    return Boolean(
      this.searchQuery.trim() ||
      this.statusFilter ||
      this.priorityFilter ||
      this.typeFilter !== '' ||
      this.simulatorFilter !== '' ||
      this.outcomeFilter !== ''
    );
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.statusFilter = '';
    this.priorityFilter = '';
    this.typeFilter = '';
    this.simulatorFilter = '';
    this.outcomeFilter = '';
    this.deckKindFilter = 'ALL';
    this.recomputeDeckSimulators();
    this.loadTimelineShiftBlocks();
    this.applyFilters();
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
    this.loadTimelineOps();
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

  toggleSort(column: string): void {
    if (this.sortBy === column) {
      this.sortDir = this.sortDir === 'ASC' ? 'DESC' : 'ASC';
    } else {
      this.sortBy = column;
      this.sortDir = 'ASC';
    }
    this.page = 1;
    this.loadOperations();
  }

  sortIcon(column: string): string {
    if (this.sortBy !== column) return 'unfold_more';
    return this.sortDir === 'ASC' ? 'arrow_upward' : 'arrow_downward';
  }

  toggleRowMenu(id: number, event: Event): void {
    event.stopPropagation();
    this.openMenuOpId = this.openMenuOpId === id ? null : id;
  }

  closeRowMenu(): void {
    this.openMenuOpId = null;
  }

  // ── Board & Pagination ─────────────────────────────────────────────────────
  operationsByStatus(status: OperationStatus): Operation[] {
    return this.boardByStatus[status] || this.emptyOps;
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.total / this.pageSize));
  }

  changePage(p: number): void {
    if (p < 1 || p > this.totalPages) return;
    this.page = p;
    this.loadOperations();
  }

  onPageSizeChange(): void {
    this.page = 1;
    this.loadOperations();
  }

  // ── Multi-select & Bulk Actions ────────────────────────────────────────────
  get allVisibleSelected(): boolean {
    return this.operations.length > 0 && this.operations.every(o => this.selectedIds.has(o.id));
  }

  toggleSelectAll(checked: boolean): void {
    if (checked) this.operations.forEach(o => this.selectedIds.add(o.id));
    else this.selectedIds.clear();
  }

  toggleSelection(op: Operation, checked: boolean): void {
    if (checked) this.selectedIds.add(op.id);
    else this.selectedIds.delete(op.id);
  }

  clearSelection(): void {
    this.selectedIds.clear();
    this.bulkStatus = '';
    this.bulkPriority = '';
  }

  applyBulkStatus(): void {
    if (!this.selectedIds.size || !this.bulkStatus) return;
    this.runBulk('status', this.bulkStatus, 'Operations status updated.');
  }

  applyBulkPriority(): void {
    if (!this.selectedIds.size || !this.bulkPriority) return;
    this.runBulk('priority', this.bulkPriority, 'Operations priority updated.');
  }

  async applyBulkDelete(): Promise<void> {
    if (!this.selectedIds.size) return;
    const count = this.selectedIds.size;
    const ok = await this.confirm.confirm(
      `Delete ${count} selected operation${count > 1 ? 's' : ''}?`,
      'Bulk Delete Operations',
      true
    );
    if (!ok) return;
    this.runBulk('delete', null, `${count} operation${count > 1 ? 's' : ''} deleted.`);
  }

  private runBulk(action: 'status' | 'priority' | 'delete', value: any, msg: string): void {
    this.bulkBusy = true;
    this.api.patch<any>('/operations/bulk', {
      ids: [...this.selectedIds],
      action,
      value
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.bulkBusy = false;
        this.clearSelection();
        this.toast.success(msg);
        this.onMutated();
      },
      error: (e: any) => {
        this.bulkBusy = false;
        this.toast.error(e?.error?.message || 'Bulk action failed.');
        this.cdr.markForCheck();
      }
    });
  }

  // ── Modal & Mutation Triggers ──────────────────────────────────────────────
  openQuickShiftEntry(preselectedSimId?: number): void {
    const targetId = preselectedSimId ?? (this.simulatorFilter !== '' ? Number(this.simulatorFilter) : undefined);
    const sim = (targetId ? this.simulators.find(s => Number(s.id) === Number(targetId)) : null)
      || this.deckSimulators[0]
      || this.simulators[0]
      || null;
    if (!sim) {
      this.pendingNewAction = true;
      this.pendingNewSimId = preselectedSimId;
      return;
    }
    const kind = sim.station_kind || 'TEST_PLACE';
    this.modals?.openQuickShiftModal({
      simulator: sim,
      dateIso: this.timelineDate,
      availableShifts: this.timelineShiftsByKind[kind] || []
    });
  }

  openModal(op?: Operation, preselectedSimId?: number): void {
    if (!op) {
      this.openQuickShiftEntry(preselectedSimId);
      return;
    }
    this.modals?.openFormModal(op);
  }

  get filteredShiftLogBlocks(): TimelineShiftBlock[] {
    const visibleIds = new Set(this.deckSimulators.map(s => Number(s.id)));
    const q = this.searchQuery.trim().toLowerCase();
    const list = (this.timelineShiftBlocks || []).filter(b => {
      if (!visibleIds.has(Number(b.simulator_id))) return false;
      if (!q) return true;
      const dev = this.blockDevice(b);
      const hay = [
        dev?.bay_code, dev?.code, dev?.name,
        b.shift_name, b.test_program, b.test_leader_name,
        b.mission_name, b.instructor_name, b.notes, b.usage_status
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
    const rank: Record<string, number> = { IN_USE: 0, READY: 1, NA: 2 };
    return [...list].sort((a, b) => {
      const ka = DEVICE_CLASS_ORDER[a.station_kind || 'TEST_PLACE'] ?? 99;
      const kb = DEVICE_CLASS_ORDER[b.station_kind || 'TEST_PLACE'] ?? 99;
      if (ka !== kb) return ka - kb;
      const ra = rank[a.usage_status] ?? 3;
      const rb = rank[b.usage_status] ?? 3;
      if (ra !== rb) return ra - rb;
      if ((a.shift_number || 1) !== (b.shift_number || 1)) {
        return (a.shift_number || 1) - (b.shift_number || 1);
      }
      const devA = this.blockDevice(a);
      const devB = this.blockDevice(b);
      return String(devA?.bay_code || devA?.code || '').localeCompare(
        String(devB?.bay_code || devB?.code || ''),
        undefined,
        { numeric: true, sensitivity: 'base' }
      );
    });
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
  openDetail(op: Operation): void { this.modals?.openDetailModal(op); }
  setStatus(op: Operation, status: OperationStatus): void {
    this.closeRowMenu();
    this.modals?.updateStatus(op, status);
  }
  duplicate(op: Operation): void {
    this.closeRowMenu();
    this.modals?.duplicateOperation(op);
  }
  deleteOp(op: Operation): void {
    this.closeRowMenu();
    this.modals?.deleteOperation(op);
  }

  onMutated(): void {
    this.api.notifyNavBadgesChanged();
    this.api.get<any>('/operations/types').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => { this.opTypes = res?.data || []; this.cdr.markForCheck(); }
    });
    this.loadSummary();
    this.loadOperations();
    this.loadTimelineOps();
    this.loadTimelineShiftBlocks();
    this.loadSimulators();
    this.loadCrewSuggestions();
  }

  // ── UI Customization & Row Formatters ──────────────────────────────────────
  showTableField(fieldKey: string): boolean {
    return this.uiCustomization.isVisible(this.uiPrefs, 'table', fieldKey, true);
  }

  fieldLabel(scope: 'table' | 'form', fieldKey: string, fallback: string): string {
    return this.uiCustomization.getLabel(this.uiPrefs, scope, fieldKey, fallback);
  }

  opSubline(op: Operation): string {
    const parts: string[] = [];
    if (op.mission_name && op.mission_name !== op.title) parts.push(op.mission_name);
    if (op.customer_operator) parts.push(op.customer_operator);
    if (op.scenario_code) parts.push(op.scenario_code);
    if (op.weather_profile) parts.push(op.weather_profile);
    if (this.showTableField('location') && op.location && !op.simulator) parts.push(op.location);
    return parts.join(' · ');
  }

  opCrewLine(op: Operation): string {
    const parts: string[] = [];
    if (op.instructor_name) parts.push(`Instr: ${op.instructor_name}`);
    const pilots = [op.pilot_name, op.copilot_name].filter(Boolean).join(' / ');
    if (pilots) parts.push(`Pilot: ${pilots}`);
    return parts.join(' · ');
  }

  simStatusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  outcomeMeta(outcome?: SortieOutcome | string | null) {
    return getOutcomeMeta(outcome);
  }

  avgDurationText(): string {
    const mins = this.summary?.avg_duration_minutes ?? 0;
    return mins > 0 ? formatDurationMinutes(mins) : '—';
  }

  totalHoursText(): string {
    const act = this.summary?.total_actual_hours ?? 0;
    const sched = this.summary?.total_scheduled_hours ?? 0;
    return `${act > 0 ? act : sched}h`;
  }

  durationText(op: Operation): string {
    return formatDurationRange(op.start_date, op.actual_end_date || op.end_date);
  }

  overdue(op: Operation): boolean { return isOperationOverdue(op); }
  programStyle(program?: string | null) { return getTestProgramStyle(program); }
  label(v?: string | null): string { return formatEnumLabel(v); }
  statusBadge(s: string): string { return getStatusBadgeClass(s); }
  priorityBadge(p: string): string { return getPriorityBadgeClass(p); }
  creatorName(op: Operation): string { return getUserDisplayName(op.creator); }
  creatorInitials(op: Operation): string { return getUserInitials(op.creator); }
}
