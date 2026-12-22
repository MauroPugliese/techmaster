import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap, takeUntil, timeout } from 'rxjs/operators';
import { Chart } from 'chart.js';
import { ApiService } from '../../../../core/services/api.service';
import { DateFilterService } from '../../../../core/services/date-filter.service';
import { ToastService } from '../../../../core/services/toast.service';
import {
  AnalyticsGranularity,
  AnalyticsPeriod,
  OperationsMetricsPayload,
  formatDurationMinutes,
  formatEnumLabel,
  formatShortDateLabel
} from '../../analytics-helpers';
import { DeviceClassFilter, STATION_KIND_LABELS, sortByDeviceClass } from '../../../simulators/simulator-helpers';
import {
  bindDoughnutBidirectionalHover,
  buildCategoryXAxis,
  buildSmartTooltip,
  buildValueYAxis,
  createSmartChart,
  createVerticalAreaGradient,
  createVerticalBarGradient,
  destroySmartChart,
  highlightDoughnutSlice,
  registerSmartCharts,
  SMART_CHART_PALETTE,
  SMART_DOMAIN_COLORS,
  smartCrosshairPlugin,
  smartLinePointStyle,
  smartReferenceLinePlugin,
  syncSmartChart
} from '../../../../shared/utils/chart-theme';
import { retryTransientHttp } from '../../../../shared/utils/http-retry.util';
import { SlidingTabsDirective } from '../../../../shared/directives/sliding-tabs.directive';
import { MotionCountUpDirective, MotionSpotlightDirective, MotionStaggerDirective } from '../../../../shared/animations';

registerSmartCharts();

