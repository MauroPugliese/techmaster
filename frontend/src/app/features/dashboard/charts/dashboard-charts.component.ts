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
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Chart } from 'chart.js';
import { DashboardBreakdowns, DashboardTrendSeries } from '../../../core/models/interfaces';
import {
  bindDoughnutBidirectionalHover,
  buildCategoryXAxis,
  buildSmartTooltip,
  buildValueYAxis,
  createSmartChart,
  createVerticalAreaGradient,
  destroySmartChart,
  highlightDoughnutSlice,
  registerSmartCharts,
  SMART_CHART_PALETTE,
  SMART_DOMAIN_COLORS,
  smartCrosshairPlugin,
  smartLinePointStyle,
  smartReferenceLinePlugin,
  spotlightChartDataset,
  syncSmartChart
} from '../../../shared/utils/chart-theme';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import { MotionCountUpDirective, MotionSpotlightDirective } from '../../../shared/animations';

registerSmartCharts();

export interface BreakdownLegendItem {
  label: string;
  count: number;
  pct: number;
  color: string;
}

@Component({
  selector: 'app-dashboard-charts',
  standalone: true,
  imports: [CommonModule, RouterLink, SlidingTabsDirective, MotionSpotlightDirective, MotionCountUpDirective],
  templateUrl: './dashboard-charts.component.html',
  styleUrls: ['./dashboard-charts.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardChartsComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('velocityCanvas') velocityCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('breakdownCanvas') breakdownCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() trends: DashboardTrendSeries | null = null;
  @Input() breakdowns: DashboardBreakdowns | null = null;
  @Input() trendDays: 7 | 30 | 90 = 30;
  @Input() dateFilterLabel = 'All time';

  @Output() trendDaysChange = new EventEmitter<7 | 30 | 90>();

  readonly domainColors = SMART_DOMAIN_COLORS;
  readonly windowOptions: Array<7 | 30 | 90> = [7, 30, 90];
  visibleSeries = {
    maintenance: true,
    tasks: true
  };
  breakdownMode: 'tasks' | 'status' = 'tasks';
  legendItems: BreakdownLegendItem[] = [];
  breakdownTotal = 0;
  hoveredLegendIndex: number | null = null;

  private viewReady = false;
  private velocityChart: Chart | null = null;
  private breakdownChart: Chart | null = null;

  constructor(
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initVelocityChart();
    this.initBreakdownChart();
    this.renderVelocityChart();
    this.renderBreakdownChart();
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) return;
    if (changes['trends']) {
      this.renderVelocityChart();
    }
    if (changes['breakdowns']) {
      this.renderBreakdownChart();
    }
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    destroySmartChart(this.velocityChart);
    destroySmartChart(this.breakdownChart);
    this.velocityChart = null;
    this.breakdownChart = null;
  }

  selectWindow(days: 7 | 30 | 90): void {
    if (this.trendDays === days) return;
    this.trendDaysChange.emit(days);
  }

  toggleSeries(key: 'maintenance' | 'tasks'): void {
    const activeCount = Object.values(this.visibleSeries).filter(Boolean).length;
    if (this.visibleSeries[key] && activeCount === 1) return;
    this.visibleSeries = {
      ...this.visibleSeries,
      [key]: !this.visibleSeries[key]
    };
    if (this.velocityChart && this.velocityChart.data.datasets.length === 2) {
      this.velocityChart.setDatasetVisibility(0, this.visibleSeries.maintenance);
      this.velocityChart.setDatasetVisibility(1, this.visibleSeries.tasks);
      syncSmartChart(this.velocityChart, this.zone);
    } else {
      this.renderVelocityChart();
    }
  }

  setBreakdownMode(mode: 'tasks' | 'status'): void {
    if (this.breakdownMode === mode) return;
    this.breakdownMode = mode;
    this.hoveredLegendIndex = null;
    this.renderBreakdownChart();
  }

  onLegendHover(index: number | null): void {
    this.hoveredLegendIndex = index;
    highlightDoughnutSlice(this.breakdownChart, this.breakdownTotal > 0 ? index : null);
  }

  onSeriesHover(index: number | null): void {
    spotlightChartDataset(this.velocityChart, index, [
      this.domainColors.maintenance,
      this.domainColors.tasks
    ]);
  }

  get activeCenterItem(): BreakdownLegendItem | null {
    if (this.hoveredLegendIndex === null || !this.breakdownTotal) return null;
    return this.legendItems[this.hoveredLegendIndex] || null;
  }

  get hasGlobalDateFilter(): boolean {
    return !!this.dateFilterLabel && this.dateFilterLabel !== 'All time';
  }

  get totalVelocityEvents(): number {
    return (this.trends?.totals?.maintenance ?? 0) + (this.trends?.totals?.tasks ?? 0);
  }

  get maintSharePct(): number {
    const total = this.totalVelocityEvents;
    if (!total) return 50;
    return Math.round(((this.trends?.totals?.maintenance ?? 0) / total) * 100);
  }

  get tasksSharePct(): number {
    const total = this.totalVelocityEvents;
    if (!total) return 50;
    return Math.max(0, 100 - this.maintSharePct);
  }

  private initVelocityChart(): void {
    this.velocityChart = createSmartChart(this.velocityCanvas?.nativeElement, {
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
          x: buildCategoryXAxis(8),
          y: buildValueYAxis({ precision: 0 })
        },
        elements: {
          line: { tension: 0.35, borderWidth: 2 }
        }
      }
    }, this.zone);
  }

  private initBreakdownChart(): void {
    this.breakdownChart = createSmartChart(this.breakdownCanvas?.nativeElement, {
      type: 'doughnut',
      data: {
        labels: [],
        datasets: [{
          data: [],
          backgroundColor: [],
          borderWidth: 0,
          borderRadius: 4,
          spacing: 2,
          hoverOffset: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '76%',
        onHover: bindDoughnutBidirectionalHover(
          () => this.breakdownTotal > 0,
          (idx) => {
            if (this.hoveredLegendIndex !== idx) {
              this.hoveredLegendIndex = idx;
              this.cdr.markForCheck();
            }
          }
        ),
        plugins: {
          legend: { display: false },
          tooltip: buildSmartTooltip({
            label: ctx => {
              if (!this.breakdownTotal) return ' No records';
              const val = Number(ctx.raw) || 0;
              const pct = Math.round((val / this.breakdownTotal) * 100);
              return ` ${ctx.label}: ${val} (${pct}%)`;
            }
          })
        }
      }
    }, this.zone);
  }

  private formatShortDateLabel(isoDate: string): string {
    const d = new Date(`${isoDate}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return isoDate;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  private renderVelocityChart(): void {
    if (!this.velocityChart && this.viewReady && this.velocityCanvas?.nativeElement) {
      this.initVelocityChart();
    }
    if (!this.velocityChart) return;
    const dates = this.trends?.dates || [];
    const labels = dates.map(d => this.formatShortDateLabel(d));
    const showDots = dates.length <= 14;

    const seriesDefs: Array<{
      key: 'maintenance' | 'tasks';
      label: string;
      color: string;
      data: number[];
    }> = [
      {
        key: 'maintenance',
        label: 'Maintenance',
        color: SMART_DOMAIN_COLORS.maintenance,
        data: this.trends?.maintenance || []
      },
      {
        key: 'tasks',
        label: 'Tasks',
        color: SMART_DOMAIN_COLORS.tasks,
        data: this.trends?.tasks || []
      }
    ];

    const avgDaily = dates.length > 0
      ? this.totalVelocityEvents / dates.length
      : 0;
    const pluginsCfg = (this.velocityChart.options.plugins as any);
    pluginsCfg.smartReferenceLine = avgDaily >= 0.5
      ? { value: avgDaily, label: `AVG ${avgDaily.toFixed(1)}/d`, color: SMART_CHART_PALETTE.slate }
      : undefined;

    this.velocityChart.data.labels = labels;
    this.velocityChart.data.datasets = seriesDefs.map(s => ({
      label: s.label,
      data: s.data,
      borderColor: s.color,
      backgroundColor: createVerticalAreaGradient(s.color, 0.12, 0.0),
      fill: true,
      hidden: !this.visibleSeries[s.key],
      ...smartLinePointStyle(s.color, showDots)
    }));

    syncSmartChart(this.velocityChart, this.zone);
  }

  private renderBreakdownChart(): void {
    if (!this.breakdownChart && this.viewReady && this.breakdownCanvas?.nativeElement) {
      this.initBreakdownChart();
    }
    if (!this.breakdownChart) return;

    let rawItems: Array<{ label: string; count: number; color: string }> = [];

    if (this.breakdownMode === 'tasks') {
      const countsMap = new Map<string, number>();
      for (const b of this.breakdowns?.taskByInterval || []) {
        countsMap.set(String(b.label || 'ONCE'), Number(b.count) || 0);
      }
      const order = [
        { key: 'DAILY', label: 'Daily', color: SMART_CHART_PALETTE.blue },
        { key: 'WEEKLY', label: 'Weekly', color: '#475569' },
        { key: 'MONTHLY', label: 'Monthly', color: '#64748B' },
        { key: 'YEARLY', label: 'Yearly', color: '#94A3B8' },
        { key: 'ONCE', label: 'One-time', color: '#CBD5E1' }
      ];
      rawItems = order.map(o => ({
        label: o.label,
        count: countsMap.get(o.key) || 0,
        color: o.color
      }));
    } else {
      const maintMap = new Map<string, number>();
      for (const b of this.breakdowns?.maintByStatus || []) {
        maintMap.set(String(b.label), Number(b.count) || 0);
      }
      rawItems = [
        {
          label: 'Scheduled',
          count: maintMap.get('SCHEDULED') || 0,
          color: SMART_CHART_PALETTE.indigo
        },
        {
          label: 'In Progress',
          count: maintMap.get('IN_PROGRESS') || 0,
          color: SMART_CHART_PALETTE.sky
        },
        {
          label: 'Failed / Deferred',
          count: (maintMap.get('FAILED') || 0) + (maintMap.get('DEFERRED') || 0),
          color: SMART_CHART_PALETTE.rose
        },
        {
          label: 'Completed',
          count: maintMap.get('COMPLETED') || 0,
          color: SMART_CHART_PALETTE.emerald
        }
      ];
    }

    const total = rawItems.reduce((acc, item) => acc + item.count, 0);
    this.breakdownTotal = total;
    this.legendItems = rawItems.map(item => ({
      ...item,
      pct: total > 0 ? Math.round((item.count / total) * 100) : 0
    }));

    const hasValues = total > 0;
    const ds: any = this.breakdownChart.data.datasets[0];
    this.breakdownChart.data.labels = hasValues
      ? rawItems.map(i => i.label)
      : ['No data'];
    ds.data = hasValues ? rawItems.map(i => i.count) : [1];
    ds.backgroundColor = hasValues
      ? rawItems.map(i => i.color)
      : ['rgba(148, 163, 184, 0.22)'];
    ds.spacing = hasValues ? 2 : 0;
    ds.borderRadius = hasValues ? 4 : 0;

    highlightDoughnutSlice(this.breakdownChart, null);
    syncSmartChart(this.breakdownChart, this.zone);
    this.cdr.markForCheck();
  }
}
