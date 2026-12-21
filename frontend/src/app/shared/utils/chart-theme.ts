// =============================================================================
// shared/utils/chart-theme.ts — Quiet Instrument Chart.js Theme Tokens (unslop)
// =============================================================================
import { Chart, Plugin, ScriptableContext, TooltipCallbacks } from 'chart.js';

export const SMART_CHART_FONT_FAMILY = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
export const SMART_CHART_MONO_FAMILY = "'JetBrains Mono', ui-monospace, monospace";
export const SMART_CHART_TEXT_COLOR = '#6B7280';
export const SMART_CHART_GRID_COLOR = 'rgba(15, 23, 42, 0.08)';

export const SMART_CHART_PALETTE = {
  blue: '#2563EB',
  blueLight: '#60A5FA',
  sky: '#0284C7',
  skySoft: '#93C5FD',
  indigo: '#4F46E5',
  violet: '#6D28D9',
  violetLight: '#A78BFA',
  emerald: '#16A34A',
  emeraldLight: '#4ADE80',
  amber: '#D97706',
  amberLight: '#FBBF24',
  rose: '#DC2626',
  roseLight: '#F87171',
  slate: '#94A3B8',
  slateSoft: '#D1D5DB'
} as const;

const BASE_TOOLTIP_CONFIG = {
  backgroundColor: '#111827',
  borderColor: 'rgba(255, 255, 255, 0.1)',
  borderWidth: 1,
  titleColor: '#F9FAFB',
  bodyColor: '#E5E7EB',
  cornerRadius: 8,
  padding: 10,
  displayColors: true,
  usePointStyle: true,
  boxWidth: 8,
  boxHeight: 8,
  boxPadding: 6,
  titleMarginBottom: 6,
  bodySpacing: 4,
  titleFont: { family: SMART_CHART_FONT_FAMILY, weight: 600, size: 12 },
  bodyFont: { family: SMART_CHART_MONO_FAMILY, weight: 500, size: 12 }
};

/**
 * Applies quiet neutral typography, crisp tooltip defaults, and smooth easing
 * to a registered Chart class so charts across every module stay uniform.
 */
export function applySmartChartDefaults(chartClass: typeof Chart): void {
  chartClass.defaults.font.family = SMART_CHART_MONO_FAMILY;
  chartClass.defaults.font.size = 12;
  chartClass.defaults.color = SMART_CHART_TEXT_COLOR;

  const animDefaults = chartClass.defaults.animation;
  if (animDefaults && typeof animDefaults === 'object') {
    animDefaults.duration = 320;
    animDefaults.easing = 'easeOutQuart';
  }

  const tooltipDefaults = chartClass.defaults.plugins?.tooltip;
  if (tooltipDefaults) {
    Object.assign(tooltipDefaults, BASE_TOOLTIP_CONFIG);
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
  topAlpha = 0.12,
  bottomAlpha = 0.0
): (context: ScriptableContext<'line'>) => string | CanvasGradient {
  const safeTop = Math.min(topAlpha, 0.12);
  return (context: ScriptableContext<'line'>) => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return hexToRgba(hex, safeTop * 0.5);
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, hexToRgba(hex, safeTop));
    gradient.addColorStop(1, hexToRgba(hex, bottomAlpha));
    return gradient;
  };
}

export function createVerticalBarGradient(
  topHex: string,
  _bottomHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return () => topHex;
}

export function createHorizontalBarGradient(
  _leftHex: string,
  rightHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return () => rightHex;
}

/**
 * Highlights the highest-value bar with a single solid accent while keeping
 * secondary bars in a calm neutral ramp step.
 */
export function createSpotlightHorizontalGradient(
  peakLeftHex: string,
  _peakRightHex: string,
  _restLeftHex: string,
  _restRightHex: string
): (context: ScriptableContext<'bar'>) => string | CanvasGradient {
  return (context: ScriptableContext<'bar'>) => {
    const { data } = context.chart;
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
    return isPeak ? peakLeftHex : SMART_CHART_PALETTE.slateSoft;
  };
}

export function buildSmartTooltip(callbacks?: Partial<TooltipCallbacks<any>>): Record<string, any> {
  return {
    ...BASE_TOOLTIP_CONFIG,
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
      font: { family: SMART_CHART_MONO_FAMILY, size: 12, weight: 400 }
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
      font: { family: SMART_CHART_MONO_FAMILY, size: 12, weight: 400 },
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
      font: { family: SMART_CHART_MONO_FAMILY, size: 12, weight: 400 },
      ...(tickCallback ? { callback: tickCallback } : {})
    }
  };
}

export function buildHorizontalYAxis(): Record<string, any> {
  return {
    border: { display: false },
    grid: { display: false },
    ticks: {
      padding: 8,
      color: '#4B5563',
      font: { family: SMART_CHART_FONT_FAMILY, size: 12, weight: 500 }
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
    ctx.fillStyle = 'rgba(15, 23, 42, 0.04)';
    for (const bar of meta.data as any[]) {
      const y = bar?.y;
      const h = bar?.height;
      if (typeof y !== 'number' || typeof h !== 'number' || h <= 0) continue;
      const top = y - h / 2;
      const width = chartArea.right - chartArea.left;
      const radius = 4;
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
