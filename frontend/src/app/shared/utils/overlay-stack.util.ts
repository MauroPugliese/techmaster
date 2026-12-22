/** Shared selectors for top-level overlays (confirm dialogs, pickers, CDK overlays). */
export const TOP_OVERLAY_SELECTOR =
  '.confirm-overlay, .dtp-popover, .dropdown-overlay-panel, .tp-popover, .cdk-overlay-pane';

/** Selectors for any open modal, drawer, lightbox, command palette, or full-screen editor. */
export const DIALOG_OVERLAY_SELECTOR =
  `${TOP_OVERLAY_SELECTOR}, .modal-overlay, .drawer-backdrop, .editor-overlay, .lightbox-overlay, .cp-overlay, .wiki-mdrawer-backdrop`;

/** Returns true when a higher-priority overlay/popover is open above the current modal or drawer. */
export function hasBlockingTopOverlay(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(TOP_OVERLAY_SELECTOR));
}

/** Returns true when any dialog, drawer, palette, or full-screen editor is currently open. */
export function hasOpenDialogOrOverlay(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(DIALOG_OVERLAY_SELECTOR));
}
