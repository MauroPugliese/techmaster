import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnDestroy,
  OnInit
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap, takeUntil, timeout } from 'rxjs/operators';
import { ApiService } from '../../core/services/api.service';
import { DateFilterService } from '../../core/services/date-filter.service';
import { ToastService } from '../../core/services/toast.service';
import { UiCustomizationService, UiSectionPreferences } from '../../core/services/ui-customization.service';
import { ExportMenuComponent } from '../../shared/components/export-menu/export-menu.component';
import { CountUpDirective } from '../../shared/directives/count-up.directive';
import { SlidingTabsDirective } from '../../shared/directives/sliding-tabs.directive';
import { MotionCountUpDirective, MotionSpotlightDirective, MotionStaggerDirective } from '../../shared/animations';
import { formatLocalYmd } from '../../shared/components/datetime-picker/datetime-picker.utils';
import { currencyChanges$ } from '../../shared/utils/currency.util';
import { retryTransientHttp } from '../../shared/utils/http-retry.util';
import { ExecutiveOverviewChartsComponent } from './components/executive-overview/executive-overview-charts.component';
import { OperationsDeepDiveComponent } from './components/operations-deep-dive/operations-deep-dive.component';
import { MaintenanceAnalyticsComponent } from './components/maintenance-analytics/maintenance-analytics.component';
import { WorkforceWarehouseAnalyticsComponent } from './components/workforce-warehouse-analytics/workforce-warehouse-analytics.component';
import { ReportsCenterComponent } from './components/reports-center/reports-center.component';
import {
  AnalyticsGranularity,
  AnalyticsOverview,
  AnalyticsPeriod,
  AnalyticsTab,
  OperationsMetricsPayload,
  formatCurrency,
  formatDelta,
  formatDowntimeHours
} from './analytics-helpers';
import { DeviceClassFilter } from '../simulators/simulator-helpers';

