// =============================================================================
// shared/animations/motion-tokens.ts — SMaRT 2027 MC2 UI Motion Tokens
// =============================================================================
import { spring } from 'motion';

/**
 * Duration scale in milliseconds (for CSS / Angular Animations).
 */
export const MOTION_DURATIONS = {
  instant: 90,
  micro: 140,
  fast: 190,
  base: 260,
  smooth: 340,
  slow: 420,
  countUp: 480
} as const;

/**
 * Duration scale in seconds (for Motion One `animate()`).
 */
export const MOTION_DURATIONS_S = {
  instant: 0.09,
  micro: 0.14,
  fast: 0.19,
  base: 0.26,
  smooth: 0.34,
  slow: 0.42,
  countUp: 0.48
} as const;

/**
 * Stagger intervals in seconds (Motion One) and milliseconds (CSS/Angular).
 */
export const MOTION_STAGGER = {
  tightMs: 28,
  baseMs: 42,
  relaxedMs: 56,
  tightS: 0.028,
  baseS: 0.042,
  relaxedS: 0.056,
  maxItems: 14
} as const;

/**
 * Shared cubic-bezier easing curves.
 */
export const MOTION_EASINGS = {
  out: 'cubic-bezier(0.22, 1, 0.36, 1)',
  outQuart: 'cubic-bezier(0.16, 1, 0.3, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  springCss: 'cubic-bezier(0.34, 1.32, 0.64, 1)',
  springSoftCss: 'cubic-bezier(0.22, 1.16, 0.36, 1)',
  springTuple: [0.34, 1.32, 0.64, 1] as [number, number, number, number],
  springSoftTuple: [0.22, 1.16, 0.36, 1] as [number, number, number, number],
  outTuple: [0.22, 1, 0.36, 1] as [number, number, number, number],
  inTuple: [0.4, 0, 1, 1] as [number, number, number, number]
} as const;

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

/**
 * Lively, tactile MC2 UI spring presets (stiffness 350–480, damping 22–30).
 */
export const MOTION_SPRINGS = {
  snappy: { stiffness: 460, damping: 28, mass: 0.85 },
  bouncy: { stiffness: 420, damping: 22, mass: 0.9 },
  smooth: { stiffness: 360, damping: 30, mass: 1 },
  gentle: { stiffness: 300, damping: 28, mass: 1 }
} as const satisfies Record<string, SpringConfig>;

export type MotionSpringPreset = keyof typeof MOTION_SPRINGS;

/**
 * Create a Motion One spring easing function from a named preset or custom config.
 */
export function createSpring(preset: MotionSpringPreset | SpringConfig = 'snappy') {
  const cfg = typeof preset === 'string' ? MOTION_SPRINGS[preset] : preset;
  return spring({
    stiffness: cfg.stiffness,
    damping: cfg.damping,
    mass: cfg.mass ?? 1
  });
}

/**
 * Returns true when running on a touch / coarse-pointer device where hover tilt
 * and magnetic cursor effects should be disabled.
 */
export function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

/**
 * Finds the nearest scrollable ancestor container (or falls back to `.page-content`
 * or `null` for the browser viewport). Safe inside modals, drawers, and nested panes.
 */
export function findScrollRoot(el: HTMLElement): HTMLElement | null {
  if (typeof window === 'undefined') return null;
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const oy = getComputedStyle(node).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 2) {
      return node;
    }
    node = node.parentElement;
  }
  const pageContent = el.closest('.page-content') as HTMLElement | null;
  if (pageContent) {
    const oy = getComputedStyle(pageContent).overflowY;
    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
      return pageContent;
    }
  }
  return null;
}

const MOTION_TRANSFORM_VARS = [
  '--motion-translateX',
  '--motion-translateY',
  '--motion-scale',
  '--motion-scaleX',
  '--motion-scaleY',
  '--motion-rotate',
  '--motion-rotateX',
  '--motion-rotateY'
] as const;

/**
 * Clear Motion One independent transform CSS variables and inline transform.
 */
export function clearMotionTransformVars(el: HTMLElement): void {
  el.style.removeProperty('transform');
  for (const v of MOTION_TRANSFORM_VARS) {
    el.style.removeProperty(v);
  }
}

/**
 * Safely clear residual GPU hint / transform styles after one-shot entrances so
 * anchored popovers, dropdowns, and tooltips are never trapped in a stacking context.
 */
export function clearResidualMotionStyles(
  el: HTMLElement,
  opts?: { preserveTransformIfActive?: boolean }
): void {
  el.style.removeProperty('filter');
  el.style.removeProperty('will-change');
  el.style.removeProperty('opacity');
  if (!(opts?.preserveTransformIfActive && el.hasAttribute('data-motion-active'))) {
    clearMotionTransformVars(el);
  }
}