@Component({
  selector: 'app-operations-deep-dive',
  standalone: true,
  imports: [CommonModule, SlidingTabsDirective, MotionStaggerDirective, MotionSpotlightDirective, MotionCountUpDirective],
  templateUrl: './operations-deep-dive.component.html',
  styleUrls: ['./operations-deep-dive.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OperationsDeepDiveComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('trendCanvas') trendCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('timeDistCanvas') timeDistCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('statusCanvas') statusCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() period: AnalyticsPeriod = 'all';
  @Input() stationKind: DeviceClassFilter = 'ALL';
  @Input() embedded = true;
  @Input() initialPayload: OperationsMetricsPayload | null = null;
  @Input() initialGranularity: AnalyticsGranularity | null = null;
  @Output() payloadLoaded = new EventEmitter<OperationsMetricsPayload | null>();
  @Output() granularityChange = new EventEmitter<AnalyticsGranularity>();

  private destroy$ = new Subject<void>();
  private reload$ = new Subject<void>();
  private initialized = false;
  private viewReady = false;

  readonly domainColors = SMART_DOMAIN_COLORS;
  loading = true;
  loadError = false;
  granularity: AnalyticsGranularity = 'day';
  readonly granularities: Array<{ value: AnalyticsGranularity; label: string }> = [
    { value: 'hour', label: 'Hour' },
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' }
  ];

  payload: OperationsMetricsPayload | null = null;
  statusLegend: Array<{ label: string; count: number; pct: number; color: string }> = [];
  statusTotal = 0;
  hoveredStatusIndex: number | null = null;

  visibleTrend = {
    scheduled: true,
    actual: true
  };

  visibleDist = {
    scheduled: true,
    actual: true
  };

  private trendChart: Chart | null = null;
  private timeChart: Chart | null = null;
  private statusChart: Chart | null = null;

  constructor(
    private api: ApiService,
    private dateFilter: DateFilterService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngOnInit(): void {
    if (this.initialGranularity) {
      this.granularity = this.initialGranularity;
    }
    if (this.initialPayload) {
      this.payload = this.initialPayload;
      this.loading = false;
      this.computeStatusLegend();
    }

    this.reload$
      .pipe(
        debounceTime(35),
        switchMap(() => {
          if (!this.payload) {
            this.loading = true;
            this.cdr.markForCheck();
          }
          const apiPeriod = this.period === 'custom' ? 'all' : this.period;
          const queryParams: Record<string, string> = {
            period: apiPeriod,
            granularity: this.granularity
          };
          if (this.stationKind !== 'ALL') {
            queryParams['station_kind'] = this.stationKind;
          }
          return this.api
            .get<any>('/analytics/operations-metrics', queryParams, this.dateFilter.currentRange)
            .pipe(
              timeout(25000),
              retryTransientHttp(2, 600),
              catchError(err => {
                this.toast.error(err?.error?.message || 'Failed to load test devices metrics.');
                return of(null);
              })
            );
        }),
        takeUntil(this.destroy$)
      )
      .subscribe(res => {
        if (res?.data) {
          this.payload = res.data;
          this.loadError = false;
          this.computeStatusLegend();
          this.payloadLoaded.emit(this.payload);
        } else {
          this.loadError = true;
        }
        this.loading = false;
        this.cdr.markForCheck();
        if (res?.data && this.viewReady) {
          this.renderAllCharts();
        }
      });

    this.dateFilter.range$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => this.reload$.next());

    this.initialized = true;
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initCharts();
    if (this.payload) {
      this.renderAllCharts();
    }
    requestAnimationFrame(() => {
      if (!this.trendChart || (!this.embedded && (!this.timeChart || !this.statusChart))) {
        this.initCharts();
      }
      if (this.payload) {
        this.renderAllCharts();
      }
    });
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    const periodChanged = changes['period'] && !changes['period'].firstChange;
    const kindChanged = changes['stationKind'] && !changes['stationKind'].firstChange;
    if (this.initialized && (periodChanged || kindChanged)) {
      this.reload$.next();
    }
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    destroySmartChart(this.trendChart);
    destroySmartChart(this.timeChart);
    destroySmartChart(this.statusChart);
    this.trendChart = null;
    this.timeChart = null;
    this.statusChart = null;
    this.destroy$.next();
    this.destroy$.complete();
  }

  retryLoad(): void {
    this.loadError = false;
    this.reload$.next();
    this.cdr.markForCheck();
  }

  setGranularity(g: AnalyticsGranularity): void {
    if (this.granularity === g) return;
    this.granularity = g;
    this.granularityChange.emit(g);
    this.reload$.next();
  }

  toggleTrendSeries(key: 'scheduled' | 'actual'): void {
    const activeCount = Object.values(this.visibleTrend).filter(Boolean).length;
    if (this.visibleTrend[key] && activeCount === 1) return;
    this.visibleTrend = { ...this.visibleTrend, [key]: !this.visibleTrend[key] };
    if (this.trendChart && this.trendChart.data.datasets.length === 2) {
      this.trendChart.setDatasetVisibility(0, this.visibleTrend.scheduled);
      this.trendChart.setDatasetVisibility(1, this.visibleTrend.actual);
      syncSmartChart(this.trendChart, this.zone);
    } else {
      this.renderTrendChart();
    }
  }

  toggleDistSeries(key: 'scheduled' | 'actual'): void {
    const activeCount = Object.values(this.visibleDist).filter(Boolean).length;
    if (this.visibleDist[key] && activeCount === 1) return;
    this.visibleDist = { ...this.visibleDist, [key]: !this.visibleDist[key] };
    if (this.timeChart && this.timeChart.data.datasets.length === 2) {
      this.timeChart.setDatasetVisibility(0, this.visibleDist.scheduled);
      this.timeChart.setDatasetVisibility(1, this.visibleDist.actual);
      syncSmartChart(this.timeChart, this.zone);
    } else {
      this.renderTimeDistChart();
    }
  }

  onStatusHover(index: number | null): void {
    this.hoveredStatusIndex = index;
    highlightDoughnutSlice(this.statusChart, this.statusTotal > 0 ? index : null);
  }

  get trendScheduledTotal(): number {
    const sum = (this.testingCharts?.trend || []).reduce((s, r) => s + (Number(r.scheduledHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get trendActualTotal(): number {
    const sum = (this.testingCharts?.trend || []).reduce((s, r) => s + (Number(r.actualHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get distScheduledTotal(): number {
    const sum = (this.testingCharts?.byKind || []).reduce((s, r) => s + (Number(r.scheduledHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get distActualTotal(): number {
    const sum = (this.testingCharts?.byKind || []).reduce((s, r) => s + (Number(r.actualHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get distUtilPct(): number {
    if (!this.distScheduledTotal) return 0;
    return Math.round((this.distActualTotal / this.distScheduledTotal) * 100);
  }

  get metrics() {
    return this.payload?.metrics;
  }

  get testingMetrics() {
    return this.payload?.testingMetrics;
  }

  get testingCharts() {
    return this.payload?.testingCharts;
  }

  get insights() {
    return this.payload?.insights;
  }

  get simulatorMetrics(): {
    bySimulator: Array<{
      simulator_id: number;
      simulator_code: string;
      simulator_name?: string;
      bay_code: string;
      station_kind?: string;
      scheduling_mode?: string;
      aircraft_type: string;
      bay_status: string;
      sortie_count: number;
      scheduled_hours: number;
      actual_hours: number;
      shift_hours?: number;
      scheduled_testing_hours?: number;
      actual_testing_hours?: number;
      utilization_pct?: number;
      sessions_count?: number;
      downtime_hours?: number;
      availability_pct?: number;
      lost_minutes: number;
      reliability_pct: number;
    }>;
    totalShiftHours?: number;
    totalScheduledHours?: number;
    reliability?: {
      correctiveCount: number;
      preventiveCount: number;
      aogCount: number;
      mttrHours: number;
      mtbfHours: number | null;
      activeMelCount: number;
      melExpiringSoonCount: number;
    };
    snagsBySubsystem: Array<{ subsystem: string; count: number; aog_count: number; lost_hours: number }>;
    hoursByCustomer: Array<{ customer: string; sorties: number; scheduled_hours: number; lost_minutes: number }>;
  } {
    const raw = (this.payload as any)?.simulatorMetrics || { bySimulator: [], snagsBySubsystem: [], hoursByCustomer: [] };
    const filteredSims = (raw.bySimulator || []).filter((r: any) => {
      const kind = r.station_kind || 'TEST_PLACE';
      if (kind === 'FFS_BAY') return false;
      if (this.stationKind !== 'ALL' && kind !== this.stationKind) return false;
      return true;
    });
    return {
      ...raw,
      bySimulator: sortByDeviceClass(filteredSims)
    };
  }

  stationKindLabel(kind?: string): string {
    return STATION_KIND_LABELS[(kind || 'TEST_PLACE') as keyof typeof STATION_KIND_LABELS] || 'Test Place';
  }

  get maxSubSnags(): number {
    const arr = this.simulatorMetrics.snagsBySubsystem;
    return Math.max(1, ...arr.map(x => Number(x.count) || 0));
  }

  get hasTrendData(): boolean {
    return (this.testingCharts?.trend || []).some(r => Number(r.scheduledHours) > 0 || Number(r.actualHours) > 0);
  }

  get hasTimeDistData(): boolean {
    return (this.testingCharts?.byKind || []).some(r => Number(r.scheduledHours) > 0 || Number(r.actualHours) > 0);
  }

  get hasStatusData(): boolean {
    return (this.testingCharts?.usageBreakdown || []).some(r => Number(r.count) > 0);
  }

  dur(mins?: number | null): string {
    return formatDurationMinutes(mins);
  }

  get totalTimeLabel(): string {
    if (!this.metrics) return '0m';
    return formatDurationMinutes(this.metrics.totalMinutes);
  }

  get rangeSpanLabel(): string {
    if (!this.metrics) return '—';
    return `${formatDurationMinutes(this.metrics.minDuration)} – ${formatDurationMinutes(this.metrics.maxDuration)}`;
  }

  private initCharts(): void {
    if (!this.trendChart && this.trendCanvas?.nativeElement) {
      this.trendChart = createSmartChart(this.trendCanvas.nativeElement, {
        type: 'line',
        data: { labels: [], datasets: [] },
        plugins: [smartCrosshairPlugin, smartReferenceLinePlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip({
              label: ctx => ` ${ctx.dataset.label}: ${ctx.raw}h`
            })
          },
          scales: {
            x: buildCategoryXAxis(10),
            y: buildValueYAxis({ tickCallback: val => `${val}h` })
          },
          elements: { line: { tension: 0.4, borderWidth: 2.5 } }
        }
      }, this.zone);
    }

    if (!this.timeChart && this.timeDistCanvas?.nativeElement) {
      this.timeChart = createSmartChart(this.timeDistCanvas.nativeElement, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip({
              label: ctx => ` ${ctx.dataset.label}: ${ctx.raw}h`,
              afterBody: items => {
                const idx = items[0]?.dataIndex;
                const row = idx !== undefined ? this.testingCharts?.byKind?.[idx] : undefined;
                if (!row || !Number(row.scheduledHours)) return [];
                const util = Math.round(((Number(row.actualHours) || 0) / Number(row.scheduledHours)) * 100);
                return [`Utilization: ${util}%`];
              }
            })
          },
          scales: {
            x: buildCategoryXAxis(8),
            y: buildValueYAxis({ tickCallback: v => `${v}h` })
          }
        }
      }, this.zone);
    }

    if (!this.statusChart && this.statusCanvas?.nativeElement) {
      this.statusChart = createSmartChart(this.statusCanvas.nativeElement, {
        type: 'doughnut',
        data: {
          labels: [],
          datasets: [{
            data: [],
            backgroundColor: [],
            borderWidth: 0,
            borderRadius: 10,
            spacing: 4,
            hoverOffset: 7
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '76%',
          onHover: bindDoughnutBidirectionalHover(
            () => this.statusTotal > 0,
            (idx) => {
              if (this.hoveredStatusIndex !== idx) {
                this.hoveredStatusIndex = idx;
                this.cdr.markForCheck();
              }
            }
          ),
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip({
              label: ctx => {
                if (!this.statusTotal) return ' No entries';
                const val = Number(ctx.raw) || 0;
                const pct = Math.round((val / this.statusTotal) * 100);
                return ` ${ctx.label}: ${val} (${pct}%)`;
              }
            })
          }
        }
      }, this.zone);
    }
  }

  private computeStatusLegend(): void {
    const statusColors: Record<string, { label: string; color: string }> = {
      IN_USE: { label: 'In Use', color: SMART_CHART_PALETTE.sky },
      READY:  { label: 'Ready',  color: SMART_CHART_PALETTE.emerald },
      NA:     { label: 'NA / Offline', color: SMART_CHART_PALETTE.rose }
    };
    const rows = (this.testingCharts?.usageBreakdown || []).filter(r => Number(r.count) > 0);
    const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
    this.statusTotal = total;
    this.hoveredStatusIndex = null;
    this.statusLegend = rows.map(r => ({
      label: statusColors[r.status]?.label || formatEnumLabel(r.status),
      count: Number(r.count) || 0,
      pct: total > 0 ? Math.round(((Number(r.count) || 0) / total) * 100) : 0,
      color: statusColors[r.status]?.color || SMART_CHART_PALETTE.slate
    }));
  }

  private renderAllCharts(): void {
    this.renderTrendChart();
    this.renderTimeDistChart();
    this.renderStatusDonut();
  }

  private renderTrendChart(): void {
    if (!this.trendChart && this.viewReady && this.trendCanvas?.nativeElement) {
      this.initCharts();
    }
    const tCharts = this.testingCharts;
    if (!this.trendChart) return;
    if (!tCharts) {
      this.trendChart.data.labels = [];
      this.trendChart.data.datasets = [];
      (this.trendChart.options.plugins as any).smartReferenceLine = undefined;
      syncSmartChart(this.trendChart, this.zone);
      return;
    }

    const trend = tCharts.trend || [];
    const showDots = trend.length <= 14;
    const singlePoint = trend.length === 1;
    const avgActual = trend.length > 0 ? this.trendActualTotal / trend.length : 0;
    (this.trendChart.options.plugins as any).smartReferenceLine = avgActual >= 0.5
      ? { value: avgActual, label: `AVG ${avgActual.toFixed(1)}h`, color: SMART_CHART_PALETTE.slate }
      : undefined;

    this.trendChart.data.labels = trend.map(r => formatShortDateLabel(r.date, this.granularity));
    this.trendChart.data.datasets = [
      {
        label: 'Scheduled Hours',
        data: trend.map(r => Number(r.scheduledHours) || 0),
        borderColor: SMART_CHART_PALETTE.indigo,
        borderDash: [6, 4],
        borderWidth: 2,
        fill: false,
        hidden: !this.visibleTrend.scheduled,
        ...smartLinePointStyle(SMART_CHART_PALETTE.indigo, showDots),
        pointRadius: singlePoint ? 5 : (showDots ? 3 : 0)
      },
      {
        label: 'Actual Testing Hours',
        data: trend.map(r => Number(r.actualHours) || 0),
        borderColor: SMART_DOMAIN_COLORS.testing,
        backgroundColor: createVerticalAreaGradient(SMART_DOMAIN_COLORS.testing, 0.14, 0.0),
        borderWidth: 2.5,
        fill: true,
        hidden: !this.visibleTrend.actual,
        ...smartLinePointStyle(SMART_DOMAIN_COLORS.testing, showDots),
        pointRadius: singlePoint ? 5 : (showDots ? 3 : 0)
      }
    ];
    syncSmartChart(this.trendChart, this.zone);
  }

  private renderTimeDistChart(): void {
    if (!this.timeChart && this.viewReady && this.timeDistCanvas?.nativeElement) {
      this.initCharts();
    }
    const tCharts = this.testingCharts;
    if (!this.timeChart) return;
    if (!tCharts) {
      this.timeChart.data.labels = [];
      this.timeChart.data.datasets = [];
      syncSmartChart(this.timeChart, this.zone);
      return;
    }

    const dist = tCharts.byKind || [];
    this.timeChart.data.labels = dist.map(d => d.label);
    this.timeChart.data.datasets = [
      {
        label: 'Scheduled Hours',
        data: dist.map(d => Number(d.scheduledHours) || 0),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.scheduled, '#BFDBFE'),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 28,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleDist.scheduled
      },
      {
        label: 'Actual Testing Hours',
        data: dist.map(d => Number(d.actualHours) || 0),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.testing, SMART_CHART_PALETTE.sky),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 28,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleDist.actual
      }
    ];
    syncSmartChart(this.timeChart, this.zone);
  }

  private renderStatusDonut(): void {
    if (!this.statusChart && this.viewReady && this.statusCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.statusChart) return;
    const total = this.statusTotal;
    const hasValues = total > 0;
    const ds: any = this.statusChart.data.datasets[0];

    this.statusChart.data.labels = hasValues ? this.statusLegend.map(i => i.label) : ['No data'];
    ds.data = hasValues ? this.statusLegend.map(i => i.count) : [1];
    ds.backgroundColor = hasValues ? this.statusLegend.map(i => i.color) : ['rgba(148, 163, 184, 0.22)'];
    ds.spacing = hasValues ? 4 : 0;
    ds.borderRadius = hasValues ? 10 : 0;

    highlightDoughnutSlice(this.statusChart, null);
    syncSmartChart(this.statusChart, this.zone);
  }
}
