// =============================================================================
// shared/utils/chart-theme.ts — Outcrowd-Inspired Chart.js Engine & Theme Tokens
// =============================================================================
import { Chart, Plugin, ScriptableContext, TooltipCallbacks } from 'chart.js';

export const SMART_CHART_FONT_FAMILY = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
export const SMART_CHART_TEXT_COLOR = '#64748B';
export const SMART_CHART_GRID_COLOR = 'rgba(148, 163, 184, 0.24)';

export const SMART_CHART_PALETTE = {
  blue: '#2563EB',
  blueLight: '#60A5FA',
  sky: '#0EA5E9',
  skySoft: '#93C5FD',
  indigo: '#6366F1',
  violet: '#7C3AED',
  violetLight: '#A78BFA',
  emerald: '#10B981',
  emeraldLight: '#34D399',
  amber: '#F59E0B',
  amberLight: '#FBBF24',
  rose: '#EF4444',
  roseLight: '#FB7185',
  slate: '#94A3B8',
  slateSoft: '#CBD5E1'
} as const;

/**
 * Applies global Outcrowd typography, glass dark-navy tooltip defaults, and smooth
 * easing to a registered Chart class so charts across every module stay uniform.
 */
export function applySmartChartDefaults(chartClass: typeof Chart): void {
  chartClass.defaults.font.family = SMART_CHART_FONT_FAMILY;
  chartClass.defaults.font.size = 11.5;
  chartClass.defaults.color = SMART_CHART_TEXT_COLOR;

  const animDefaults = chartClass.defaults.animation;
  if (animDefaults && typeof animDefaults === 'object') {
    animDefaults.duration = 420;
    animDefaults.easing = 'easeOutQuart';
  }

  const tooltipDefaults = chartClass.defaults.plugins?.tooltip;
  if (tooltipDefaults) {
    tooltipDefaults.backgroundColor = 'rgba(11, 23, 42, 0.96)';
    tooltipDefaults.borderColor = 'rgba(148, 163, 184, 0.22)';
    tooltipDefaults.borderWidth = 1;
    tooltipDefaults.titleColor = '#F8FAFC';
    tooltipDefaults.bodyColor = '#E2E8F0';
    tooltipDefaults.cornerRadius = 14;
    tooltipDefaults.padding = 13;
    tooltipDefaults.displayColors = true;
    tooltipDefaults.usePointStyle = true;
    tooltipDefaults.boxWidth = 8;
    tooltipDefaults.boxHeight = 8;
    tooltipDefaults.boxPadding = 6;
    tooltipDefaults.titleMarginBottom = 8;
    tooltipDefaults.bodySpacing = 6;
    tooltipDefaults.titleFont = {
      family: SMART_CHART_FONT_FAMILY,
      weight: 'bold',
      size: 12
    };
    tooltipDefaults.bodyFont = {
      family: SMART_CHART_FONT_FAMILY,
      weight: 600,
      size: 12
    };
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}

export function createVerticalAreaGradient(
  hex: string,
  topAlpha = 0.26,
  bottomAlpha = 0.0
): (context: ScriptableContext<'line'>) => string | CanvasGradient {
  return (context: ScriptableContext<'line'>) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return hexToRgba(hex, topAlpha * 0.5);
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, hexToRgba(hex, topAlpha));
    gradient.addColorStop(0.75, hexToRgba(hex, topAlpha * 0.24));
    gradient.addColorStop(1, hexToRgba(hex, bottomAlpha));
    return gradient;
  };
}

export function createVerticalBarGradient(
  topHex: string,
  bottomHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return (context: ScriptableContext<'bar'>) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return topHex;
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, topHex);
    gradient.addColorStop(1, bottomHex);
    return gradient;
  };
}

export function createHorizontalBarGradient(
  leftHex: string,
  rightHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return (context: ScriptableContext<'bar'>) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return rightHex;
    const gradient = ctx.createLinearGradient(chartArea.left, 0, chartArea.right, 0);
    gradient.addColorStop(0, leftHex);
    gradient.addColorStop(1, rightHex);
    return gradient;
  };
}

/**
 * Highlights the highest-value (or first) bar with a vivid Outcrowd spotlight
 * gradient while keeping secondary bars crisp and refined.
 */
export function createSpotlightHorizontalGradient(
  peakLeftHex: string,
  peakRightHex: string,
  restLeftHex: string,
  restRightHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return (context: ScriptableContext<'bar'>) => {
    const { ctx, chartArea, data } = context.chart;
    const rawValues = (data?.datasets?.[context.datasetIndex]?.data || []) as Array<number | null>;
    let maxVal = -Infinity;
    let peakIndex = 0;
    rawValues.forEach((v, idx) => {
      const n = Number(v) || 0;
      if (n > maxVal) {
        maxVal = n;
        peakIndex = idx;
      }
    });
    const isPeak = context.dataIndex === peakIndex && maxVal > 0;
    const leftHex = isPeak ? peakLeftHex : restLeftHex;
    const rightHex = isPeak ? peakRightHex : restRightHex;
    if (!chartArea) return rightHex;
    const gradient = ctx.createLinearGradient(chartArea.left, 0, chartArea.right, 0);
    gradient.addColorStop(0, leftHex);
    gradient.addColorStop(1, rightHex);
    return gradient;
  };
}

