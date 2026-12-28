import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnDestroy,
  OnInit,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Subject, forkJoin, of } from 'rxjs';
import { catchError, debounceTime, filter, takeUntil } from 'rxjs/operators';
import { ApiService, AuthService, ConfirmService, SocketService, ToastService } from '../../core/services/services';
import {
  FleetReplacedComponentsResponse,
  Simulator,
  SimulatorStationKind,
  SimulatorStatus
} from '../../core/models/interfaces';
import { DropdownComponent, DropdownOptionComponent } from '../../shared/components/dropdown/dropdown.component';
import { ReportButtonComponent } from '../../shared/components/report-button/report-button.component';
import { SlidingTabsDirective } from '../../shared/directives/sliding-tabs.directive';
import { CountUpDirective } from '../../shared/directives/count-up.directive';
import { UiRadialGaugeComponent } from '../../shared/ui/ui-radial-gauge.component';
import {
  MotionMagneticDirective,
  MotionSpotlightDirective,
  MotionStaggerDirective,
  MotionTiltDirective,
  expandCollapse
} from '../../shared/animations';
import { SimulatorFormModalComponent } from './modals/simulator-form-modal.component';
import { StationMntRecordsModalComponent } from './modals/station-mnt-records-modal.component';
import { StationDailyOpsComponent } from './daily-ops/station-daily-ops.component';
import { SimulatorWorkspaceComponent, SimulatorWorkspaceTab } from './workspace/simulator-workspace.component';
import {
  DeviceClassFilter,
  SIM_STATUS_META,
  STATION_KIND_LABELS,
  TEST_DEVICE_STATUS_OPTIONS,
  sortByDeviceClass
} from './simulator-helpers';

export interface FleetApiSummary {
  total_simulators: number;
  ready_count: number;
  in_sortie_count: number;
  degraded_count: number;
  aog_or_maint_count: number;
  today_flight_hours: number;
  avg_dispatch_reliability_pct: number;
  qtg_compliance_pct: number;
  cert_expiring_count: number;
  open_snags_count: number;
}

export type SimulatorTopView = 'test-places' | 'ios-consoles' | 'proc-devices' | 'fleet';

const VALID_TABS: SimulatorWorkspaceTab[] = ['overview', 'subsystems'];
const VALID_TOP_VIEWS: SimulatorTopView[] = ['test-places', 'ios-consoles', 'proc-devices', 'fleet'];

