import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MotionSpotlightDirective } from '../../../../shared/animations';
import { Chart } from 'chart.js';
import {
  AnalyticsStatusBucket,
  TestingHoursKindRow,
  formatEnumLabel,
  formatShortDateLabel
} from '../../analytics-helpers';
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

registerSmartCharts();

export interface StatusLegendRow {
  label: string;
  count: number;
  pct: number;
  color: string;
}

@Component({
  selector: 'app-executive-overview-charts',
  standalone: true,
  imports: [CommonModule, MotionSpotlightDirective],
  templateUrl: './executive-overview-charts.component.html',
  styleUrls: ['./executive-overview-charts.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExecutiveOverviewChartsComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('velocityCanvas') velocityCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('opsTypeCanvas') opsTypeCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('statusCanvas') statusCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() activityTrend: { dates: string[]; operations: number[]; testSessions?: number[]; testingHours?: number[]; maintenance: number[]; tasks: number[] } | null = null;
  @Input() testingHoursTrend: { dates: string[]; scheduledHours: number[]; actualHours: number[]; sessions: number[] } | null = null;
  @Input() testingHoursByKind: TestingHoursKindRow[] = [];
  @Input() shiftUsageBreakdown: AnalyticsStatusBucket[] = [];
  @Input() loading = false;

  readonly domainColors = SMART_DOMAIN_COLORS;
  statusLegend: StatusLegendRow[] = [];
  statusTotal = 0;
  hoveredStatusIndex: number | null = null;

  visibleVelocity = {
    sessions: true,
    maintenance: true,
    tasks: true
  };

  visibleKindSeries = {
    scheduled: true,
    actual: true
  };

  private viewReady = false;
  private velocityChart: Chart | null = null;
  private opsTypeChart: Chart | null = null;
  private statusChart: Chart | null = null;

  constructor(
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.computeStatusLegend();
    this.initCharts();
    this.renderAll();
    requestAnimationFrame(() => {
      if (!this.velocityChart || !this.opsTypeChart || !this.statusChart) {
        this.initCharts();
        this.renderAll();
      }
    });
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['shiftUsageBreakdown']) {
      this.computeStatusLegend();
    }
    if (!this.viewReady) return;
    const finishedLoading = changes['loading'] && !this.loading;
    if (finishedLoading || changes['activityTrend'] || changes['testingHoursTrend']) this.renderVelocity();
    if (finishedLoading || changes['testingHoursByKind']) this.renderKindHours();
    if (finishedLoading || changes['shiftUsageBreakdown']) this.renderStatusDonut();
    this.cdr.markForCheck();
  }

  private computeStatusLegend(): void {
    const statusColorMap: Record<string, { label: string; color: string }> = {
      IN_USE: { label: 'In Use', color: SMART_CHART_PALETTE.sky },
      READY:  { label: 'Ready',  color: SMART_CHART_PALETTE.emerald },
      NA:     { label: 'NA / Offline', color: SMART_CHART_PALETTE.rose }
    };

    const rows = (this.shiftUsageBreakdown || []).filter(r => Number(r.count) > 0);
    const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
    this.statusTotal = total;
    this.hoveredStatusIndex = null;
    this.statusLegend = rows.map(r => ({
      label: statusColorMap[r.status]?.label || formatEnumLabel(r.status),
      count: Number(r.count) || 0,
      pct: total > 0 ? Math.round(((Number(r.count) || 0) / total) * 100) : 0,
      color: statusColorMap[r.status]?.color || SMART_CHART_PALETTE.slate
    }));
  }

  ngOnDestroy(): void {
    destroySmartChart(this.velocityChart);
    destroySmartChart(this.opsTypeChart);
    destroySmartChart(this.statusChart);
    this.velocityChart = null;
    this.opsTypeChart = null;
    this.statusChart = null;
  }

  toggleVelocity(key: 'sessions' | 'maintenance' | 'tasks'): void {
    const activeCount = Object.values(this.visibleVelocity).filter(Boolean).length;
    if (this.visibleVelocity[key] && activeCount === 1) return;
    this.visibleVelocity = { ...this.visibleVelocity, [key]: !this.visibleVelocity[key] };
    if (this.velocityChart && this.velocityChart.data.datasets.length === 3) {
      this.velocityChart.setDatasetVisibility(0, this.visibleVelocity.sessions);
      this.velocityChart.setDatasetVisibility(1, this.visibleVelocity.maintenance);
      this.velocityChart.setDatasetVisibility(2, this.visibleVelocity.tasks);
      syncSmartChart(this.velocityChart, this.zone);
    } else {
      this.renderVelocity();
    }
  }

  toggleKindSeries(key: 'scheduled' | 'actual'): void {
    const activeCount = Object.values(this.visibleKindSeries).filter(Boolean).length;
    if (this.visibleKindSeries[key] && activeCount === 1) return;
    this.visibleKindSeries = { ...this.visibleKindSeries, [key]: !this.visibleKindSeries[key] };
    if (this.opsTypeChart && this.opsTypeChart.data.datasets.length === 2) {
      this.opsTypeChart.setDatasetVisibility(0, this.visibleKindSeries.scheduled);
      this.opsTypeChart.setDatasetVisibility(1, this.visibleKindSeries.actual);
      syncSmartChart(this.opsTypeChart, this.zone);
    } else {
      this.renderKindHours();
    }
  }

  onStatusHover(index: number | null): void {
    this.hoveredStatusIndex = index;
    highlightDoughnutSlice(this.statusChart, this.statusTotal > 0 ? index : null);
  }

  private getAlignedSessions(): number[] {
    const dates = this.activityTrend?.dates || [];
    const raw = this.activityTrend?.testSessions ?? this.activityTrend?.operations ?? [];
    if (dates.length > 0 && raw.length !== dates.length && this.testingHoursTrend?.dates?.length) {
      const byDate = new Map<string, number>();
      this.testingHoursTrend.dates.forEach((d, i) => {
        byDate.set(d, Number(this.testingHoursTrend!.sessions?.[i]) || 0);
      });
      return dates.map(d => byDate.get(d) ?? 0);
    }
    return raw;
  }

  get sessionsTotal(): number {
    return this.getAlignedSessions().reduce((s, v) => s + (Number(v) || 0), 0);
  }

  get maintTotal(): number {
    return (this.activityTrend?.maintenance || []).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  get tasksTotal(): number {
    return (this.activityTrend?.tasks || []).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  get velocityGrandTotal(): number {
    return this.sessionsTotal + this.maintTotal + this.tasksTotal;
  }

  get sessionsSharePct(): number {
    return this.velocityGrandTotal > 0 ? Math.round((this.sessionsTotal / this.velocityGrandTotal) * 100) : 0;
  }

  get maintSharePct(): number {
    return this.velocityGrandTotal > 0 ? Math.round((this.maintTotal / this.velocityGrandTotal) * 100) : 0;
  }

  get tasksSharePct(): number {
    if (!this.velocityGrandTotal) return 0;
    return Math.max(0, 100 - this.sessionsSharePct - this.maintSharePct);
  }

  get totalScheduledKindHours(): number {
    const sum = (this.testingHoursByKind || []).reduce((s, r) => s + (Number(r.scheduledHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get totalActualKindHours(): number {
    const sum = (this.testingHoursByKind || []).reduce((s, r) => s + (Number(r.actualHours) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  get overallKindUtilPct(): number {
    if (!this.totalScheduledKindHours) return 0;
    return Math.round((this.totalActualKindHours / this.totalScheduledKindHours) * 100);
  }

  get hasVelocityData(): boolean {
    const t = this.activityTrend;
    if (!t?.dates?.length) return false;
    const sess = this.getAlignedSessions();
    return [...sess, ...t.maintenance, ...t.tasks].some(v => v > 0);
  }

  get hasKindData(): boolean {
    return (this.testingHoursByKind || []).some(r => Number(r.scheduledHours) > 0 || Number(r.actualHours) > 0);
  }

  get hasStatusData(): boolean {
    return (this.shiftUsageBreakdown || []).some(r => Number(r.count) > 0);
  }

  private initCharts(): void {
    if (!this.velocityChart && this.velocityCanvas?.nativeElement) {
      this.velocityChart = createSmartChart(this.velocityCanvas.nativeElement, {
        type: 'line',
        data: { labels: [], datasets: [] },
        plugins: [smartCrosshairPlugin, smartReferenceLinePlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip()
          },
          scales: {
            x: buildCategoryXAxis(10),
            y: buildValueYAxis({ precision: 0 })
          },
          elements: { line: { tension: 0.4, borderWidth: 2.5 } }
        }
      }, this.zone);
    }

    if (!this.opsTypeChart && this.opsTypeCanvas?.nativeElement) {
      this.opsTypeChart = createSmartChart(this.opsTypeCanvas.nativeElement, {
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
                const row = idx !== undefined ? this.testingHoursByKind?.[idx] : undefined;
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

  private renderAll(): void {
    this.renderVelocity();
    this.renderKindHours();
    this.renderStatusDonut();
  }

  private renderVelocity(): void {
    if (!this.velocityChart && this.viewReady && this.velocityCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.velocityChart) return;
    const t = this.activityTrend;
    const dates = t?.dates || [];
    const showDots = dates.length <= 14;
    const singlePoint = dates.length === 1;
    const sessions = this.getAlignedSessions();

    const defs: Array<{
      key: 'sessions' | 'maintenance' | 'tasks';
      label: string;
      color: string;
      data: number[];
    }> = [
      { key: 'sessions', label: 'Test Sessions', color: SMART_DOMAIN_COLORS.sessions, data: sessions },
      { key: 'maintenance', label: 'Maintenance', color: SMART_DOMAIN_COLORS.maintenance, data: t?.maintenance || [] },
      { key: 'tasks', label: 'Tasks', color: SMART_DOMAIN_COLORS.tasks, data: t?.tasks || [] }
    ];

    const avgDaily = dates.length > 0 ? this.velocityGrandTotal / dates.length : 0;
    const pluginsCfg = (this.velocityChart.options.plugins as any);
    pluginsCfg.smartReferenceLine = avgDaily >= 0.5
      ? { value: avgDaily, label: `AVG ${avgDaily.toFixed(1)}/d`, color: SMART_CHART_PALETTE.slate }
      : undefined;

    this.velocityChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.velocityChart.data.datasets = defs.map(s => ({
      label: s.label,
      data: s.data,
      borderColor: s.color,
      backgroundColor: createVerticalAreaGradient(s.color, 0.14, 0.0),
      fill: true,
      hidden: !this.visibleVelocity[s.key],
      ...smartLinePointStyle(s.color, showDots),
      ...(singlePoint ? { pointRadius: 4 } : {})
    }));
    syncSmartChart(this.velocityChart, this.zone);
  }

  private renderKindHours(): void {
    if (!this.opsTypeChart && this.viewReady && this.opsTypeCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.opsTypeChart) return;
    const rows = this.testingHoursByKind || [];
    this.opsTypeChart.data.labels = rows.map(r => r.label);
    this.opsTypeChart.data.datasets = [
      {
        label: 'Scheduled Hours',
        data: rows.map(r => Number(r.scheduledHours) || 0),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.scheduled, '#BFDBFE'),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 28,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleKindSeries.scheduled
      },
      {
        label: 'Actual Testing Hours',
        data: rows.map(r => Number(r.actualHours) || 0),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.testing, SMART_CHART_PALETTE.sky),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 28,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleKindSeries.actual
      }
    ];
    syncSmartChart(this.opsTypeChart, this.zone);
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
