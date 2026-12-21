// =============================================================================
// shared/utils/chart-theme.ts — Quiet Instrument Chart.js 2027 Theme & Plugins
// =============================================================================
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  Plugin,
  PointElement,
  ScriptableContext,
  Tooltip,
  TooltipCallbacks
} from 'chart.js';
import { reducedMotionEnabled } from '../animations/smart-animations';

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

/**
 * Single cross-page domain color source so Dashboard, Executive Overview,
 * Operations, Maintenance, and Workforce charts speak the same visual language.
 */
export const SMART_DOMAIN_COLORS = {
  testing: SMART_CHART_PALETTE.blue,
  sessions: SMART_CHART_PALETTE.blue,
  scheduled: SMART_CHART_PALETTE.skySoft,
  maintenance: SMART_CHART_PALETTE.amber,
  tasks: SMART_CHART_PALETTE.violet,
  ready: SMART_CHART_PALETTE.emerald,
  stockIn: SMART_CHART_PALETTE.emerald,
  completed: SMART_CHART_PALETTE.emerald,
  inUse: SMART_CHART_PALETTE.sky,
  na: SMART_CHART_PALETTE.rose,
  stockOut: SMART_CHART_PALETTE.rose,
  critical: SMART_CHART_PALETTE.rose,
  pending: SMART_CHART_PALETTE.amber,
  neutral: SMART_CHART_PALETTE.slate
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

let chartsRegistered = false;

/**
 * Idempotently registers only the Chart.js controllers, scales, elements, and
 * plugins actually used by SMaRT for clean tree-shaking.
 */
export function registerSmartCharts(): void {
  if (chartsRegistered) return;
  Chart.register(
    LineController,
    BarController,
    DoughnutController,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Filler,
    Tooltip,
    Legend
  );
  applySmartChartDefaults(Chart);
  chartsRegistered = true;
}

/**
 * Applies quiet neutral typography, crisp tooltip defaults, and reduced-motion-
 * aware easing to a registered Chart class so charts across every module match.
 */
export function applySmartChartDefaults(chartClass: typeof Chart): void {
  chartClass.defaults.font.family = SMART_CHART_MONO_FAMILY;
  chartClass.defaults.font.size = 12;
  chartClass.defaults.color = SMART_CHART_TEXT_COLOR;

  const animDefaults = chartClass.defaults.animation;
  if (animDefaults && typeof animDefaults === 'object') {
    animDefaults.duration = reducedMotionEnabled() ? 0 : 340;
    animDefaults.easing = 'easeOutQuart';
  }

  const tooltipDefaults = chartClass.defaults.plugins?.tooltip;
  if (tooltipDefaults) {
    Object.assign(tooltipDefaults, BASE_TOOLTIP_CONFIG);
  }
}

export function chartAnimationDuration(defaultMs = 340): number {
  return reducedMotionEnabled() ? 0 : defaultMs;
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
  topAlpha = 0.14,
  bottomAlpha = 0.0
): (context: ScriptableContext<'line'>) => string | CanvasGradient {
  const safeTop = Math.min(topAlpha, 0.16);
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

export interface SmartReferenceLineOptions {
  value: number;
  label?: string;
  color?: string;
  axis?: 'y' | 'y1';
}

/**
 * Draws a horizontal dashed reference line (e.g., period average or target threshold)
 * with a crisp monospace pill tag pinned to the right edge of chartArea.
 */
export const smartReferenceLinePlugin: Plugin = {
  id: 'smartReferenceLine',
  afterDatasetsDraw(chart) {
    const cfg = (chart.options as any)?.plugins?.smartReferenceLine as SmartReferenceLineOptions | undefined;
    if (!cfg || typeof cfg.value !== 'number' || !Number.isFinite(cfg.value) || cfg.value <= 0) return;

    const { ctx, chartArea, scales } = chart;
    const scale = scales?.[cfg.axis || 'y'];
    if (!chartArea || !scale) return;

    const y = scale.getPixelForValue(cfg.value);
    if (!Number.isFinite(y) || y < chartArea.top || y > chartArea.bottom) return;

    const color = cfg.color || SMART_CHART_PALETTE.slate;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = hexToRgba(color, 0.55);
    ctx.moveTo(chartArea.left, y);
    ctx.lineTo(chartArea.right, y);
    ctx.stroke();

    if (cfg.label) {
      ctx.setLineDash([]);
      ctx.font = `600 10px ${SMART_CHART_MONO_FAMILY}`;
      const textW = ctx.measureText(cfg.label).width;
      const pillW = textW + 10;
      const pillH = 16;
      const px = Math.max(chartArea.left + 2, chartArea.right - pillW);
      const py = Math.max(chartArea.top + 2, y - pillH - 3);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.strokeStyle = hexToRgba(color, 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(px, py, pillW, pillH, 4);
      } else {
        ctx.rect(px, py, pillW, pillH);
      }
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(cfg.label, px + 5, py + pillH / 2 + 0.5);
    }
    ctx.restore();
  }
};

export interface SmartBarEndLabelOptions {
  formatter?: (val: number, index: number) => string;
  color?: string;
}

/**
 * Draws compact monospace end-of-bar value labels for horizontal bar charts.
 */
export const smartBarEndLabelPlugin: Plugin = {
  id: 'smartBarEndLabel',
  afterDatasetsDraw(chart) {
    const options = chart.options as any;
    if (options?.indexAxis !== 'y') return;
    const cfg = options?.plugins?.smartBarEndLabel as SmartBarEndLabelOptions | undefined;
    if (!cfg) return;

    const { ctx, chartArea } = chart;
    const meta = chart.getDatasetMeta(0);
    const dataset = chart.data?.datasets?.[0];
    if (!chartArea || !meta?.data?.length || !dataset) return;

    ctx.save();
    ctx.font = `600 11px ${SMART_CHART_MONO_FAMILY}`;
    ctx.textBaseline = 'middle';

    meta.data.forEach((bar: any, idx: number) => {
      const raw = Number((dataset.data as any[])[idx]) || 0;
      if (raw <= 0) return;
      const text = cfg.formatter ? cfg.formatter(raw, idx) : String(raw);
      const tw = ctx.measureText(text).width;
      const inside = bar.x + tw + 12 > chartArea.right;

      ctx.textAlign = inside ? 'right' : 'left';
      ctx.fillStyle = inside ? '#FFFFFF' : (cfg.color || '#334155');
      const x = inside ? bar.x - 8 : bar.x + 8;
      ctx.fillText(text, x, bar.y);
    });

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
 * Highlights a doughnut slice and triggers its tooltip when hovering/focusing a legend row.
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

/**
 * Returns a Chart.js `onHover` handler enabling slice -> HTML legend highlight parity.
 */
export function bindDoughnutBidirectionalHover(
  hasData: () => boolean,
  onIndexChange: (index: number | null) => void
): (_event: any, elements: any[]) => void {
  return (_event: any, elements: any[]) => {
    if (!hasData() || !elements?.length) {
      onIndexChange(null);
      return;
    }
    const idx = elements[0]?.index;
    onIndexChange(typeof idx === 'number' ? idx : null);
  };
}

/**
 * Smoothly spotlights a single dataset on hover/focus without rebuilding arrays.
 */
export function spotlightChartDataset(
  chart: Chart | null,
  activeDatasetIndex: number | null,
  baseColors: string[]
): void {
  if (!chart || !chart.data?.datasets?.length) return;
  chart.data.datasets.forEach((ds: any, idx: number) => {
    const base = baseColors[idx] || SMART_CHART_PALETTE.blue;
    const dimmed = activeDatasetIndex !== null && idx !== activeDatasetIndex;
    if (ds.type === 'line' || (chart.config as any).type === 'line') {
      ds.borderColor = dimmed ? hexToRgba(base, 0.25) : base;
      ds.borderWidth = activeDatasetIndex === idx ? 3 : 2;
    } else {
      ds.backgroundColor = dimmed ? hexToRgba(base, 0.25) : base;
    }
  });
  chart.update('none');
}