@Component({
    selector: 'app-simulators',
    imports: [
        CommonModule,
        FormsModule,
        RouterModule,
        DropdownComponent,
        DropdownOptionComponent,
        ReportButtonComponent,
        SimulatorFormModalComponent,
        StationMntRecordsModalComponent,
        StationDailyOpsComponent,
        SimulatorWorkspaceComponent,
        SlidingTabsDirective,
        CountUpDirective,
        UiRadialGaugeComponent,
        MotionStaggerDirective,
        MotionSpotlightDirective,
        MotionTiltDirective,
        MotionMagneticDirective
    ],
    templateUrl: './simulators.component.html',
    styleUrls: ['./simulators.component.scss'],
    animations: [expandCollapse],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class SimulatorsComponent implements OnInit, OnDestroy {
  @ViewChild('formModal') formModal?: SimulatorFormModalComponent;
  @ViewChild('mntRecordsModal') mntRecordsModal?: StationMntRecordsModalComponent;
  @ViewChild(SimulatorWorkspaceComponent) workspaceComp?: SimulatorWorkspaceComponent;

  private destroy$ = new Subject<void>();
  private loadSeq = 0;

  pageMode: 'environment' | 'devices' = 'environment';
  activeView: SimulatorTopView = 'test-places';
  dailyRefreshTick = 0;
  dailyInitialDate: string | null = null;

  simulators: Simulator[] = [];
  filtered: Simulator[] = [];
  fleetReplacements: FleetReplacedComponentsResponse | null = null;
  showReplacementTracker = false;
  expandedComponentName: string | null = null;
  replacementSearchQuery = '';
  testPlaceCount = 0;
  iosConsoleCount = 0;
  procDeviceCount = 0;
  fleetExportParams: Record<string, string> = {};
  loadError = false;
  summary: FleetApiSummary = {
    total_simulators: 0,
    ready_count: 0,
    in_sortie_count: 0,
    degraded_count: 0,
    aog_or_maint_count: 0,
    today_flight_hours: 0,
    avg_dispatch_reliability_pct: 100,
    qtg_compliance_pct: 100,
    cert_expiring_count: 0,
    open_snags_count: 0
  };

  loading = true;
  viewMode: 'cards' | 'table' = 'cards';
  searchQuery = '';
  stationKindFilter: 'ALL' | SimulatorStationKind = 'ALL';
  statusFilter: 'ALL' | 'READY_GROUP' | 'ATTENTION_GROUP' | SimulatorStatus = 'ALL';

  selectedSimId: number | null = null;
  workspaceTab: SimulatorWorkspaceTab = 'overview';
  private pendingCreateAction = false;

  readonly stationKindOptions: Array<{ value: SimulatorStationKind; label: string }> = [
    { value: 'TEST_PLACE', label: STATION_KIND_LABELS.TEST_PLACE },
    { value: 'IOS_CONSOLE', label: STATION_KIND_LABELS.IOS_CONSOLE },
    { value: 'PROC_DEVICE', label: STATION_KIND_LABELS.PROC_DEVICE }
  ];

  readonly statusOptions = TEST_DEVICE_STATUS_OPTIONS;

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private socketService: SocketService,
    private toast: ToastService,
    private confirm: ConfirmService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    const modeData = this.route.snapshot.data?.['pageMode'];
    this.pageMode = modeData === 'devices' ? 'devices' : 'environment';
    if (this.pageMode === 'devices') {
      this.activeView = 'fleet';
    }

    this.route.queryParams.pipe(takeUntil(this.destroy$)).subscribe((params) => {
      const rawId = params['id'] ?? params['simulatorId'];
      const idParam = rawId ? Number(rawId) : null;
      const tabParam = params['tab'] as SimulatorWorkspaceTab | undefined;
      const viewParam = params['view'] as SimulatorTopView | undefined;
      const dateParam = typeof params['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params['date'])
        ? params['date']
        : null;

      if (this.pageMode === 'environment' && (viewParam === 'fleet' || idParam)) {
        const forwardParams: Record<string, any> = {};
        if (idParam && Number.isFinite(idParam)) forwardParams['id'] = idParam;
        if (tabParam && VALID_TABS.includes(tabParam)) forwardParams['tab'] = tabParam;
        if (params['action'] === 'new') forwardParams['action'] = 'new';
        this.router.navigate(['/test-devices'], { queryParams: forwardParams, replaceUrl: true });
        return;
      }

      if (tabParam && VALID_TABS.includes(tabParam)) {
        this.workspaceTab = tabParam;
      } else if (!idParam) {
        this.workspaceTab = 'overview';
      }
      this.selectedSimId = this.pageMode === 'devices' && idParam && Number.isFinite(idParam) ? idParam : null;
      if (this.pageMode === 'devices') {
        this.activeView = 'fleet';
      } else if (viewParam && VALID_TOP_VIEWS.includes(viewParam) && viewParam !== 'fleet') {
        this.activeView = viewParam;
      } else if (!VALID_TOP_VIEWS.includes(this.activeView) || this.activeView === 'fleet') {
        this.activeView = 'test-places';
      }
      if (dateParam) {
        this.dailyInitialDate = dateParam;
      }

      if (params['action'] === 'new') {
        this.pendingCreateAction = true;
        this.router.navigate([], {
          queryParams: { action: null },
          queryParamsHandling: 'merge',
          replaceUrl: true
        });
        setTimeout(() => this.consumePendingCreate(), 0);
      }

      this.cdr.markForCheck();
    });

    this.socketService.domainUpdates$
      .pipe(
        filter(evt => (evt?.domain === 'simulators' || evt?.domain === 'daily-ops') && evt?.actorId !== this.auth.currentUser?.id),
        debounceTime(400),
        takeUntil(this.destroy$)
      )
      .subscribe(() => {
        this.loadData(true);
      });

    this.loadData();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  get activeViewDescription(): string {
    if (this.pageMode === 'devices') {
      return 'Manage Test Places, IOS Consoles & Proc. Devices, 24h power hours, actual testing hours and replaced components.';
    }
    if (this.activeView === 'test-places') {
      return 'Monitor daily shift status across Test Places in Shifts mode, set session hours, Test Programs and MNT history.';
    }
    if (this.activeView === 'ios-consoles') {
      return 'Monitor daily shift status across IOS Consoles in Shifts mode, set session hours, Test Leaders and MNT history.';
    }
    if (this.activeView === 'proc-devices') {
      return 'Monitor daily shift status across Proc. Devices in Shifts mode, set session hours, Test Programs and MNT history.';
    }
    return 'Manage Test Environment daily operations across Test Places, IOS Consoles and Proc. Devices.';
  }

  get hasActiveFleetFilters(): boolean {
    return (
      this.searchQuery.trim() !== '' ||
      this.stationKindFilter !== 'ALL' ||
      this.statusFilter !== 'ALL'
    );
  }

  get deviceStats(): {
    total: number;
    ready: number;
    attention: number;
    powerOnHours: number;
    testingHours: number;
    offlineHours: number;
    replacedParts: number;
  } {
    const scoped = this.stationKindFilter === 'ALL'
      ? this.simulators
      : this.simulators.filter(s => (s.station_kind || 'TEST_PLACE') === this.stationKindFilter);
    let ready = 0;
    let attention = 0;
    let powerOnHours = 0;
    let testingHours = 0;
    let offlineHours = 0;
    let replacedParts = 0;
    for (const s of scoped) {
      if (['READY', 'IN_SORTIE', 'PRE_FLIGHT'].includes(s.status)) ready += 1;
      else attention += 1;
      powerOnHours += Number(s.hours_summary?.effective_power_on_hours) || 0;
      testingHours += Number(s.hours_summary?.testing_hours) || 0;
      offlineHours += Number(s.hours_summary?.offline_hours) || 0;
      replacedParts += Number(s.replaced_components_count) || 0;
    }
    return {
      total: scoped.length,
      ready,
      attention,
      powerOnHours: Math.round(powerOnHours * 10) / 10,
      testingHours: Math.round(testingHours * 10) / 10,
      offlineHours: Math.round(offlineHours * 10) / 10,
      replacedParts
    };
  }

  private recomputeStationCounts(): void {
    let tp = 0;
    let ios = 0;
    let pd = 0;
    for (const s of this.simulators) {
      const k = s.station_kind || 'TEST_PLACE';
      if (k === 'TEST_PLACE') tp += 1;
      else if (k === 'IOS_CONSOLE') ios += 1;
      else if (k === 'PROC_DEVICE') pd += 1;
    }
    this.testPlaceCount = tp;
    this.iosConsoleCount = ios;
    this.procDeviceCount = pd;
  }

  private syncFleetExportParams(): void {
    const p: Record<string, string> = {};
    if (this.stationKindFilter !== 'ALL') p['station_kind'] = this.stationKindFilter;
    if (this.statusFilter !== 'ALL') p['status'] = this.statusFilter;
    if (this.searchQuery.trim()) p['search'] = this.searchQuery.trim();
    this.fleetExportParams = p;
  }

  loadData(silent = false): void {
    const seq = ++this.loadSeq;
    if (!silent) {
      this.loading = true;
      this.cdr.markForCheck();
    }

    const repParams = this.stationKindFilter !== 'ALL' ? { station_kind: this.stationKindFilter } : {};
    forkJoin({
      list: this.api.get<any>('/simulators').pipe(catchError(() => of({ __error: true, data: [] }))),
      sum: this.api.get<any>('/simulators/summary').pipe(catchError(() => of({ __error: true, data: null }))),
      reps: this.api.get<any>('/simulators/replaced-components/summary', repParams).pipe(catchError(() => of({ data: null })))
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: ({ list, sum, reps }) => {
        if (seq !== this.loadSeq) return;
        if (list?.__error) {
          this.loadError = true;
          this.toast.error('Failed to load Test Devices.');
        } else {
          this.loadError = false;
          const nonFfs = (list?.data || []).filter((s: Simulator) => (s.station_kind || 'FFS_BAY') !== 'FFS_BAY');
          this.simulators = sortByDeviceClass(nonFfs);
        }
        if (sum?.data) {
          this.summary = sum.data;
        }
        if (reps?.data) {
          this.fleetReplacements = reps.data;
          if (!this.expandedComponentName && reps.data.items?.length > 0) {
            this.expandedComponentName = reps.data.items[0].component_name;
          }
        }
        this.recomputeStationCounts();
        this.applyFilters();
        this.loading = false;
        this.consumePendingCreate();
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.loadSeq) return;
        this.loading = false;
        this.loadError = true;
        this.toast.error('Failed to load Test Devices.');
        this.cdr.markForCheck();
      }
    });
  }

  toggleExpandedComponent(name: string): void {
    this.expandedComponentName = this.expandedComponentName === name ? null : name;
  }

  get filteredFleetReplacements() {
    const items = this.fleetReplacements?.items || [];
    const q = this.replacementSearchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(it =>
      String(it.component_name || '').toLowerCase().includes(q) ||
      String(it.subsystem_code || '').toLowerCase().includes(q)
    );
  }

  fleetRolloutPct(replaced: number, total: number): number {
    const denom = Math.max(1, Number(total) || 1);
    return Math.min(100, Math.round(((Number(replaced) || 0) / denom) * 100));
  }

  powerScheduleLabel(sim: Simulator): string {
    const cfg = sim?.schedule_config;
    if (cfg?.power_schedule === 'custom') {
      if (cfg.custom_power_label && cfg.custom_power_label.trim()) {
        return cfg.custom_power_label.trim();
      }
      const hrs = Number(cfg.custom_power_hours_per_day) || 24;
      const days = Array.isArray(cfg.custom_power_days) && cfg.custom_power_days.length > 0
        ? cfg.custom_power_days.length
        : 5;
      return `${hrs}h · ${days}/7`;
    }
    return cfg?.power_schedule === '24x7' ? '24h · 7/7' : '24h · 5/7';
  }

  get fleetReadinessPct(): number {
    return this.deviceStats.total > 0
      ? Math.round((this.deviceStats.ready / this.deviceStats.total) * 100)
      : 0;
  }

  get fleetTestingPct(): number {
    return this.deviceStats.powerOnHours > 0
      ? Math.min(100, Math.round((this.deviceStats.testingHours / this.deviceStats.powerOnHours) * 100))
      : 0;
  }

  deviceKindClass(kind?: SimulatorStationKind): string {
    if (kind === 'IOS_CONSOLE') return 'kind-ios';
    if (kind === 'PROC_DEVICE') return 'kind-pd';
    return 'kind-tp';
  }

  deviceHoursBars(sim: Simulator): { testingPct: number; standbyPct: number; offlinePct: number; utilPct: number } {
    const hs = sim?.hours_summary;
    const testing = Math.max(0, Number(hs?.testing_hours) || 0);
    const powerOn = Math.max(0, Number(hs?.effective_power_on_hours) || 0);
    const offline = Math.max(0, Number(hs?.offline_hours) || 0);
    const standby = Math.max(0, powerOn - testing);
    const total = testing + standby + offline;
    if (total <= 0) {
      return { testingPct: 0, standbyPct: 0, offlinePct: 0, utilPct: 0 };
    }
    return {
      testingPct: Math.round((testing / total) * 100),
      standbyPct: Math.round((standby / total) * 100),
      offlinePct: Math.round((offline / total) * 100),
      utilPct: powerOn > 0 ? Math.min(100, Math.round((testing / powerOn) * 100)) : 0
    };
  }

  setTopView(view: SimulatorTopView): void {
    this.activeView = view;
    this.router.navigate([], {
      queryParams: { view },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
    this.cdr.markForCheck();
  }

  private consumePendingCreate(): void {
    if (this.pendingCreateAction && this.formModal) {
      this.pendingCreateAction = false;
      this.selectedSimId = null;
      const defaultKind: SimulatorStationKind =
        this.activeView === 'ios-consoles'
          ? 'IOS_CONSOLE'
          : this.activeView === 'proc-devices'
            ? 'PROC_DEVICE'
            : 'TEST_PLACE';
      this.formModal.open(null, defaultKind, this.simulators);
      this.cdr.markForCheck();
    }
  }

  loadFleetReplacements(): void {
    const repParams = this.stationKindFilter !== 'ALL' ? { station_kind: this.stationKindFilter } : {};
    this.api.get<any>('/simulators/replaced-components/summary', repParams)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (res?.data) {
            this.fleetReplacements = res.data;
            if (!res.data.items?.some((it: any) => it.component_name === this.expandedComponentName)) {
              this.expandedComponentName = res.data.items?.[0]?.component_name || null;
            }
            this.cdr.markForCheck();
          }
        }
      });
  }

  setStationKindFilter(kind: DeviceClassFilter): void {
    if (this.stationKindFilter === kind) return;
    this.stationKindFilter = kind;
    this.applyFilters();
    this.loadFleetReplacements();
  }

  applyFilters(): void {
    const q = this.searchQuery.trim().toLowerCase();
    const list = this.simulators.filter((sim) => {
      const kind = sim.station_kind || 'TEST_PLACE';
      if (kind === 'FFS_BAY') return false;
      if (this.stationKindFilter !== 'ALL' && kind !== this.stationKindFilter) {
        return false;
      }

      if (this.statusFilter === 'READY_GROUP') {
        if (!['READY', 'IN_SORTIE', 'PRE_FLIGHT'].includes(sim.status)) return false;
      } else if (this.statusFilter === 'ATTENTION_GROUP') {
        if (!['DEGRADED', 'MAINTENANCE', 'AOG'].includes(sim.status)) return false;
      } else if (this.statusFilter !== 'ALL' && sim.status !== this.statusFilter) {
        return false;
      }

      if (q) {
        const hay = [
          sim.code,
          sim.name,
          sim.bay_code,
          sim.aircraft_type
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
    this.filtered = sortByDeviceClass(list);
    this.syncFleetExportParams();
    this.cdr.markForCheck();
  }

  applyKpiFilter(target: 'ALL' | 'READY_GROUP' | 'ATTENTION_GROUP'): void {
    this.statusFilter = this.statusFilter === target ? 'ALL' : target;
    this.applyFilters();
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.stationKindFilter = 'ALL';
    this.statusFilter = 'ALL';
    this.applyFilters();
    this.loadFleetReplacements();
  }

  openCreateModal(kind?: SimulatorStationKind): void {
    if (!this.auth.canManage) return;
    const resolved: SimulatorStationKind =
      kind ||
      (this.pageMode === 'devices'
        ? 'TEST_PLACE'
        : this.activeView === 'ios-consoles'
          ? 'IOS_CONSOLE'
          : this.activeView === 'proc-devices'
            ? 'PROC_DEVICE'
            : 'TEST_PLACE');
    this.formModal?.open(null, resolved, this.simulators);
  }

  openEditModal(sim: Simulator, event?: Event): void {
    event?.stopPropagation();
    if (!this.auth.canManage) return;
    this.formModal?.open(sim, sim.station_kind || 'TEST_PLACE', this.simulators);
  }

  onSimulatorSaved(saved: Simulator): void {
    this.api.notifyNavBadgesChanged();
    this.loadData();
    this.dailyRefreshTick += 1;
    if (this.selectedSimId && saved?.id === this.selectedSimId) {
      this.workspaceComp?.loadDossier(saved.id, true);
    }
  }

  onOpenMntRecords(ev: { simulatorId: number; stationName: string }, domEvent?: Event): void {
    domEvent?.stopPropagation();
    this.mntRecordsModal?.open(ev.simulatorId, ev.stationName);
  }

  onDailySheetUpdated(): void {
    this.api.notifyNavBadgesChanged();
    this.api.get<any>('/simulators/summary').pipe(catchError(() => of({ data: null })), takeUntil(this.destroy$)).subscribe((sum) => {
      if (sum?.data) {
        this.summary = sum.data;
        this.cdr.markForCheck();
      }
    });
  }

  onMntMutated(): void {
    this.api.notifyNavBadgesChanged();
    this.loadData();
    this.dailyRefreshTick += 1;
  }

  openWorkspace(simId: number, tab: SimulatorWorkspaceTab = 'overview', event?: Event): void {
    event?.stopPropagation();
    this.workspaceTab = tab;
    this.selectedSimId = simId;
    this.router.navigate([], {
      queryParams: { id: simId, tab },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
    this.cdr.markForCheck();
  }

  onWorkspaceTabChanged(tab: SimulatorWorkspaceTab): void {
    this.workspaceTab = tab;
    if (this.selectedSimId !== null) {
      this.router.navigate([], {
        queryParams: { tab },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    }
  }

  closeWorkspace(): void {
    this.selectedSimId = null;
    this.router.navigate([], {
      queryParams: { id: null, tab: null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
    this.loadData();
  }

  scheduleSortie(sim: Simulator, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(['/operations'], {
      queryParams: { simulatorId: sim.id, action: 'new' }
    });
  }

  quickChangeStatus(sim: Simulator, status: SimulatorStatus): void {
    if (!sim || sim.status === status) return;
    this.api.patch<any>(`/simulators/${sim.id}/status`, { status }).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.api.notifyNavBadgesChanged();
        this.toast.success(`${sim.code} status updated to ${status}.`);
        this.loadData();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to update simulator status.')
    });
  }

  async deleteSimulator(sim: Simulator, event?: Event): Promise<void> {
    event?.stopPropagation();
    const ok = await this.confirm.confirm(
      `Remove "${sim.code} (${sim.name})" from the Test Devices registry? Historical shift and maintenance records will be preserved.`,
      'Delete Test Device',
      true
    );
    if (!ok) return;

    this.api.delete(`/simulators/${sim.id}`).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.api.notifyNavBadgesChanged();
        this.toast.success(`Station ${sim.code} removed.`);
        this.dailyRefreshTick += 1;
        if (this.selectedSimId === sim.id) {
          this.closeWorkspace();
        } else {
          this.loadData();
        }
      },
      error: (err) => this.toast.error(err?.error?.message || 'Unable to delete simulator.')
    });
  }

  statusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  stationKindLabel(kind?: SimulatorStationKind): string {
    return STATION_KIND_LABELS[kind || 'TEST_PLACE'] || 'Test Place';
  }

  trackBySimId(_: number, s: Simulator): number {
    return s.id;
  }
}
