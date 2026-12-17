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
import { Chart, ChartDataset, registerables } from 'chart.js';
import {
  AnalyticsStockByTypeRow,
  AnalyticsTaskCadenceRow,
  formatEnumLabel,
  formatShortDateLabel
} from '../../analytics-helpers';
import {
  applySmartChartDefaults,
  buildCategoryXAxis,
  buildSmartTooltip,
  buildValueYAxis,
  createVerticalAreaGradient,
  createVerticalBarGradient,
  hexToRgba,
  SMART_CHART_PALETTE,
  smartCrosshairPlugin,
  smartLinePointStyle
} from '../../../../shared/utils/chart-theme';

Chart.register(...registerables);
applySmartChartDefaults(Chart);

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
  imports: [CommonModule],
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

  constructor(private cdr: ChangeDetectorRef) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initCharts();
    this.renderAll();
    this.cdr.markForCheck();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) return;
    if (changes['stockFlow']) this.renderStock();
    if (changes['taskCadence']) this.renderTasks();
    if (changes['shiftCoverage']) this.renderShifts();
  }

  ngOnDestroy(): void {
    this.stockChart?.destroy();
    this.taskChart?.destroy();
    this.shiftChart?.destroy();
  }

  toggleStockSeries(key: 'in' | 'out'): void {
    const activeCount = Object.values(this.visibleStock).filter(Boolean).length;
    if (this.visibleStock[key] && activeCount === 1) return;
    this.visibleStock = { ...this.visibleStock, [key]: !this.visibleStock[key] };
    this.renderStock();
  }

  toggleTaskSeries(key: 'completed' | 'pending'): void {
    const activeCount = Object.values(this.visibleTasks).filter(Boolean).length;
    if (this.visibleTasks[key] && activeCount === 1) return;
    this.visibleTasks = { ...this.visibleTasks, [key]: !this.visibleTasks[key] };
    this.renderTasks();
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
    if (!sc?.dates?.length || !sc?.series?.length) return false;
    return sc.series.some(s => s.data.some(v => v > 0)) || sc.absences.some(v => v > 0);
  }

  label(val?: string | null): string {
    return formatEnumLabel(val);
  }

  private initCharts(): void {
    const stCtx = this.stockCanvas?.nativeElement?.getContext('2d');
    if (stCtx) {
      this.stockChart = new Chart(stCtx, {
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
      });
    }

    const tkCtx = this.taskCanvas?.nativeElement?.getContext('2d');
    if (tkCtx) {
      this.taskChart = new Chart(tkCtx, {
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
      });
    }

    const shCtx = this.shiftCanvas?.nativeElement?.getContext('2d');
    if (shCtx) {
      this.shiftChart = new Chart(shCtx, {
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
      });
    }
  }

  private renderAll(): void {
    this.renderStock();
    this.renderTasks();
    this.renderShifts();
  }

  private renderStock(): void {
    if (!this.stockChart) return;
    const sf = this.stockFlow;
    const dates = sf?.dates || [];
    const showDots = dates.length <= 14;
    const datasets: ChartDataset<any>[] = [];

    if (this.visibleStock.in) {
      datasets.push({
        label: 'Stock IN (Units)',
        data: sf?.in || [],
        borderColor: SMART_CHART_PALETTE.emerald,
        backgroundColor: createVerticalAreaGradient(SMART_CHART_PALETTE.emerald, 0.25, 0.0),
        fill: true,
        ...smartLinePointStyle(SMART_CHART_PALETTE.emerald, showDots)
      });
    }

    if (this.visibleStock.out) {
      datasets.push({
        label: 'Stock OUT (Units)',
        data: sf?.out || [],
        borderColor: SMART_CHART_PALETTE.rose,
        backgroundColor: createVerticalAreaGradient(SMART_CHART_PALETTE.rose, 0.22, 0.0),
        fill: true,
        ...smartLinePointStyle(SMART_CHART_PALETTE.rose, showDots)
      });
    }

    this.stockChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.stockChart.data.datasets = datasets;
    this.stockChart.update();
  }

  private renderTasks(): void {
    if (!this.taskChart) return;
    const rows = this.taskCadence || [];
    const datasets: ChartDataset<any>[] = [];

    if (this.visibleTasks.completed) {
      datasets.push({
        label: 'Completed',
        data: rows.map(r => r.completed),
        backgroundColor: createVerticalBarGradient(SMART_CHART_PALETTE.emerald, SMART_CHART_PALETTE.emeraldLight),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 26,
        categoryPercentage: 0.62,
        barPercentage: 0.76
      });
    }

    if (this.visibleTasks.pending) {
      datasets.push({
        label: 'Open / Pending',
        data: rows.map(r => r.pending),
        backgroundColor: createVerticalBarGradient(SMART_CHART_PALETTE.amber, SMART_CHART_PALETTE.amberLight),
        borderWidth: 0,
        borderRadius: 10,
        borderSkipped: false,
        maxBarThickness: 26,
        categoryPercentage: 0.62,
        barPercentage: 0.76
      });
    }

    this.taskChart.data.labels = rows.map(r => r.label);
    this.taskChart.data.datasets = datasets;
    this.taskChart.update();
  }

  private renderShifts(): void {
    if (!this.shiftChart) return;
    const sc = this.shiftCoverage;
    const dates = sc?.dates || [];
    const showDots = dates.length <= 14;
    const datasets: ChartDataset<any>[] = [];

    for (const s of sc?.series || []) {
      const key = `shift:${s.name}`;
      if (this.hiddenShiftKeys[key]) continue;
      const baseColor = s.color || SMART_CHART_PALETTE.blue;
      datasets.push({
        type: 'bar' as const,
        label: `${s.name} Staff`,
        data: s.data,
        backgroundColor: hexToRgba(baseColor, 0.85),
        hoverBackgroundColor: baseColor,
        borderWidth: 0,
        borderRadius: 6,
        maxBarThickness: 26,
        stack: 'staff',
        order: 1
      });
    }

    if (!this.hiddenShiftKeys['absences']) {
      datasets.push({
        type: 'line' as const,
        label: 'Absences',
        data: sc?.absences || [],
        borderColor: SMART_CHART_PALETTE.rose,
        backgroundColor: SMART_CHART_PALETTE.rose,
        borderWidth: 2.5,
        fill: false,
        tension: 0.32,
        ...smartLinePointStyle(SMART_CHART_PALETTE.rose, showDots),
        order: 0
      });
    }

    this.shiftChart.data.labels = dates.map(d => formatShortDateLabel(d, 'day'));
    this.shiftChart.data.datasets = datasets;
    this.shiftChart.update();
  }
}