export function buildSmartTooltip(callbacks?: Partial<TooltipCallbacks<any>>): Record<string, any> {
  return {
    backgroundColor: 'rgba(11, 23, 42, 0.96)',
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderWidth: 1,
    titleColor: '#F8FAFC',
    bodyColor: '#E2E8F0',
    cornerRadius: 14,
    padding: 13,
    displayColors: true,
    usePointStyle: true,
    boxWidth: 8,
    boxHeight: 8,
    boxPadding: 6,
    titleMarginBottom: 8,
    bodySpacing: 6,
    titleFont: { family: SMART_CHART_FONT_FAMILY, weight: 'bold', size: 12 },
    bodyFont: { family: SMART_CHART_FONT_FAMILY, weight: 600, size: 12 },
    ...(callbacks ? { callbacks } : {})
  };
}

export function buildCategoryXAxis(maxTicksLimit = 10, stacked = false): Record<string, any> {
  return {
    stacked,
    border: { display: false },
    grid: { display: false },
    ticks: {
      maxTicksLimit,
      padding: 8,
      color: SMART_CHART_TEXT_COLOR,
      font: { family: SMART_CHART_FONT_FAMILY, size: 11, weight: 600 }
    }
  };
}

export function buildValueYAxis(options?: {
  position?: 'left' | 'right';
  stacked?: boolean;
  precision?: number;
  drawGrid?: boolean;
  tickCallback?: (val: string | number) => string | number;
}): Record<string, any> {
  const drawGrid = options?.drawGrid !== false;
  return {
    beginAtZero: true,
    position: options?.position ?? 'left',
    stacked: options?.stacked ?? false,
    border: { display: false, dash: [4, 4] },
    grid: {
      display: drawGrid,
      drawOnChartArea: drawGrid,
      color: SMART_CHART_GRID_COLOR,
      tickLength: 0
    },
    ticks: {
      ...(options?.precision !== undefined ? { precision: options.precision } : {}),
      padding: 8,
      color: SMART_CHART_TEXT_COLOR,
      font: { family: SMART_CHART_FONT_FAMILY, size: 11, weight: 600 },
      ...(options?.tickCallback ? { callback: options.tickCallback } : {})
    }
  };
}

export function buildHorizontalXAxis(
  tickCallback?: (val: string | number) => string | number
): Record<string, any> {
  return {
    beginAtZero: true,
    border: { display: false, dash: [4, 4] },
    grid: {
      color: SMART_CHART_GRID_COLOR,
      tickLength: 0
    },
    ticks: {
      padding: 8,
      color: SMART_CHART_TEXT_COLOR,
      font: { family: SMART_CHART_FONT_FAMILY, size: 11, weight: 600 },
      ...(tickCallback ? { callback: tickCallback } : {})
    }
  };
}

export function buildHorizontalYAxis(): Record<string, any> {
  return {
    border: { display: false },
    grid: { display: false },
    ticks: {
      padding: 10,
      color: '#334155',
      font: { family: SMART_CHART_FONT_FAMILY, size: 11.5, weight: 600 }
    }
  };
}

export function smartLinePointStyle(color: string, showRestDots = false): Record<string, any> {
  return {
    pointRadius: showRestDots ? 2.5 : 0,
    pointHoverRadius: 6,
    pointHitRadius: 14,
    pointBackgroundColor: '#FFFFFF',
    pointBorderColor: color,
    pointBorderWidth: 2,
    pointHoverBackgroundColor: '#FFFFFF',
    pointHoverBorderColor: color,
    pointHoverBorderWidth: 3
  };
}

/**
 * Draws a subtle dashed vertical crosshair line aligned to the active hovered data point.
 */
export const smartCrosshairPlugin: Plugin = {
  id: 'smartCrosshair',
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    const { ctx, chartArea } = chart;
    if (!active.length || !chartArea) return;
    const x = active[0]?.element?.x;
    if (typeof x !== 'number' || Number.isNaN(x)) return;

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  }
};

/**
 * Draws full-width rounded pill background tracks behind horizontal bars.
 */
export const smartBarTrackPlugin: Plugin = {
  id: 'smartBarTrack',
  beforeDatasetsDraw(chart) {
    const options = chart.options as any;
    if (options?.indexAxis !== 'y') return;
    const { ctx, chartArea } = chart;
    const meta = chart.getDatasetMeta(0);
    if (!chartArea || !meta?.data?.length) return;

    ctx.save();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.48)';
    for (const bar of meta.data as any[]) {
      const y = bar?.y;
      const h = bar?.height;
      if (typeof y !== 'number' || typeof h !== 'number' || h <= 0) continue;
      const top = y - h / 2;
      const width = chartArea.right - chartArea.left;
      const radius = Math.min(h / 2, 999);
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(chartArea.left, top, width, h, radius);
      } else {
        ctx.rect(chartArea.left, top, width, h);
      }
      ctx.fill();
    }
    ctx.restore();
  }
};

/**
 * Highlights a doughnut slice and triggers its tooltip when hovering a legend row.
 */
export function highlightDoughnutSlice(chart: Chart | null, index: number | null): void {
  if (!chart || !chart.canvas) return;
  const dataset = chart.data?.datasets?.[0];
  const len = dataset?.data?.length || 0;
  if (index === null || index < 0 || index >= len) {
    chart.setActiveElements([]);
    if (chart.chartArea) {
      chart.tooltip?.setActiveElements([], { x: 0, y: 0 });
    }
    chart.update('none');
    return;
  }

  const meta = chart.getDatasetMeta(0);
  const el = meta?.data?.[index] as any;
  const pos = el?.getCenterPoint ? el.getCenterPoint() : { x: 0, y: 0 };
  chart.setActiveElements([{ datasetIndex: 0, index }]);
  if (chart.chartArea) {
    chart.tooltip?.setActiveElements([{ datasetIndex: 0, index }], pos);
  }
  chart.update('none');
}
