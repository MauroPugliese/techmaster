// =============================================================================
// shared/utils/chart-theme.ts — Quiet Instrument Chart.js 2027 Theme & Plugins
// =============================================================================
import { NgZone } from '@angular/core';
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  ChartConfiguration,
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
  TooltipCallbacks,
  UpdateMode
} from 'chart.js';
import { reducedMotionEnabled } from '../animations/smart-animations';

export const SMART_CHART_FONT_FAMILY = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
export const SMART_CHART_MONO_FAMILY = "'JetBrains Mono', ui-monospace, monospace";
export const SMART_CHART_TEXT_COLOR = '#6B7280';
export const SMART_CHART_GRID_COLOR = 'rgba(15, 23, 42, 0.055)';
export const SMART_BAR_RADIUS = { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 } as const;
export const SMART_CHART_TRANSITIONS = {
  active: { animation: { duration: 180 } },
  resize: { animation: { duration: 0 } }
} as const;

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
  enabled: false,
  external: createGlassTooltipHandler,
  backgroundColor: 'rgba(11, 23, 42, 0.88)',
  borderColor: 'rgba(255, 255, 255, 0.14)',
  borderWidth: 1,
  titleColor: '#F8FAFC',
  bodyColor: '#E2E8F0',
  cornerRadius: 14,
  padding: 12,
  displayColors: true,
  usePointStyle: true,
  boxWidth: 8,
  boxHeight: 8,
  boxPadding: 6,
  titleMarginBottom: 6,
  bodySpacing: 4,
  titleFont: { family: SMART_CHART_FONT_FAMILY, weight: 600, size: 12 },
  bodyFont: { family: SMART_CHART_FONT_FAMILY, weight: 500, size: 12 }
};

function getTooltipHost(chart: Chart): HTMLElement | null {
  const parent = chart.canvas?.parentElement;
  if (!parent) return null;
  // Mount doughnut tooltips on the enclosing card so small 140px ring wrappers don't trap them over the center metric.
  const chartType = (chart.config as any)?.type;
  const host = (chartType === 'doughnut' || chartType === 'pie')
    ? (parent.closest<HTMLElement>('.dash-card, .an-card, .chart-container') ?? parent)
    : parent;
  if (getComputedStyle(host).position === 'static') {
    host.style.position = 'relative';
  }
  return host;
}

function getOrCreateTooltipEl(chart: Chart): HTMLDivElement | null {
  const host = getTooltipHost(chart);
  if (!host) return null;
  let el = host.querySelector<HTMLDivElement>(':scope > .smart-chart-tooltip');
  if (!el) {
    el = document.createElement('div');
    el.className = 'smart-chart-tooltip';
    el.setAttribute('aria-hidden', 'true');
    host.appendChild(el);
  }
  return el;
}

/**
 * Frosted glassmorphic external HTML tooltip with smooth GPU transform gliding,
 * crisp Plus Jakarta Sans tabular-nums columns, and automatic viewport clamping.
 */
export function createGlassTooltipHandler(context: { chart: Chart; tooltip: any }): void {
  const { chart, tooltip } = context;
  const host = getTooltipHost(chart);
  const el = getOrCreateTooltipEl(chart);
  if (!el || !host) return;

  if (!tooltip || tooltip.opacity === 0) {
    el.classList.remove('is-visible');
    return;
  }

  const wasVisible = el.classList.contains('is-visible');
  const titleLines: string[] = tooltip.title || [];
  const bodyItems: any[] = tooltip.body || [];
  const labelColors: any[] = tooltip.labelColors || [];

  const titleHtml = titleLines.length
    ? `<div class="sct-title">${escapeHtml(titleLines.join(' '))}</div>`
    : '';

  const rowsHtml = bodyItems.map((bodyItem, i) => {
    const rawLine = (bodyItem?.lines || []).join(' ');
    const colonIdx = rawLine.indexOf(':');
    const namePart = colonIdx > -1 ? rawLine.slice(0, colonIdx).trim() : '';
    const valPart = colonIdx > -1 ? rawLine.slice(colonIdx + 1).trim() : rawLine;
    const color = labelColors[i]?.backgroundColor || labelColors[i]?.borderColor || '#60A5FA';
    const dotColor = typeof color === 'string' ? color : '#60A5FA';
    return `<div class="sct-row">
      <span class="sct-dot" style="background:${escapeHtml(dotColor)}"></span>
      ${namePart ? `<span class="sct-label">${escapeHtml(namePart)}</span>` : ''}
      <span class="sct-val">${escapeHtml(valPart)}</span>
    </div>`;
  }).join('');

  el.innerHTML = `${titleHtml}<div class="sct-body">${rowsHtml}</div>`;

  const hostRect = host.getBoundingClientRect();
  const canvasRect = chart.canvas.getBoundingClientRect();
  const caretX = (tooltip.caretX ?? 0) + (canvasRect.left - hostRect.left);
  const caretY = (tooltip.caretY ?? 0) + (canvasRect.top - hostRect.top);

  const maxX = Math.max(8, host.clientWidth - el.offsetWidth - 8);
  const maxY = Math.max(8, host.clientHeight - el.offsetHeight - 8);
  const rawX = caretX + 14;
  const flipLeft = rawX > host.clientWidth - el.offsetWidth - 8;
  const targetX = flipLeft
    ? Math.max(8, caretX - el.offsetWidth - 14)
    : Math.min(maxX, Math.max(8, rawX));
  const targetY = Math.min(maxY, Math.max(8, caretY - el.offsetHeight / 2));

  if (!wasVisible) {
    // Snap instantly when appearing from hidden so tooltip never streaks in from (0,0).
    el.style.transition = 'none';
    el.style.transform = `translate3d(${Math.round(targetX)}px, ${Math.round(targetY)}px, 0)`;
    void el.offsetWidth;
    el.style.transition = '';
    el.classList.add('is-visible');
  } else {
    el.style.transform = `translate3d(${Math.round(targetX)}px, ${Math.round(targetY)}px, 0)`;
  }
}

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let chartsRegistered = false;

