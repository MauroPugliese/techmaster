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
import { Chart, ChartDataset } from 'chart.js';
import {
  AnalyticsStockByTypeRow,
  AnalyticsTaskCadenceRow,
  formatEnumLabel,
  formatShortDateLabel
} from '../../analytics-helpers';
import {
  buildCategoryXAxis,
  buildSmartTooltip,
  buildValueYAxis,
  createSmartChart,
  createVerticalAreaGradient,
  createVerticalBarGradient,
  destroySmartChart,
  hexToRgba,
  registerSmartCharts,
  SMART_CHART_PALETTE,
  SMART_DOMAIN_COLORS,
  smartCrosshairPlugin,
  smartLinePointStyle,
  syncSmartChart
} from '../../../../shared/utils/chart-theme';

registerSmartCharts();

export interface ShiftPillItem {
  key: string;
  label: string;
  color: string;
  total: number;
  visible: boolean;
}

@Component({
  selector: 'app-workforce-warehouse-analytics',
  standalone: true,
  imports: [CommonModule, MotionSpotlightDirective],
  templateUrl: './workforce-warehouse-analytics.component.html',
  styleUrls: ['./workforce-warehouse-analytics.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class WorkforceWarehouseAnalyticsComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('stockCanvas') stockCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('taskCanvas') taskCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('shiftCanvas') shiftCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() stockFlow: { dates: string[]; in: number[]; out: number[] } | null = null;
  @Input() stockByType: AnalyticsStockByTypeRow[] = [];
  @Input() taskCadence: AnalyticsTaskCadenceRow[] = [];
  @Input() shiftCoverage: {
    dates: string[];
    series: Array<{ name: string; color: string; data: number[] }>;
    absences: number[];
  } | null = null;
  @Input() loading = false;

  readonly domainColors = SMART_DOMAIN_COLORS;
  visibleStock = {
    in: true,
    out: true
  };

  visibleTasks = {
    completed: true,
    pending: true
  };

  hiddenShiftKeys: Record<string, boolean> = {};

  private viewReady = false;
  private stockChart: Chart | null = null;
  private taskChart: Chart | null = null;
  private shiftChart: Chart | null = null;

  constructor(
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initCharts();
    this.renderAll();
    requestAnimationFrame(() => {
      if (!this.stockChart || !this.taskChart || !this.shiftChart) {
        this.initCharts();
        this.renderAll();
      }
    });
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) return;
    const finishedLoading = changes['loading'] && !this.loading;
    if (finishedLoading || changes['stockFlow']) this.renderStock();
    if (finishedLoading || changes['taskCadence']) this.renderTasks();
    if (finishedLoading || changes['shiftCoverage']) this.renderShifts();
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    destroySmartChart(this.stockChart);
    destroySmartChart(this.taskChart);
    destroySmartChart(this.shiftChart);
    this.stockChart = null;
    this.taskChart = null;
    this.shiftChart = null;
  }

  toggleStockSeries(key: 'in' | 'out'): void {
    const activeCount = Object.values(this.visibleStock).filter(Boolean).length;
    if (this.visibleStock[key] && activeCount === 1) return;
    this.visibleStock = { ...this.visibleStock, [key]: !this.visibleStock[key] };
    if (this.stockChart && this.stockChart.data.datasets.length === 2) {
      this.stockChart.setDatasetVisibility(0, this.visibleStock.in);
      this.stockChart.setDatasetVisibility(1, this.visibleStock.out);
      syncSmartChart(this.stockChart, this.zone);
    } else {
      this.renderStock();
    }
  }

  toggleTaskSeries(key: 'completed' | 'pending'): void {
    const activeCount = Object.values(this.visibleTasks).filter(Boolean).length;
    if (this.visibleTasks[key] && activeCount === 1) return;
    this.visibleTasks = { ...this.visibleTasks, [key]: !this.visibleTasks[key] };
    if (this.taskChart && this.taskChart.data.datasets.length === 2) {
      this.taskChart.setDatasetVisibility(0, this.visibleTasks.completed);
      this.taskChart.setDatasetVisibility(1, this.visibleTasks.pending);
      syncSmartChart(this.taskChart, this.zone);
    } else {
      this.renderTasks();
    }
  }

  toggleShiftSeries(key: string): void {
    const items = this.shiftPillItems;
    const visibleCount = items.filter(i => i.visible).length;
    const isCurrentlyVisible = !this.hiddenShiftKeys[key];
    if (isCurrentlyVisible && visibleCount <= 1) return;

    this.hiddenShiftKeys = {
      ...this.hiddenShiftKeys,
      [key]: isCurrentlyVisible
    };
    if (this.shiftChart && this.shiftChart.data.datasets.length) {
      const targetLabel = key === 'absences' ? 'Absences' : `${key.slice(6)} Staff`;
      const idx = this.shiftChart.data.datasets.findIndex(d => d.label === targetLabel);
      if (idx >= 0) {
        this.shiftChart.setDatasetVisibility(idx, !isCurrentlyVisible);
        syncSmartChart(this.shiftChart, this.zone);
        return;
      }
    }
    this.renderShifts();
  }

  get stockInTotal(): number {
    return (this.stockFlow?.in || []).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  get stockOutTotal(): number {
    return (this.stockFlow?.out || []).reduce((s, v) => s + (Number(v) || 0), 0);
  }

  get stockNetFlow(): number {
    return this.stockInTotal - this.stockOutTotal;
  }

  get stockInSharePct(): number {
    const sum = this.stockInTotal + this.stockOutTotal;
    if (!sum) return 50;
    return Math.round((this.stockInTotal / sum) * 100);
  }

  get stockOutSharePct(): number {
    const sum = this.stockInTotal + this.stockOutTotal;
    if (!sum) return 50;
    return Math.max(0, 100 - this.stockInSharePct);
  }

  get totalTasksCompleted(): number {
    return (this.taskCadence || []).reduce((s, r) => s + (Number(r.completed) || 0), 0);
  }

  get totalTasksPending(): number {
    return (this.taskCadence || []).reduce((s, r) => s + (Number(r.pending) || 0), 0);
  }

  get overallTaskCompletionPct(): number {
    const sum = this.totalTasksCompleted + this.totalTasksPending;
    if (!sum) return 0;
    return Math.round((this.totalTasksCompleted / sum) * 100);
  }

  get shiftPillItems(): ShiftPillItem[] {
    const sc = this.shiftCoverage;
    if (!sc) return [];
    const items: ShiftPillItem[] = (sc.series || []).map(s => {
      const key = `shift:${s.name}`;
      return {
        key,
        label: `${s.name} Staff`,
        color: s.color || SMART_CHART_PALETTE.blue,
        total: (s.data || []).reduce((acc, v) => acc + (Number(v) || 0), 0),
        visible: !this.hiddenShiftKeys[key]
      };
    });
    const absKey = 'absences';
    items.push({
      key: absKey,
      label: 'Absences',
      color: SMART_CHART_PALETTE.rose,
      total: (sc.absences || []).reduce((acc, v) => acc + (Number(v) || 0), 0),
      visible: !this.hiddenShiftKeys[absKey]
    });
    return items;
  }

  get hasStockData(): boolean {
    const sf = this.stockFlow;
    if (!sf?.dates?.length) return false;
    return [...sf.in, ...sf.out].some(v => v > 0);
  }

  get hasTaskData(): boolean {
    return (this.taskCadence || []).some(r => r.completed > 0 || r.pending > 0);
  }

  get hasShiftData(): boolean {
    const sc = this.shiftCoverage;
    if (!sc?.dates?.length) return false;
    return (sc.series || []).some(s => (s.data || []).some(v => v > 0))
      || (sc.absences || []).some(v => v > 0);
  }

  label(val?: string | null): string {
    return formatEnumLabel(val);
  }

  private initCharts(): void {
    if (!this.stockChart && this.stockCanvas?.nativeElement) {
      this.stockChart = createSmartChart(this.stockCanvas.nativeElement, {
        type: 'line',
        data: { labels: [], datasets: [] },
        plugins: [smartCrosshairPlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip()
          },
          scales: {
            x: buildCategoryXAxis(9),
            y: buildValueYAxis({ precision: 0 })
          },
          elements: { line: { tension: 0.4, borderWidth: 2.5 } }
        }
      }, this.zone);
    }

    if (!this.taskChart && this.taskCanvas?.nativeElement) {
      this.taskChart = createSmartChart(this.taskCanvas.nativeElement, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip({
              afterBody: items => {
                const idx = items[0]?.dataIndex;
                const row = idx !== undefined ? this.taskCadence?.[idx] : undefined;
                if (!row) return [];
                return [`Completion rate: ${row.completion_rate}%`];
              }
            })
          },
          scales: {
            x: buildCategoryXAxis(8),
            y: buildValueYAxis({ precision: 0 })
          }
        }
      }, this.zone);
    }

    if (!this.shiftChart && this.shiftCanvas?.nativeElement) {
      this.shiftChart = createSmartChart(this.shiftCanvas.nativeElement, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        plugins: [smartCrosshairPlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip()
          },
          scales: {
            x: buildCategoryXAxis(12, true),
            y: buildValueYAxis({ stacked: true, precision: 0 })
          }
        }
      }, this.zone);
    }
  }

  private renderAll(): void {
    this.renderStock();
    this.renderTasks();
    this.renderShifts();
  }

  private renderStock(): void {
    if (!this.stockChart && this.viewReady && this.stockCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.stockChart) return;
    const sf = this.stockFlow;
    const dates = sf?.dates || [];
    const showDots = dates.length <= 14;
    const singlePoint = dates.length === 1;
    this.stockChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.stockChart.data.datasets = [
      {
        label: 'Stock IN (Units)',
        data: sf?.in || [],
        borderColor: SMART_DOMAIN_COLORS.stockIn,
        backgroundColor: createVerticalAreaGradient(SMART_DOMAIN_COLORS.stockIn, 0.14, 0.0),
        fill: true,
        hidden: !this.visibleStock.in,
        ...smartLinePointStyle(SMART_DOMAIN_COLORS.stockIn, showDots),
        ...(singlePoint ? { pointRadius: 4 } : {})
      },
      {
        label: 'Stock OUT (Units)',
        data: sf?.out || [],
        borderColor: SMART_DOMAIN_COLORS.stockOut,
        backgroundColor: createVerticalAreaGradient(SMART_DOMAIN_COLORS.stockOut, 0.14, 0.0),
        fill: true,
        hidden: !this.visibleStock.out,
        ...smartLinePointStyle(SMART_DOMAIN_COLORS.stockOut, showDots),
        ...(singlePoint ? { pointRadius: 4 } : {})
      }
    ];
    syncSmartChart(this.stockChart, this.zone);
  }

  private renderTasks(): void {
    if (!this.taskChart && this.viewReady && this.taskCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.taskChart) return;
    const rows = this.taskCadence || [];
    this.taskChart.data.labels = rows.map(r => r.label);
    this.taskChart.data.datasets = [
      {
        label: 'Completed',
        data: rows.map(r => r.completed),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.completed, SMART_CHART_PALETTE.emeraldLight),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 26,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleTasks.completed
      },
      {
        label: 'Open / Pending',
        data: rows.map(r => r.pending),
        backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.pending, SMART_CHART_PALETTE.amberLight),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 26,
        categoryPercentage: 0.62,
        barPercentage: 0.76,
        hidden: !this.visibleTasks.pending
      }
    ];
    syncSmartChart(this.taskChart, this.zone);
  }

  private renderShifts(): void {
    if (!this.shiftChart && this.viewReady && this.shiftCanvas?.nativeElement) {
      this.initCharts();
    }
    if (!this.shiftChart) return;
    const sc = this.shiftCoverage;
    const dates = sc?.dates || [];
    const showDots = dates.length <= 14;
    const datasets: ChartDataset<any>[] = [];

    for (const s of sc?.series || []) {
      const key = `shift:${s.name}`;
      const baseColor = s.color || SMART_CHART_PALETTE.blue;
      datasets.push({
        type: 'bar' as const,
        label: `${s.name} Staff`,
        data: s.data,
        backgroundColor: hexToRgba(baseColor, 0.85),
        hoverBackgroundColor: baseColor,
        borderWidth: 0,
        borderRadius: 6,
        maxBarThickness: 22,
        stack: 'staff',
        order: 1,
        hidden: !!this.hiddenShiftKeys[key]
      });
    }

    datasets.push({
      type: 'line' as const,
      label: 'Absences',
      data: sc?.absences || [],
      borderColor: SMART_CHART_PALETTE.rose,
      backgroundColor: SMART_CHART_PALETTE.rose,
      borderWidth: 2.5,
      fill: false,
      tension: 0.32,
      stack: 'absences',
      ...smartLinePointStyle(SMART_CHART_PALETTE.rose, showDots),
      order: 0,
      hidden: !!this.hiddenShiftKeys['absences']
    });

    this.shiftChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.shiftChart.data.datasets = datasets;
    syncSmartChart(this.shiftChart, this.zone);
  }
}
