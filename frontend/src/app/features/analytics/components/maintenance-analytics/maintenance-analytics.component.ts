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
import { Subject } from 'rxjs';
import { skip, takeUntil } from 'rxjs/operators';
import { Chart, ChartDataset } from 'chart.js';
import { UiCustomizationService, UiSectionPreferences } from '../../../../core/services/ui-customization.service';
import { currencyChanges$, currencySymbol } from '../../../../shared/utils/currency.util';
import {
  AnalyticsMaintSummaryRow,
  AnalyticsTopAsset,
  formatCurrency,
  formatDowntimeHours,
  formatEnumLabel
} from '../../analytics-helpers';
import {
  buildCategoryXAxis,
  buildHorizontalXAxis,
  buildHorizontalYAxis,
  buildSmartTooltip,
  buildValueYAxis,
  createSmartChart,
  createSpotlightHorizontalGradient,
  createVerticalBarGradient,
  destroySmartChart,
  registerSmartCharts,
  SMART_DOMAIN_COLORS,
  smartBarEndLabelPlugin,
  smartBarTrackPlugin,
  smartCrosshairPlugin,
  smartLinePointStyle,
  syncSmartChart
} from '../../../../shared/utils/chart-theme';

registerSmartCharts();

type MaintSortCol = 'type' | 'count' | 'avg_downtime' | 'total_cost' | 'completion_rate';