interface SmartChartLifecycle {
  observer?: ResizeObserver;
  resizeRafId?: number;
  syncRafId?: number;
  settleTimer?: ReturnType<typeof setTimeout>;
  lastW?: number;
  lastH?: number;
}

const smartChartLifecycles = new WeakMap<Chart, SmartChartLifecycle>();

function runOutsideZone<T>(zone: NgZone | undefined, fn: () => T): T {
  return zone ? zone.runOutsideAngular(fn) : fn();
}

function forceResizeAndRedraw(chart: Chart): void {
  const canvas = chart.canvas;
  const parent = canvas?.parentElement;
  if (!canvas || !canvas.isConnected || !parent) return;

  const rect = parent.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  chart.stop();
  chart.resize(Math.round(rect.width), Math.round(rect.height));
  chart.update('none');
}

function maybeResizeChartToParent(chart: Chart): void {
  const canvas = chart.canvas;
  const parent = canvas?.parentElement;
  if (!canvas || !canvas.isConnected || !parent) return;

  const rect = parent.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const area = chart.chartArea;
  const invalidArea = !area || (area.right - area.left) <= 0 || (area.bottom - area.top) <= 0;
  const invalidSize = chart.width <= 0 || chart.height <= 0;
  const invalidBacking = canvas.width <= 0 || canvas.height <= 0;
  const drifted = Math.abs(chart.width - rect.width) > 2 || Math.abs(chart.height - rect.height) > 2;

  if (invalidArea || invalidSize || invalidBacking || drifted) {
    forceResizeAndRedraw(chart);
  }
}

/**
 * Safely creates a Chart.js instance outside Angular zone, destroying any stale
 * instance on the same canvas and attaching a ResizeObserver for 0x0 recovery.
 */
export function createSmartChart(
  canvas: HTMLCanvasElement | null | undefined,
  config: ChartConfiguration<any>,
  zone?: NgZone
): Chart | null {
  if (!canvas) return null;
  registerSmartCharts();

  const existing = Chart.getChart(canvas);
  if (existing) {
    destroySmartChart(existing);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const chart = runOutsideZone(zone, () => new Chart(ctx, config));
  const lifecycle: SmartChartLifecycle = { lastW: chart.width, lastH: chart.height };

  const parent = canvas.parentElement;
  if (parent && typeof ResizeObserver !== 'undefined') {
    runOutsideZone(zone, () => {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const { width, height } = entry.contentRect;
        if (width <= 0 || height <= 0) return;

        const prevW = lifecycle.lastW ?? 0;
        const prevH = lifecycle.lastH ?? 0;
        if (prevW > 0 && prevH > 0 && Math.abs(width - prevW) <= 2 && Math.abs(height - prevH) <= 2) {
          return;
        }
        lifecycle.lastW = width;
        lifecycle.lastH = height;

        if (lifecycle.resizeRafId !== undefined) {
          cancelAnimationFrame(lifecycle.resizeRafId);
        }
        lifecycle.resizeRafId = requestAnimationFrame(() => {
          lifecycle.resizeRafId = undefined;
          if (!chart.canvas || !chart.canvas.isConnected) return;
          forceResizeAndRedraw(chart);
        });
      });
      observer.observe(parent);
      lifecycle.observer = observer;
    });
  }

  smartChartLifecycles.set(chart, lifecycle);
  return chart;
}

