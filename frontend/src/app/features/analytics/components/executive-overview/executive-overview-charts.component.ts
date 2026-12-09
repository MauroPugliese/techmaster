import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Chart, registerables } from 'chart.js';
import {
  AnalyticsStatusBucket,
  TestingHoursKindRow,
  formatEnumLabel,
  formatShortDateLabel
} from '../../analytics-helpers';
import {
  applySmartChartDefaults,
  SMART_CHART_FONT_FAMILY,
  SMART_CHART_GRID_COLOR,
  SMART_CHART_TEXT_COLOR
} from '../../../../shared/utils/chart-theme';

Chart.register(...registerables);
applySmartChartDefaults(Chart);

export interface StatusLegendRow {
  label: string;
  count: number;
  pct: number;
  color: string;
}

@Component({
  selector: 'app-executive-overview-charts',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './executive-overview-charts.component.html',
  styleUrls: ['./executive-overview-charts.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExecutiveOverviewChartsComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('velocityCanvas') velocityCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('opsTypeCanvas') opsTypeCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('statusCanvas') statusCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() activityTrend: { dates: string[]; operations: number[]; testSessions?: number[]; testingHours?: number[]; maintenance: number[]; tasks: number[] } | null = null;
  @Input() testingHoursByKind: TestingHoursKindRow[] = [];
  @Input() shiftUsageBreakdown: AnalyticsStatusBucket[] = [];
  @Input() loading = false;

  statusLegend: StatusLegendRow[] = [];
  statusTotal = 0;

  private viewReady = false;
  private velocityChart: Chart | null = null;
  private opsTypeChart: Chart | null = null;
  private statusChart: Chart | null = null;

  constructor(private cdr: ChangeDetectorRef) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.computeStatusLegend();
    this.initCharts();
    this.renderAll();
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['shiftUsageBreakdown']) {
      this.computeStatusLegend();
    }
    if (!this.viewReady) return;
    if (changes['activityTrend']) this.renderVelocity();
    if (changes['testingHoursByKind']) this.renderKindHours();
    if (changes['shiftUsageBreakdown']) this.renderStatusDonut();
  }

  private computeStatusLegend(): void {
    const statusColorMap: Record<string, { label: string; color: string }> = {
      IN_USE: { label: 'In Use', color: '#0288D1' },
      READY:  { label: 'Ready',  color: '#10B981' },
      NA:     { label: 'NA / Offline', color: '#DC2626' }
    };

    const rows = (this.shiftUsageBreakdown || []).filter(r => Number(r.count) > 0);
    const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
    this.statusTotal = total;
    this.statusLegend = rows.map(r => ({
      label: statusColorMap[r.status]?.label || formatEnumLabel(r.status),
      count: Number(r.count) || 0,
      pct: total > 0 ? Math.round(((Number(r.count) || 0) / total) * 100) : 0,
      color: statusColorMap[r.status]?.color || '#94A3B8'
    }));
  }

  ngOnDestroy(): void {
    this.velocityChart?.destroy();
    this.opsTypeChart?.destroy();
    this.statusChart?.destroy();
  }

  get hasVelocityData(): boolean {
    const t = this.activityTrend;
    if (!t?.dates?.length) return false;
    const sess = t.testSessions || t.operations || [];
    return [...sess, ...t.maintenance, ...t.tasks].some(v => v > 0);
  }

  get hasKindData(): boolean {
    return (this.testingHoursByKind || []).some(r => Number(r.scheduledHours) > 0 || Number(r.actualHours) > 0);
  }

  get hasStatusData(): boolean {
    return (this.shiftUsageBreakdown || []).some(r => Number(r.count) > 0);
  }

  private initCharts(): void {
    const tickFont = { family: SMART_CHART_FONT_FAMILY, size: 11 };

    const velCtx = this.velocityCanvas?.nativeElement?.getContext('2d');
    if (velCtx) {
      this.velocityChart = new Chart(velCtx, {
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
            y: { beginAtZero: true, grid: { color: SMART_CHART_GRID_COLOR }, ticks: { precision: 0, font: tickFont } }
          },
          elements: { line: { tension: 0.35, borderWidth: 2.2 } }
        }
      });
    }

    const typeCtx = this.opsTypeCanvas?.nativeElement?.getContext('2d');
    if (typeCtx) {
      this.opsTypeChart = new Chart(typeCtx, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'top', labels: { usePointStyle: true, padding: 12, font: tickFont } },
            tooltip: { backgroundColor: '#0A1628', padding: 10, cornerRadius: 8 }
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: tickFont } },
            y: { beginAtZero: true, grid: { color: SMART_CHART_GRID_COLOR }, ticks: { precision: 0, font: tickFont } }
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
          cutout: '72%',
          plugins: {
            legend: { display: false },
            tooltip: { backgroundColor: '#0A1628', padding: 10, cornerRadius: 8 }
          }
        }
      });
    }
  }

  private renderAll(): void {
    this.renderVelocity();
    this.renderKindHours();
    this.renderStatusDonut();
  }

  private renderVelocity(): void {
    if (!this.velocityChart) return;
    const t = this.activityTrend;
    const dates = t?.dates || [];
    const pointR = dates.length > 35 ? 0 : 2.5;
    const sessions = t?.testSessions ?? t?.operations ?? [];

    this.velocityChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.velocityChart.data.datasets = [
      {
        label: 'Test Sessions',
        data: sessions,
        borderColor: '#1565C0',
        backgroundColor: 'rgba(21, 101, 192, 0.10)',
        fill: true,
        pointRadius: pointR,
        pointHoverRadius: 5
      },
      {
        label: 'Maintenance',
        data: t?.maintenance || [],
        borderColor: '#D97706',
        backgroundColor: 'rgba(217, 119, 6, 0.08)',
        fill: true,
        pointRadius: pointR,
        pointHoverRadius: 5
      },
      {
        label: 'Tasks',
        data: t?.tasks || [],
        borderColor: '#7C3AED',
        backgroundColor: 'rgba(124, 58, 237, 0.08)',
        fill: true,
        pointRadius: pointR,
        pointHoverRadius: 5
      }
    ];
    this.velocityChart.update('none');
  }

  private renderKindHours(): void {
    if (!this.opsTypeChart) return;
    const rows = this.testingHoursByKind || [];

    this.opsTypeChart.data.labels = rows.map(r => r.label);
    this.opsTypeChart.data.datasets = [
      {
        label: 'Scheduled Hours',
        data: rows.map(r => Number(r.scheduledHours) || 0),
        backgroundColor: '#93C5FD',
        borderColor: '#3B82F6',
        borderWidth: 1.5,
        borderRadius: 6
      },
      {
        label: 'Actual Testing Hours',
        data: rows.map(r => Number(r.actualHours) || 0),
        backgroundColor: '#0288D1',
        borderColor: '#0369A1',
        borderWidth: 1.5,
        borderRadius: 6
      }
    ];
    this.opsTypeChart.update('none');
  }

  private renderStatusDonut(): void {
    if (!this.statusChart) return;
    const total = this.statusTotal;

    this.statusChart.data.labels = total > 0 ? this.statusLegend.map(i => i.label) : ['No data'];
    this.statusChart.data.datasets[0].data = total > 0 ? this.statusLegend.map(i => i.count) : [1];
    this.statusChart.data.datasets[0].backgroundColor = total > 0 ? this.statusLegend.map(i => i.color) : ['#E2E8F0'];
    this.statusChart.update('none');
  }
}
