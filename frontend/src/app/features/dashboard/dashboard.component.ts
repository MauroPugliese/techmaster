import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnDestroy,
  OnInit
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Subject, interval, of } from 'rxjs';
import { catchError, debounceTime, switchMap, takeUntil, timeout } from 'rxjs/operators';
import {
  ApiService,
  AuthService,
  DateFilterService,
  NavSectionAccess,
  SectionAccessService,
  SocketService,
  UiCustomizationService,
  UiSectionPreferences
} from '../../core/services/services';
import {
  DashboardOverview,
  DashboardShiftItem,
  Simulator,
  SimulatorDashboardSummary,
  SimulatorStatus
} from '../../core/models/interfaces';
import { DeviceClassFilter, SHIFT_USAGE_STATUS_META, SIM_STATUS_META, STATION_KIND_LABELS, sortByDeviceClass } from '../simulators/simulator-helpers';
import { ExportMenuComponent } from '../../shared/components/export-menu/export-menu.component';
import { DashboardChartsComponent } from './charts/dashboard-charts.component';
import { DashboardUrgentCenterComponent } from './urgent-center/dashboard-urgent-center.component';
import { DashboardTodayRadarComponent } from './today-radar/dashboard-today-radar.component';
import { DashboardActivityPanelComponent } from './activity-panel/dashboard-activity-panel.component';
import { currencyChanges$ } from '../../shared/utils/currency.util';
import { retryTransientHttp } from '../../shared/utils/http-retry.util';
import { preferredScrollBehavior } from '../../shared/animations/smart-animations';
import { SlidingTabsDirective } from '../../shared/directives/sliding-tabs.directive';
import { CountUpDirective } from '../../shared/directives/count-up.directive';
import { ScrollRevealDirective } from '../../shared/directives/scroll-reveal.directive';
import { UiRadialGaugeComponent } from '../../shared/ui/ui-radial-gauge.component';
import { HairlineFigureComponent } from '../../shared/components/hairline-figure/hairline-figure.component';
import {
  MotionHoverDirective,
  MotionInViewDirective,
  MotionSpotlightDirective,
  MotionStaggerDirective,
  MotionTiltDirective
} from '../../shared/animations';
import {
  formatCurrency,
  formatEnumLabel,
  formatShortTime,
  getShiftStatusBadge
} from './dashboard-helpers';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    DatePipe,
    RouterLink,
    ExportMenuComponent,
    DashboardChartsComponent,
    DashboardUrgentCenterComponent,
    DashboardTodayRadarComponent,
    DashboardActivityPanelComponent,
    SlidingTabsDirective,
    CountUpDirective,
    ScrollRevealDirective,
    UiRadialGaugeComponent,
    HairlineFigureComponent,
    MotionStaggerDirective,
    MotionSpotlightDirective,
    MotionTiltDirective,
    MotionInViewDirective,
    MotionHoverDirective
  ],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  private loadTrigger$ = new Subject<{ silent: boolean }>();
  Math = Math;

  overview: DashboardOverview | null = null;
  loading = true;
  loadError = false;
  refreshing = false;
  autoRefreshEnabled = true;
  trendDays: 7 | 30 | 90 = 30;
  lastRefreshed = new Date();
  today = new Date();
  dateFilterLabel = 'All time';
  uiPrefs: UiSectionPreferences | null = null;
  readonly emptyArr: any[] = [];
  wallSimulators: Simulator[] = [];
  deviceKindFilter: DeviceClassFilter = 'ALL';
  exportMenuParams: Record<string, string | number | boolean | null | undefined> = {};
  private navSections: NavSectionAccess[] = [];
  simKindCounts: Record<'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE', number> = {
    TEST_PLACE: 0,
    IOS_CONSOLE: 0,
    PROC_DEVICE: 0
  };

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private dateFilter: DateFilterService,
    private sectionAccess: SectionAccessService,
    private socketService: SocketService,
    private uiCustomization: UiCustomizationService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.sectionAccess.sections$.pipe(takeUntil(this.destroy$)).subscribe(sections => {
      this.navSections = sections || [];
      this.cdr.markForCheck();
    });

    this.uiCustomization.load('dashboard').pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.uiPrefs = p;
      this.cdr.markForCheck();
    });

    currencyChanges$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.cdr.markForCheck();
    });

    this.loadTrigger$
      .pipe(
        switchMap(({ silent }) => {
          this.dateFilterLabel = this.dateFilter.getLabel();
          if (!silent && !this.overview) {
            this.loading = true;
          } else {
            this.refreshing = true;
          }
          this.cdr.markForCheck();

          const queryParams: Record<string, string | number> = { days: this.trendDays };
          if (this.deviceKindFilter !== 'ALL') {
            queryParams['station_kind'] = this.deviceKindFilter;
          }
          return this.api
            .get<any>('/dashboard/overview', queryParams, this.dateFilter.currentRange)
            .pipe(
              timeout(25000),
              retryTransientHttp(2, 600),
              catchError(() => of(null))
            );
        }),
        takeUntil(this.destroy$)
      )
      .subscribe(res => {
        if (res?.data) {
          this.overview = res.data;
          this.loadError = false;
          this.lastRefreshed = new Date();
          this.today = new Date();
          this.recomputeSimWall();
        } else {
          this.loadError = true;
        }
        this.loading = false;
        this.refreshing = false;
        this.cdr.markForCheck();
      });

    // BehaviorSubject emits initial range immediately -> triggers single clean initial fetch
    this.dateFilter.range$
      .pipe(debounceTime(120), takeUntil(this.destroy$))
      .subscribe(() => this.triggerLoad(false));

    // Real-time Socket.IO live refresh on operational mutations
    this.socketService.domainUpdates$
      .pipe(debounceTime(450), takeUntil(this.destroy$))
      .subscribe(() => {
        if (this.autoRefreshEnabled && typeof document !== 'undefined' && !document.hidden && !(this.loading && !this.overview)) {
          this.triggerLoad(true);
        }
      });

    // Silent background live refresh every 30s while tab is visible
    interval(30000)
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        if (this.autoRefreshEnabled && typeof document !== 'undefined' && !document.hidden && !(this.loading && !this.overview)) {
          this.triggerLoad(true);
        }
      });
  }

  canShowSection(sectionKey: string): boolean {
    if (!this.navSections.length) return true;
    const match = this.navSections.find(s => s.section_key === sectionKey);
    return match ? this.sectionAccess.isVisible(match) : false;
  }

  get hasAnyQuickCreate(): boolean {
    return (
      this.canShowSection('operations') ||
      this.canShowSection('maintenance') ||
      this.canShowSection('tasks') ||
      this.canShowSection('warehouse') ||
      (this.auth.canManage && this.canShowSection('shifts')) ||
      this.canShowSection('wiki')
    );
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  triggerLoad(silent: boolean): void {
    this.loadTrigger$.next({ silent });
  }

  onTrendDaysChange(days: 7 | 30 | 90): void {
    if (this.trendDays === days) return;
    this.trendDays = days;
    this.triggerLoad(true);
  }

  toggleAutoRefresh(): void {
    this.autoRefreshEnabled = !this.autoRefreshEnabled;
    this.cdr.markForCheck();
  }

  scrollToUrgent(): void {
    this.mobileBand2Tab = 'urgent';
    this.cdr.detectChanges();
    if (typeof document === 'undefined') return;
    requestAnimationFrame(() => {
      document.getElementById('urgent-center')?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
    });
  }

  get kpis() {
    return this.overview?.kpis;
  }

  get fleet() {
    return this.overview?.fleet;
  }

  get warehouse() {
    return this.overview?.warehouse;
  }

  get simulators(): Simulator[] {
    return this.overview?.simulators || this.emptyArr;
  }

  wallKindFilter: 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE' = 'TEST_PLACE';
  activeInsightsTab: 'trends' | 'assets' | 'roster' | 'activity' = 'trends';
  mobileBand2Tab: 'urgent' | 'radar' = 'urgent';

  setMobileBand2Tab(tab: 'urgent' | 'radar'): void {
    if (this.mobileBand2Tab === tab) return;
    this.mobileBand2Tab = tab;
    this.cdr.markForCheck();
  }

  setInsightsTab(tab: 'trends' | 'assets' | 'roster' | 'activity'): void {
    if (this.activeInsightsTab === tab) return;
    this.activeInsightsTab = tab;
    this.cdr.markForCheck();
  }

  setDeviceKindFilter(kind: DeviceClassFilter): void {
    if (this.deviceKindFilter === kind) return;
    this.deviceKindFilter = kind;
    if (kind !== 'ALL') {
      this.wallKindFilter = kind;
    }
    this.exportMenuParams = this.deviceKindFilter !== 'ALL' ? { station_kind: this.deviceKindFilter } : {};
    this.triggerLoad(false);
    this.cdr.markForCheck();
  }

  get allDeviceClassCount(): number {
    return (this.simKindCounts.TEST_PLACE || 0) + (this.simKindCounts.IOS_CONSOLE || 0) + (this.simKindCounts.PROC_DEVICE || 0);
  }

  setWallKindFilter(kind: 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE'): void {
    if (this.wallKindFilter === kind) return;
    this.wallKindFilter = kind;
    this.recomputeSimWall();
    this.cdr.markForCheck();
  }

  private recomputeSimWall(): void {
    const sims = sortByDeviceClass(this.simulators.filter(s => (s.station_kind || 'TEST_PLACE') !== 'FFS_BAY'));
    const serverCounts = (this.overview as any)?.simKindCounts;
    if (serverCounts) {
      this.simKindCounts = {
        TEST_PLACE: Number(serverCounts.TEST_PLACE) || 0,
        IOS_CONSOLE: Number(serverCounts.IOS_CONSOLE) || 0,
        PROC_DEVICE: Number(serverCounts.PROC_DEVICE) || 0
      };
    } else {
      let tp = 0;
      let ios = 0;
      let pd = 0;
      for (const s of sims) {
        const k = s.station_kind || 'TEST_PLACE';
        if (k === 'IOS_CONSOLE') ios += 1;
        else if (k === 'PROC_DEVICE') pd += 1;
        else tp += 1;
      }
      this.simKindCounts = { TEST_PLACE: tp, IOS_CONSOLE: ios, PROC_DEVICE: pd };
    }

    if (this.deviceKindFilter !== 'ALL') {
      this.wallKindFilter = this.deviceKindFilter;
    } else {
      const localHasCurrent = sims.some(s => (s.station_kind || 'TEST_PLACE') === this.wallKindFilter);
      if (!localHasCurrent && sims.length > 0) {
        const firstKind = (sims[0].station_kind || 'TEST_PLACE') as 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE';
        this.wallKindFilter = firstKind;
      }
    }
    this.wallSimulators = sims.filter(s => (s.station_kind || 'TEST_PLACE') === this.wallKindFilter);
  }

  countSimKind(kind: 'TEST_PLACE' | 'IOS_CONSOLE' | 'PROC_DEVICE'): number {
    return this.simKindCounts[kind] || 0;
  }

  trackById(_: number, item: { id?: number | string }): number | string {
    return item?.id ?? _;
  }

  get simSummary(): SimulatorDashboardSummary | undefined {
    return this.overview?.simulatorSummary;
  }

  simStatusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  deviceLiveBadge(sim: Simulator): { label: string; bg: string; color: string } {
    const shiftSt = sim.telemetry?.todayShiftStatus;
    if (shiftSt && SHIFT_USAGE_STATUS_META[shiftSt]) {
      const m = SHIFT_USAGE_STATUS_META[shiftSt];
      return { label: m.label, bg: m.bg, color: m.color };
    }
    return this.simStatusMeta(sim.status);
  }

  deviceKindLabel(sim: Simulator): string {
    return STATION_KIND_LABELS[sim.station_kind || 'TEST_PLACE'] || 'Test Place';
  }

  devicePowerLabel(sim: Simulator): string {
    if (sim.hours_summary?.power_schedule_label) return sim.hours_summary.power_schedule_label;
    const ps = sim.schedule_config?.power_schedule;
    if (ps === '24x7') return '24/7';
    if (ps === 'custom') return sim.schedule_config?.custom_power_label || 'Custom Power';
    return '24/5';
  }

  get fleetReadinessPct(): number {
    return this.fleet?.readinessPct ?? 100;
  }

  get fleetStatus(): 'OPTIMAL' | 'ATTENTION' | 'CRITICAL' {
    return this.fleet?.status ?? 'OPTIMAL';
  }

  get totalTestDevices(): number {
    return this.simSummary?.totalTestDevices
      ?? this.kpis?.totalTestDevices
      ?? (this.simKindCounts.TEST_PLACE + this.simKindCounts.IOS_CONSOLE + this.simKindCounts.PROC_DEVICE);
  }

  get operationalTestDevices(): number {
    return this.simSummary?.operationalTestDevices
      ?? this.kpis?.operationalTestDevices
      ?? this.simulators.filter(s => s.status !== 'AOG' && s.telemetry?.todayShiftStatus !== 'NA').length;
  }

  get simulatorReadinessPct(): number {
    const total = this.totalTestDevices;
    if (total > 0) {
      return Math.round((this.operationalTestDevices / total) * 100);
    }
    return this.fleetReadinessPct;
  }

  get simulatorReadinessStatus(): 'OPTIMAL' | 'ATTENTION' | 'CRITICAL' {
    const pct = this.simulatorReadinessPct;
    if (pct >= 85) return 'OPTIMAL';
    if (pct >= 65) return 'ATTENTION';
    return 'CRITICAL';
  }

  get todayActualTestingHours(): number {
    return this.kpis?.todayActualTestingHours ?? this.simSummary?.todayActualTestingHours ?? 0;
  }

  get todayScheduledTestingHours(): number {
    return this.kpis?.todayScheduledTestingHours ?? this.simSummary?.todayScheduledTestingHours ?? 0;
  }

  get todayTestingUtilPct(): number {
    return this.kpis?.todayTestingUtilizationPct ?? this.simSummary?.todayTestingUtilizationPct ?? 0;
  }

  get urgentTotal(): number {
    return this.overview?.alertCounts?.total ?? 0;
  }

  get radarTotal(): number {
    const ts = this.overview?.todaySchedule;
    if (!ts) return 0;
    return (ts.testShifts?.length || 0)
      + (ts.plannedDue?.pendingNext7d ?? ts.plannedDue?.items?.length ?? 0)
      + (ts.upcomingWorkOrders?.length || 0);
  }

  get hasUrgentAlerts(): boolean {
    return this.urgentTotal > 0;
  }

  get fleetActiveWidth(): number {
    const total = this.fleet?.totalAssets ?? 0;
    if (!total) return 100;
    return Math.min(100, ((this.fleet?.activeAssets ?? 0) / total) * 100);
  }

  get fleetMaintWidth(): number {
    const total = this.fleet?.totalAssets ?? 0;
    if (!total) return 0;
    return Math.min(100, ((this.fleet?.maintenanceAssets ?? 0) / total) * 100);
  }

  get fleetInactiveWidth(): number {
    const total = this.fleet?.totalAssets ?? 0;
    if (!total) return 0;
    return Math.max(0, 100 - this.fleetActiveWidth - this.fleetMaintWidth);
  }

  money(val?: number | null): string {
    return formatCurrency(val);
  }

  shiftBadge(status?: string | null): string {
    return getShiftStatusBadge(status);
  }

  enumLabel(val?: string | null): string {
    return formatEnumLabel(val);
  }

  shiftTimeWindow(shift: DashboardShiftItem): string {
    if (shift.entry_kind === 'LEAVE' || shift.shiftType?.category === 'LEAVE') {
      return shift.leave_type ? formatEnumLabel(shift.leave_type) : 'Leave';
    }
    const start = formatShortTime(shift.custom_start_time || shift.shiftType?.start_time);
    const end = formatShortTime(shift.custom_end_time || shift.shiftType?.end_time);
    return `${start} – ${end}`;
  }

  shiftInitials(shift: DashboardShiftItem): string {
    const first = shift.employee?.first_name?.trim()?.charAt(0) || '';
    const last = shift.employee?.last_name?.trim()?.charAt(0) || '';
    return (first + last).toUpperCase() || 'U';
  }

  showTableField(fieldKey: string): boolean {
    return this.uiCustomization.isVisible(this.uiPrefs, 'table', fieldKey, true);
  }

  fieldLabel(scope: 'table' | 'form', fieldKey: string, fallback: string): string {
    return this.uiCustomization.getLabel(this.uiPrefs, scope, fieldKey, fallback);
  }
}
