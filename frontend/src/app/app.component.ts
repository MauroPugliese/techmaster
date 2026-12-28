import { Component, HostListener, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';

const TEXT_ENTRY_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea, [contenteditable="true"]';

const NON_SELECT_CONTROL_SELECTOR =
  'button, select, summary, a.btn, a.nav-item, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"], .dropdown-trigger, .dropdown-option, .tp-trigger, .dtp-trigger, label';

@Component({
    selector: 'app-root',
    imports: [RouterOutlet],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<router-outlet />'
})
export class AppComponent {
  /** Block Chromium multi-click text-selection expansion on buttons, selects, and UI controls. */
  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDown(event: MouseEvent): void {
    if (event.detail <= 1 || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest(TEXT_ENTRY_SELECTOR)) return;
    if (target.closest(NON_SELECT_CONTROL_SELECTOR)) {
      event.preventDefault();
    }
  }
}
