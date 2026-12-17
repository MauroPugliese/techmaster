// =============================================================================
// shared/utils/chart-theme.ts — Unified Chart.js typography and grid tokens
// =============================================================================
import { Chart } from 'chart.js';

export const SMART_CHART_FONT_FAMILY = "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif";
export const SMART_CHART_TEXT_COLOR = '#5B6678';
export const SMART_CHART_GRID_COLOR = '#E2E8F2';

/**
 * Applies SMaRT global typography and color defaults to a registered Chart class
 * so tooltips, axis titles, legends, and ticks never fall back to system fonts.
 */
export function applySmartChartDefaults(chartClass: typeof Chart): void {
  chartClass.defaults.font.family = SMART_CHART_FONT_FAMILY;
  chartClass.defaults.font.size = 12;
  chartClass.defaults.color = SMART_CHART_TEXT_COLOR;

  const tooltipDefaults = chartClass.defaults.plugins?.tooltip;
  if (tooltipDefaults) {
    tooltipDefaults.backgroundColor = '#0B172A';
    tooltipDefaults.titleColor = '#F8FAFC';
    tooltipDefaults.bodyColor = '#E2E8F0';
    tooltipDefaults.cornerRadius = 12;
    tooltipDefaults.padding = 12;
    tooltipDefaults.titleFont = {
      family: SMART_CHART_FONT_FAMILY,
      weight: 'bold',
      size: 12
    };
    tooltipDefaults.bodyFont = {
      family: SMART_CHART_FONT_FAMILY,
      size: 12
    };
  }
}
