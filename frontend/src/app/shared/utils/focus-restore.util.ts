// =============================================================================
// shared/utils/focus-restore.util.ts — Accessible Focus Capture & Restore
// =============================================================================

export function captureFocus(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : null;
}

export function restoreFocus(target: HTMLElement | null | undefined): void {
  if (!target || typeof document === 'undefined') return;
  if (!document.body.contains(target)) return;
  requestAnimationFrame(() => {
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
  });
}