@Component({
  selector: 'app-maintenance-analytics',
  standalone: true,
  imports: [CommonModule, MotionSpotlightDirective],
  templateUrl: './maintenance-analytics.component.html',
  styleUrls: ['./maintenance-analytics.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MaintenanceAnalyticsComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('costDowntimeCanvas') costDowntimeCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('topAssetsCanvas') topAssetsCanvas?: ElementRef<HTMLCanvasElement>;

  @Input() maintSummary: AnalyticsMaintSummaryRow[] = [];
  @Input() topAssets: AnalyticsTopAsset[] = [];
  @Input() uiPrefs: UiSectionPreferences | null = null;
  @Input() loading = false;

  readonly domainColors = SMART_DOMAIN_COLORS;
  sortBy: MaintSortCol = 'total_cost';
  sortDir: 'ASC' | 'DESC' = 'DESC';

  visibleCostSeries = {
    spend: true,
    downtime: true
  };

  private readonly destroy$ = new Subject<void>();
  private viewReady = false;
  private costChart: Chart | null = null;
  private assetsChart: Chart | null = null;

  constructor(
    private uiCustomization: UiCustomizationService,
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.initCharts();
    this.renderCharts();
    requestAnimationFrame(() => {
      if (!this.costChart || !this.assetsChart) {
        this.initCharts();
        this.renderCharts();
      }
    });
    this.cdr.markForCheck();

    currencyChanges$.pipe(skip(1), takeUntil(this.destroy$)).subscribe(() => {
      this.rebuildChartsForCurrency();
      this.cdr.markForCheck();
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) return;
    const finishedLoading = changes['loading'] && !this.loading;
    if (finishedLoading || changes['maintSummary'] || changes['topAssets']) {
      this.renderCharts();
    }
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    destroySmartChart(this.costChart);
    destroySmartChart(this.assetsChart);
    this.costChart = null;
    this.assetsChart = null;
  }

  toggleCostSeries(key: 'spend' | 'downtime'): void {
    const activeCount = Object.values(this.visibleCostSeries).filter(Boolean).length;
    if (this.visibleCostSeries[key] && activeCount === 1) return;
    this.visibleCostSeries = { ...this.visibleCostSeries, [key]: !this.visibleCostSeries[key] };
    if (this.costChart && this.costChart.data.datasets.length === 2) {
      this.costChart.setDatasetVisibility(0, this.visibleCostSeries.spend);
      this.costChart.setDatasetVisibility(1, this.visibleCostSeries.downtime);
      syncSmartChart(this.costChart, this.zone);
    } else {
      this.renderCharts();
    }
  }

  private rebuildChartsForCurrency(): void {
    destroySmartChart(this.costChart);
    destroySmartChart(this.assetsChart);
    this.costChart = null;
    this.assetsChart = null;
    this.initCharts();
    this.renderCharts();
  }

  get hasSummaryData(): boolean {
    return (this.maintSummary || []).length > 0;
  }

  get topAssetsMetric(): 'cost' | 'downtime' | 'records' {
    if ((this.topAssets || []).some(a => Number(a.total_cost) > 0)) return 'cost';
    if ((this.topAssets || []).some(a => Number(a.total_downtime) > 0)) return 'downtime';
    return 'records';
  }

  get hasAssetsData(): boolean {
    return (this.topAssets || []).some(a => Number(a.total_cost) > 0 || Number(a.total_downtime) > 0 || Number(a.records_count) > 0);
  }

  get topAssetsCanvasMinHeight(): number {
    return Math.max(220, (this.topAssets?.length || 0) * 36);
  }

  get sortedSummary(): AnalyticsMaintSummaryRow[] {
    const dir = this.sortDir === 'ASC' ? 1 : -1;
    return [...(this.maintSummary || [])].sort((a, b) => {
      if (this.sortBy === 'type') {
        return a.type.localeCompare(b.type) * dir;
      }
      return ((Number(a[this.sortBy]) || 0) - (Number(b[this.sortBy]) || 0)) * dir;
    });
  }

  get totalRecords(): number {
    return (this.maintSummary || []).reduce((s, r) => s + (Number(r.count) || 0), 0);
  }

  get totalCost(): number {
    return (this.maintSummary || []).reduce((s, r) => s + (Number(r.total_cost) || 0), 0);
  }

  get overallAvgDowntimeHours(): number {
    const total = this.totalRecords;
    if (!total) return 0;
    const totalDown = (this.maintSummary || []).reduce((s, r) => s + (Number(r.total_downtime) || 0), 0);
    return totalDown / total;
  }

  get overallCompletionRate(): number {
    const total = this.totalRecords;
    if (!total) return 0;
    const done = (this.maintSummary || []).reduce((s, r) => s + (Number(r.completed_count) || 0), 0);
    return Math.round((done / total) * 100);
  }

  toggleSort(col: MaintSortCol): void {
    if (this.sortBy === col) {
      this.sortDir = this.sortDir === 'ASC' ? 'DESC' : 'ASC';
    } else {
      this.sortBy = col;
      this.sortDir = col === 'type' ? 'ASC' : 'DESC';
    }
  }

  sortIcon(col: MaintSortCol): string {
    if (this.sortBy !== col) return 'unfold_more';
    return this.sortDir === 'ASC' ? 'arrow_upward' : 'arrow_downward';
  }

  money(val?: number | null): string {
    return formatCurrency(val);
  }

  downtimeLabel(hours?: number | null): string {
    return formatDowntimeHours(hours);
  }

  enumLabel(val?: string | null): string {
    return formatEnumLabel(val);
  }

  showTableField(key: string): boolean {
    return this.uiCustomization.isVisible(this.uiPrefs, 'table', key, true);
  }

  fieldLabel(key: string, fallback: string): string {
    return this.uiCustomization.getLabel(this.uiPrefs, 'table', key, fallback);
  }

  private initCharts(): void {
    if (!this.costChart && this.costDowntimeCanvas?.nativeElement) {
      this.costChart = createSmartChart(this.costDowntimeCanvas.nativeElement, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        plugins: [smartCrosshairPlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: buildSmartTooltip({
              label: ctx => {
                if (ctx.dataset.yAxisID === 'y') return ` Spend: ${formatCurrency(Number(ctx.raw))}`;
                return ` Avg Downtime: ${formatDowntimeHours(Number(ctx.raw))}`;
              }
            })
          },
          scales: {
            x: buildCategoryXAxis(8),
            y: buildValueYAxis({
              position: 'left',
              tickCallback: v => `${currencySymbol()}${v}`
            }),
            y1: buildValueYAxis({
              position: 'right',
              drawGrid: false,
              tickCallback: v => formatDowntimeHours(Number(v))
            })
          }
        }
      }, this.zone);
    }

    if (!this.assetsChart && this.topAssetsCanvas?.nativeElement) {
      this.assetsChart = createSmartChart(this.topAssetsCanvas.nativeElement, {
        type: 'bar',
        data: { labels: [], datasets: [] },
        plugins: [smartBarTrackPlugin, smartBarEndLabelPlugin],
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            smartBarEndLabel: {
              formatter: (val: number) => formatCurrency(val)
            },
            tooltip: buildSmartTooltip({
              label: ctx => {
                const asset = this.topAssets?.[ctx.dataIndex];
                if (!asset) return ` ${formatCurrency(Number(ctx.raw))}`;
                return ` ${formatCurrency(asset.total_cost)} · ${formatDowntimeHours(asset.total_downtime)} down (${asset.records_count} WO)`;
              }
            })
          } as any,
          scales: {
            x: buildHorizontalXAxis(v => `${currencySymbol()}${v}`),
            y: {
              ...buildHorizontalYAxis(),
              ticks: {
                ...(buildHorizontalYAxis() as any).ticks,
                callback: function (value: any) {
                  const lbl = String((this as any).getLabelForValue ? (this as any).getLabelForValue(value) : value);
                  if (typeof window !== 'undefined' && window.innerWidth <= 640 && lbl.length > 16) {
                    return lbl.slice(0, 15).trimEnd() + '…';
                  }
                  return lbl;
                }
              }
            }
          }
        }
      }, this.zone);
    }
  }

  private renderCharts(): void {
    if (this.viewReady && ((!this.costChart && this.costDowntimeCanvas?.nativeElement) || (!this.assetsChart && this.topAssetsCanvas?.nativeElement))) {
      this.initCharts();
    }
    const rows = this.maintSummary || [];
    if (this.costChart) {
      const datasets: ChartDataset<any>[] = [
        {
          type: 'bar' as const,
          label: `Total Cost (${currencySymbol()})`,
          data: rows.map(r => r.total_cost),
          backgroundColor: createVerticalBarGradient(SMART_DOMAIN_COLORS.testing, SMART_DOMAIN_COLORS.scheduled),
          borderWidth: 0,
          borderRadius: 10,
          borderSkipped: false,
          maxBarThickness: 34,
          yAxisID: 'y',
          order: 1,
          hidden: !this.visibleCostSeries.spend
        },
        {
          type: 'line' as const,
          label: 'Weighted Avg Downtime',
          data: rows.map(r => r.avg_downtime),
          borderColor: SMART_DOMAIN_COLORS.maintenance,
          backgroundColor: SMART_DOMAIN_COLORS.maintenance,
          borderWidth: 2.75,
          tension: 0.35,
          fill: false,
          ...smartLinePointStyle(SMART_DOMAIN_COLORS.maintenance, true),
          pointRadius: 4,
          pointHoverRadius: 7,
          yAxisID: 'y1',
          order: 0,
          hidden: !this.visibleCostSeries.downtime
        }
      ];

      this.costChart.data.labels = rows.map(r => formatEnumLabel(r.type));
      this.costChart.data.datasets = datasets;
      syncSmartChart(this.costChart, this.zone);
    }

    if (this.assetsChart) {
      const assets = this.topAssets || [];
      const metric = this.topAssetsMetric;
      const metricLabel = metric === 'cost'
        ? 'Maintenance Spend'
        : (metric === 'downtime' ? 'Maintenance Downtime' : 'Work Orders');
      const metricData = assets.map(a =>
        metric === 'cost'
          ? (Number(a.total_cost) || 0)
          : (metric === 'downtime' ? (Number(a.total_downtime) || 0) : (Number(a.records_count) || 0))
      );
      const tickCallback = metric === 'cost'
        ? (v: string | number) => `${currencySymbol()}${v}`
        : (metric === 'downtime' ? (v: string | number) => `${v}h` : (v: string | number) => `${v}`);
      const endLabelFormatter = metric === 'cost'
        ? (val: number) => formatCurrency(val)
        : (metric === 'downtime' ? (val: number) => formatDowntimeHours(val) : (val: number) => `${val} WO`);

      const pluginsCfg = (this.assetsChart.config.options as any)?.plugins;
      if (pluginsCfg?.smartBarEndLabel) {
        pluginsCfg.smartBarEndLabel.formatter = endLabelFormatter;
      }
      const xTicks = (this.assetsChart.options.scales as any)?.x?.ticks;
      if (xTicks) {
        xTicks.callback = tickCallback;
      }

      this.assetsChart.data.labels = assets.map(a => a.name);
      this.assetsChart.data.datasets = [{
        label: metricLabel,
        data: metricData,
        backgroundColor: createSpotlightHorizontalGradient(
          '#DC2626',
          '#FB7185',
          '#FCA5A5',
          '#F87171'
        ),
        borderWidth: 0,
        borderRadius: 4,
        borderSkipped: false,
        maxBarThickness: 22,
        barPercentage: 0.72
      }];
      syncSmartChart(this.assetsChart, this.zone);
    }
  }
}