@Component({
    selector: 'app-analytics',
    imports: [
        CommonModule,
        ExportMenuComponent,
        ExecutiveOverviewChartsComponent,
        OperationsDeepDiveComponent,
        MaintenanceAnalyticsComponent,
        WorkforceWarehouseAnalyticsComponent,
        ReportsCenterComponent,
        CountUpDirective,
        SlidingTabsDirective,
        MotionStaggerDirective,
        MotionSpotlightDirective,
        MotionCountUpDirective
    ],
    templateUrl: './analytics.component.html',
    styleUrls: ['./analytics.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class AnalyticsComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  private reload$ = new Subject<void>();

  activeTab: AnalyticsTab = 'overview';
  period: AnalyticsPeriod = 'all';
  stationKind: DeviceClassFilter = 'ALL';
  loading = true;
  loadError = false;
  dateLabel = 'All time';
  uiPrefs: UiSectionPreferences | null = null;
  overview: AnalyticsOverview | null = null;
  cachedOpsPayload: OperationsMetricsPayload | null = null;
  private cachedOpsKey = '';
  opsGranularity: AnalyticsGranularity = 'day';
  readonly emptyArr: any[] = [];
  exportMenuParams: Record<string, string | number | boolean | null | undefined> = {};

  readonly deviceClassOptions: Array<{ value: DeviceClassFilter; label: string }> = [
    { value: 'ALL', label: 'All Devices' },
    { value: 'TEST_PLACE', label: 'Test Places' },
    { value: 'IOS_CONSOLE', label: 'IOS Consoles' },
    { value: 'PROC_DEVICE', label: 'Proc. Devices' }
  ];

  readonly periodOptions: Array<{ value: AnalyticsPeriod; label: string }> = [
    { value: '7d', label: '7D' },
    { value: '30d', label: '30D' },
    { value: '90d', label: '90D' },
    { value: 'ytd', label: 'YTD' },
    { value: 'all', label: 'All' }
  ];

  constructor(
    private api: ApiService,
    private dateFilter: DateFilterService,
    private toast: ToastService,
    private uiCustomization: UiCustomizationService,
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntil(this.destroy$)).subscribe(qp => {
      const tab = qp['tab'];
      if (tab === 'overview' || tab === 'operations' || tab === 'maintenance' || tab === 'workforce' || tab === 'reports') {
        this.activeTab = tab;
      }
      this.cdr.markForCheck();
    });

    this.uiCustomization.load('analytics').pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.uiPrefs = p;
      this.cdr.markForCheck();
    });

    currencyChanges$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.cdr.markForCheck();
    });

    this.reload$
      .pipe(
        debounceTime(40),
        switchMap(() => {
          this.loading = true;
          this.dateLabel = this.buildScopeLabel();
          const menuParams: Record<string, string | number | boolean | null | undefined> = {};
          if (this.period !== 'all' && this.period !== 'custom') menuParams['period'] = this.period;
          if (this.stationKind !== 'ALL') menuParams['station_kind'] = this.stationKind;
          this.exportMenuParams = menuParams;
          this.cdr.markForCheck();

          const apiPeriod = this.period === 'custom' ? 'all' : this.period;
          const queryParams: Record<string, string> = { period: apiPeriod };
          if (this.stationKind !== 'ALL') queryParams['station_kind'] = this.stationKind;
          return this.api
            .get<any>('/analytics/overview', queryParams, this.dateFilter.currentRange)
            .pipe(
              timeout(25000),
              retryTransientHttp(2, 600),
              catchError(err => {
                this.toast.error(err?.error?.message || 'Failed to load analytics overview.');
                return of(null);
              })
            );
        }),
        takeUntil(this.destroy$)
      )
      .subscribe(res => {
        if (res?.data) {
          this.overview = res.data;
          this.loadError = false;
        } else {
          this.loadError = true;
        }
        this.loading = false;
        this.cdr.markForCheck();
      });

    this.dateFilter.range$
      .pipe(debounceTime(80), takeUntil(this.destroy$))
      .subscribe(range => {
        if (range?.from || range?.to) {
          this.period = 'custom';
        } else if (this.period === 'custom') {
          this.period = 'all';
        }
        this.reload$.next();
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  selectTab(tab: AnalyticsTab): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.cdr.markForCheck();
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  selectStationKind(kind: DeviceClassFilter): void {
    if (this.stationKind === kind) return;
    this.stationKind = kind;
    this.reload$.next();
    this.cdr.markForCheck();
  }

  get opsCacheKey(): string {
    const r = this.dateFilter.currentRange;
    return `${this.period}|${this.stationKind}|${this.opsGranularity}|${r?.from?.toISOString() ?? ''}|${r?.to?.toISOString() ?? ''}`;
  }

  get activeCachedOpsPayload(): OperationsMetricsPayload | null {
    return this.cachedOpsKey === this.opsCacheKey ? this.cachedOpsPayload : null;
  }

  onOpsPayloadLoaded(payload: OperationsMetricsPayload | null): void {
    if (!payload) return;
    this.cachedOpsPayload = payload;
    this.cachedOpsKey = this.opsCacheKey;
  }

  onOpsGranularityChange(g: AnalyticsGranularity): void {
    this.opsGranularity = g;
  }

  retryLoad(): void {
    this.loadError = false;
    this.reload$.next();
    this.cdr.markForCheck();
  }

  selectPeriod(next: AnalyticsPeriod): void {
    this.period = next;
    if (this.dateFilter.currentRange.from || this.dateFilter.currentRange.to) {
      this.dateFilter.clearRange();
      return;
    }
    this.reload$.next();
  }

  private buildScopeLabel(): string {
    const global = this.dateFilter.getLabel();
    if (global !== 'All time') return global;
    const labels: Record<AnalyticsPeriod, string> = {
      '7d': 'Last 7 days',
      '30d': 'Last 30 days',
      '90d': 'Last 90 days',
      ytd: 'Year to date',
      all: 'All time',
      custom: global
    };
    return labels[this.period];
  }

  get kpis() {
    return this.overview?.kpis;
  }

  get deltas() {
    return this.overview?.deltas;
  }

  money(val?: number | null): string {
    return formatCurrency(val);
  }

  downtimeLabel(hours?: number | null): string {
    return formatDowntimeHours(hours);
  }

  deltaLabel(delta?: number | null, suffix = '%'): string {
    return formatDelta(delta, suffix);
  }

  deltaClass(delta: number | null | undefined, inverse = false): string {
    if (delta === null || delta === undefined || delta === 0) return '';
    const favorable = inverse ? delta < 0 : delta > 0;
    return favorable ? 'is-good' : 'is-bad';
  }

  exportJson(): void {
    if (!this.overview) return;
    const payload = {
      generated: new Date().toISOString(),
      scope: this.dateLabel,
      overview: this.overview
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: `smart-analytics-${formatLocalYmd(new Date())}.json`
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
