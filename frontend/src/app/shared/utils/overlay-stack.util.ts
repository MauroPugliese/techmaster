/** Shared selectors for top-level overlays (confirm dialogs, pickers, CDK overlays). */
export const TOP_OVERLAY_SELECTOR =
  '.confirm-overlay, .dtp-popover, .dropdown-overlay-panel, .tp-popover, .cdk-overlay-pane';

/** Returns true when a higher-priority overlay/popover is open above the current modal or drawer. */
export function hasBlockingTopOverlay(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(TOP_OVERLAY_SELECTOR));
}
