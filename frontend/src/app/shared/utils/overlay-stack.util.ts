/** Lists and calendars opened from a field. */
const PICKER_SELECTOR = '.dtp-popover, .dropdown-overlay-panel, .tp-popover, .cdk-overlay-pane';
/** Shared selectors for top-level overlays (confirm dialogs, report preview, pickers, CDK overlays). */
export const TOP_OVERLAY_SELECTOR = `.confirm-overlay, .report-overlay, ${PICKER_SELECTOR}`;

/** Selectors for any open modal, drawer, lightbox, command palette, or full-screen editor. */
export const DIALOG_OVERLAY_SELECTOR =
  `${TOP_OVERLAY_SELECTOR}, .modal-overlay, .drawer-backdrop, .editor-overlay, .lightbox-overlay, .cp-overlay, .wiki-mdrawer-backdrop`;

/** Returns true when a list or a calendar is open: Escape closes that first. */
export function hasOpenPicker(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(PICKER_SELECTOR));
}

/** Returns true when a higher-priority overlay/popover is open above the current modal or drawer. */
export function hasBlockingTopOverlay(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(TOP_OVERLAY_SELECTOR));
}

/** Returns true when any dialog, drawer, palette, or full-screen editor is currently open. */
export function hasOpenDialogOrOverlay(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector(DIALOG_OVERLAY_SELECTOR));
}