/**
 * Updates a chart outside Angular zone and schedules post-layout / post-transition
 * settle checks so charts rendered during route or tab animations never stay blank.
 */
export function syncSmartChart(chart: Chart | null, zone?: NgZone, mode?: UpdateMode): void {
  if (!chart || !chart.canvas || !chart.canvas.isConnected) return;

  runOutsideZone(zone, () => {
    const canvas = chart.canvas;
    const parent = canvas.parentElement;
    if (parent) {
      const rect = parent.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        if (chart.width <= 0 || chart.height <= 0 || canvas.width <= 0 || canvas.height <= 0) {
          chart.stop();
          chart.resize(Math.round(rect.width), Math.round(rect.height));
        }
        chart.update(mode);
      }
    }

    const lifecycle = smartChartLifecycles.get(chart) ?? {};
    smartChartLifecycles.set(chart, lifecycle);

    if (lifecycle.syncRafId !== undefined) {
      cancelAnimationFrame(lifecycle.syncRafId);
      lifecycle.syncRafId = undefined;
    }
    if (lifecycle.settleTimer !== undefined) {
      clearTimeout(lifecycle.settleTimer);
      lifecycle.settleTimer = undefined;
    }

    lifecycle.syncRafId = requestAnimationFrame(() => {
      lifecycle.syncRafId = undefined;
      maybeResizeChartToParent(chart);
    });

    lifecycle.settleTimer = setTimeout(() => {
      lifecycle.settleTimer = undefined;
      maybeResizeChartToParent(chart);
    }, 280);
  });
}

/**
 * Cleans up ResizeObserver, timers, and destroys a Chart.js instance safely.
 */
export function destroySmartChart(chart: Chart | null): void {
  if (!chart) return;
  const lifecycle = smartChartLifecycles.get(chart);
  if (lifecycle) {
    lifecycle.observer?.disconnect();
    if (lifecycle.resizeRafId !== undefined) {
      cancelAnimationFrame(lifecycle.resizeRafId);
    }
    if (lifecycle.syncRafId !== undefined) {
      cancelAnimationFrame(lifecycle.syncRafId);
    }
    if (lifecycle.settleTimer !== undefined) {
      clearTimeout(lifecycle.settleTimer);
    }
    smartChartLifecycles.delete(chart);
  }
  chart.destroy();
}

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
  chartClass.defaults.font.family = SMART_CHART_FONT_FAMILY;
  chartClass.defaults.font.size = 11.5;
  chartClass.defaults.color = SMART_CHART_TEXT_COLOR;

  const animDefaults = chartClass.defaults.animation;
  if (animDefaults && typeof animDefaults === 'object') {
    animDefaults.duration = reducedMotionEnabled() ? 0 : 420;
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
    if (!chartArea || !Number.isFinite(chartArea.top) || !Number.isFinite(chartArea.bottom) || chartArea.bottom <= chartArea.top) {
      return hexToRgba(hex, safeTop * 0.5);
    }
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
      font: { family: SMART_CHART_FONT_FAMILY, size: 11.5, weight: 500 }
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
    border: { display: false },
    grid: {
      display: drawGrid,
      drawOnChartArea: drawGrid,
      color: SMART_CHART_GRID_COLOR,
      tickLength: 0
    },
    ticks: {
      ...(options?.precision !== undefined ? { precision: options.precision } : {}),
      maxTicksLimit: 5,
      padding: 8,
      color: SMART_CHART_TEXT_COLOR,
      font: { family: SMART_CHART_FONT_FAMILY, size: 11.5, weight: 500 },
      ...(options?.tickCallback ? { callback: options.tickCallback } : {})
    }
  };
}

export function buildHorizontalXAxis(
  tickCallback?: (val: string | number) => string | number
): Record<string, any> {
  return {
    type: 'linear',
    beginAtZero: true,
    border: { display: false },
    grid: {
      color: SMART_CHART_GRID_COLOR,
      tickLength: 0
    },
    ticks: {
      maxTicksLimit: 5,
      padding: 8,
      color: SMART_CHART_TEXT_COLOR,
      font: { family: SMART_CHART_FONT_FAMILY, size: 11.5, weight: 500 },
      ...(tickCallback ? { callback: tickCallback } : {})
    }
  };
}

