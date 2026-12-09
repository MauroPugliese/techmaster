import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap, takeUntil } from 'rxjs/operators';
import { Chart, registerables } from 'chart.js';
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
  applySmartChartDefaults,
  SMART_CHART_FONT_FAMILY,
  SMART_CHART_GRID_COLOR,
  SMART_CHART_TEXT_COLOR
} from '../../../../shared/utils/chart-theme';

Chart.register(...registerables);
applySmartChartDefaults(Chart);

@Component({
  selector: 'app-operations-deep-dive',
  standalone: true,
  imports: [CommonModule],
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
  @Output() payloadLoaded = new EventEmitter<OperationsMetricsPayload | null>();

  private destroy$ = new Subject<void>();
  private reload$ = new Subject<void>();
  private initialized = false;
  private viewReady = false;

  loading = true;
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

  private trendChart: Chart | null = null;
  private timeChart: Chart | null = null;
  private statusChart: Chart | null = null;

  constructor(
    private api: ApiService,
    private dateFilter: DateFilterService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.reload$
      .pipe(
        debounceTime(40),
        switchMap(() => {
          this.loading = true;
          this.cdr.markForCheck();
          const apiPeriod = this.period === 'custom' ? 'all' : this.period;
          const queryParams: Record<string, string> = {
            period: apiPeriod,
            granularity: this.granularity
          };
          if (this.stationKind !== 'ALL') {
            queryParams['station_kind'] = this.stationKind;
          }
          return this.api
            .get<any>('/analytics/operations-metrics', queryParams, this.dateFilter.effectiveRange)
            .pipe(
              catchError(err => {
                this.toast.error(err?.error?.message || 'Failed to load test devices metrics.');
                return of(null);
              })
            );
        }),
        takeUntil(this.destroy$)
      )
      .subscribe(res => {
        this.payload = res?.data || null;
        this.loading = false;
        this.computeStatusLegend();
        this.payloadLoaded.emit(this.payload);
        if (this.viewReady) {
          this.renderAllCharts();
        }
        this.cdr.markForCheck();
      });

    this.dateFilter.range$
      .pipe(debounceTime(80), takeUntil(this.destroy$))
      .subscribe(() => this.reload$.next());

    this.initialized = true;
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initCharts();
    if (this.payload) {
      this.renderAllCharts();
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    const periodChanged = changes['period'] && !changes['period'].firstChange;
    const kindChanged = changes['stationKind'] && !changes['stationKind'].firstChange;
    if (this.initialized && (periodChanged || kindChanged)) {
      this.reload$.next();
    }
  }

  ngOnDestroy(): void {
    this.trendChart?.destroy();
    this.timeChart?.destroy();
    this.statusChart?.destroy();
    this.destroy$.next();
    this.destroy$.complete();
  }

  setGranularity(g: AnalyticsGranularity): void {
    if (this.granularity === g) return;
    this.granularity = g;
    this.reload$.next();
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
    const tickFont = { family: SMART_CHART_FONT_FAMILY, size: 11 };

    const trCtx = this.trendCanvas?.nativeElement?.getContext('2d');
    if (trCtx) {
      this.trendChart = new Chart(trCtx, {
        type: 'line',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'top', labels: { usePointStyle: true, padding: 14, font: tickFont } },
            tooltip: { backgroundColor: '#0A1628', padding: 10, cornerRadius: 8 }
          },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 10, font: tickFont, color: SMART_CHART_TEXT_COLOR } },
            y: { beginAtZero: true, grid: { color: SMART_CHART_GRID_COLOR }, ticks: { font: tickFont, callback: val => `${val}h` } }
          },
          elements: { line: { tension: 0.35, borderWidth: 2.2 } }
        }
      });
    }

    const tmCtx = this.timeDistCanvas?.nativeElement?.getContext('2d');
    if (tmCtx) {
      this.timeChart = new Chart(tmCtx, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'top', labels: { usePointStyle: true, padding: 12, font: tickFont } },
            tooltip: {
              backgroundColor: '#0A1628',
              padding: 10,
              cornerRadius: 8,
              callbacks: {
                label: ctx => ` ${ctx.dataset.label}: ${ctx.raw}h`
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: tickFont } },
            y: { beginAtZero: true, grid: { color: SMART_CHART_GRID_COLOR }, ticks: { font: tickFont, callback: v => `${v}h` } }
          }
        }
      });
    }

    const stCtx = this.statusCanvas?.nativeElement?.getContext('2d');
    if (stCtx) {
      this.statusChart = new Chart(stCtx, {
        type: 'doughnut',
        data: {
          labels: [],
          datasets: [{ data: [], backgroundColor: [], borderWidth: 2, borderColor: '#FFFFFF', hoverOffset: 5 }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '70%',
          plugins: {
            legend: { display: false },
            tooltip: { backgroundColor: '#0A1628', padding: 10, cornerRadius: 8 }
          }
        }
      });
    }
  }

  private computeStatusLegend(): void {
    const statusColors: Record<string, { label: string; color: string }> = {
      IN_USE: { label: 'In Use', color: '#0288D1' },
      READY:  { label: 'Ready',  color: '#10B981' },
      NA:     { label: 'NA / Offline', color: '#DC2626' }
    };
    const rows = (this.testingCharts?.usageBreakdown || []).filter(r => Number(r.count) > 0);
    const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
    this.statusTotal = total;
    this.statusLegend = rows.map(r => ({
      label: statusColors[r.status]?.label || formatEnumLabel(r.status),
      count: Number(r.count) || 0,
      pct: total > 0 ? Math.round(((Number(r.count) || 0) / total) * 100) : 0,
      color: statusColors[r.status]?.color || '#94A3B8'
    }));
  }

  private renderAllCharts(): void {
    const tCharts = this.testingCharts;
    if (!tCharts) return;

    if (this.trendChart) {
      const trend = tCharts.trend || [];
      const pointR = trend.length > 35 ? 0 : 3;
      this.trendChart.data.labels = trend.map(r => formatShortDateLabel(r.date, this.granularity));
      this.trendChart.data.datasets = [
        {
          label: 'Scheduled Hours',
          data: trend.map(r => Number(r.scheduledHours) || 0),
          borderColor: '#5C6BC0',
          backgroundColor: 'rgba(92, 107, 192, 0.10)',
          fill: false,
          pointRadius: pointR,
          pointHoverRadius: 5
        },
        {
          label: 'Actual Testing Hours',
          data: trend.map(r => Number(r.actualHours) || 0),
          borderColor: '#0288D1',
          backgroundColor: 'rgba(2, 136, 209, 0.14)',
          fill: true,
          pointRadius: pointR,
          pointHoverRadius: 5
        }
      ];
      this.trendChart.update('none');
    }

    if (this.timeChart) {
      const dist = tCharts.byKind || [];
      this.timeChart.data.labels = dist.map(d => d.label);
      this.timeChart.data.datasets = [
        {
          label: 'Scheduled Hours',
          data: dist.map(d => Number(d.scheduledHours) || 0),
          backgroundColor: '#93C5FD',
          borderColor: '#3B82F6',
          borderWidth: 1.5,
          borderRadius: 6
        },
        {
          label: 'Actual Testing Hours',
          data: dist.map(d => Number(d.actualHours) || 0),
          backgroundColor: '#0288D1',
          borderColor: '#0369A1',
          borderWidth: 1.5,
          borderRadius: 6
        }
      ];
      this.timeChart.update('none');
    }

    if (this.statusChart) {
      const total = this.statusTotal;
      this.statusChart.data.labels = total > 0 ? this.statusLegend.map(i => i.label) : ['No data'];
      this.statusChart.data.datasets[0].data = total > 0 ? this.statusLegend.map(i => i.count) : [1];
      this.statusChart.data.datasets[0].backgroundColor = total > 0 ? this.statusLegend.map(i => i.color) : ['#E2E8F0'];
      this.statusChart.update('none');
    }
  }
}