export function buildHorizontalYAxis(): Record<string, any> {
  return {
    type: 'category',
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
 * Draws a crisp vertical hairline crosshair (and subtle column highlight on bar
 * charts) aligned to the active hovered data point.
 */
export const smartCrosshairPlugin: Plugin = {
  id: 'smartCrosshair',
  beforeDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    const { ctx, chartArea } = chart;
    if (!active.length || !chartArea) return;
    if ((chart.config as any)?.type !== 'bar') return;
    const x = active[0]?.element?.x;
    if (typeof x !== 'number' || Number.isNaN(x)) return;
    const labelsLen = Math.max(1, chart.data?.labels?.length || 1);
    const colW = Math.min(64, Math.max(24, (chartArea.right - chartArea.left) / labelsLen));
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.045)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x - colW / 2, chartArea.top, colW, chartArea.bottom - chartArea.top, 8);
    } else {
      ctx.rect(x - colW / 2, chartArea.top, colW, chartArea.bottom - chartArea.top);
    }
    ctx.fill();
    ctx.restore();
  },
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    const { ctx, chartArea } = chart;
    if (!active.length || !chartArea) return;
    const el = active[0]?.element as any;
    const x = el?.x;
    if (typeof x !== 'number' || Number.isNaN(x)) return;

    ctx.save();
    ctx.beginPath();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.24)';
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();

    // Soft outer halo ring on hovered line points
    if ((chart.config as any)?.type === 'line' && typeof el?.y === 'number') {
      for (const act of active) {
        const pt = act?.element as any;
        if (typeof pt?.x === 'number' && typeof pt?.y === 'number') {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
          ctx.fill();
        }
      }
    }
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
    const rawPlugins = (chart.config?.options as any)?.plugins;
    const cfg = (rawPlugins?.smartReferenceLine ?? (chart.options as any)?.plugins?.smartReferenceLine) as SmartReferenceLineOptions | undefined;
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
    const rawOpts = chart.config?.options as any;
    if (rawOpts?.indexAxis !== 'y' && (chart.options as any)?.indexAxis !== 'y') return;
    // Read unproxied raw options so Chart.js v4 doesn't invoke `formatter` as a scriptable callback.
    const cfg = rawOpts?.plugins?.smartBarEndLabel as SmartBarEndLabelOptions | undefined;
    if (!cfg || !chart.data?.datasets?.length) return;

    const { ctx, chartArea } = chart;
    const meta = chart.getDatasetMeta(0);
    const dataset = chart.data.datasets[0];
    if (!chartArea || !meta?.data?.length || !dataset) return;

    ctx.save();
    try {
      ctx.font = `600 11px ${SMART_CHART_MONO_FAMILY}`;
      ctx.textBaseline = 'middle';

      meta.data.forEach((bar: any, idx: number) => {
        const raw = Number((dataset.data as any[])[idx]) || 0;
        if (raw <= 0 || !bar || !Number.isFinite(bar.x) || !Number.isFinite(bar.y)) return;
        const text = typeof cfg.formatter === 'function' ? cfg.formatter(raw, idx) : String(raw);
        const tw = ctx.measureText(text).width;
        const inside = bar.x + tw + 12 > chartArea.right;

        ctx.textAlign = inside ? 'right' : 'left';
        ctx.fillStyle = inside ? '#FFFFFF' : (cfg.color || '#334155');
        const x = inside ? bar.x - 8 : bar.x + 8;
        ctx.fillText(text, x, bar.y);
      });
    } finally {
      ctx.restore();
    }
  }
};

/**
 * Draws full-width rounded pill background tracks behind horizontal bars.
 */
export const smartBarTrackPlugin: Plugin = {
  id: 'smartBarTrack',
  beforeDatasetsDraw(chart) {
    const rawOpts = chart.config?.options as any;
    if (rawOpts?.indexAxis !== 'y' && (chart.options as any)?.indexAxis !== 'y') return;
    if (!chart.data?.datasets?.length) return;
    const { ctx, chartArea } = chart;
    const meta = chart.getDatasetMeta(0);
    if (!chartArea || !meta?.data?.length) return;

    ctx.save();
    try {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.04)';
      for (const bar of meta.data as any[]) {
        const y = bar?.y;
        const h = bar?.height;
        if (typeof y !== 'number' || typeof h !== 'number' || !Number.isFinite(y) || !Number.isFinite(h) || h <= 0) continue;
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
    } finally {
      ctx.restore();
    }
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
  chart.update(reducedMotionEnabled() ? 'none' : 'active');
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
  chart.update(reducedMotionEnabled() ? 'none' : 'active');
}
