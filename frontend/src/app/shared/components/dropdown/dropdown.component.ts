import {
  AfterContentInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ContentChildren,
  ElementRef,
  EventEmitter,
  forwardRef,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  QueryList,
  TemplateRef,
  ViewChild,
  ViewContainerRef,
} from '@angular/core';

import { NgTemplateOutlet } from '@angular/common';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { ConnectedPosition, Overlay, OverlayModule, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { Subscription } from 'rxjs';
import { MotionEnterDirective } from '../../animations';

interface CustomDropdownEntry {
  value: string;
  label: string;
}

const DROPDOWN_POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 5 },
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 5 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -5 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -5 },
];

@Component({
  selector: 'app-dropdown-option',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<ng-template><ng-content></ng-content></ng-template>`,
})
export class DropdownOptionComponent implements OnChanges, OnDestroy {
  @Input() value: unknown;
  @Input() disabled = false;
  @Input() label = '';
  /** Optional extra keywords (e.g. part number, SKU, serial number) matched by live search. */
  @Input() searchText = '';
  @ViewChild(TemplateRef, { static: true }) templateRef!: TemplateRef<unknown>;

  private hasNgValue = false;
  private ngValueInternal: unknown;
  private cachedDisplayText: string | null = null;

  @Input('ngValue')
  set ngValue(value: unknown) {
    this.hasNgValue = true;
    this.ngValueInternal = value;
  }

  constructor(private host: ElementRef<HTMLElement>) {}

  ngOnChanges(): void {
    this.cachedDisplayText = null;
  }

  ngOnDestroy(): void {
    this.cachedDisplayText = null;
  }

  invalidateTextCache(): void {
    this.cachedDisplayText = null;
  }

  get actualValue(): unknown {
    return this.hasNgValue ? this.ngValueInternal : this.value;
  }

  get displayText(): string {
    const explicitLabel = this.label.trim();
    if (explicitLabel) {
      return explicitLabel;
    }

    if (this.cachedDisplayText !== null) {
      return this.cachedDisplayText;
    }

    const templateText = this.resolveTemplateText();
    if (templateText) {
      this.cachedDisplayText = templateText;
      return templateText;
    }

    const text = (this.host.nativeElement.textContent ?? '').replace(/\s+/g, ' ').trim();
    this.cachedDisplayText = text;
    return text;
  }

  get searchableText(): string {
    return `${this.displayText} ${this.searchText || ''}`.toLowerCase();
  }

  private resolveTemplateText(): string {
    const view = this.templateRef.createEmbeddedView({} as never);
    view.detectChanges();

    const text = view.rootNodes
      .map(node => (node.textContent ?? '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    view.destroy();
    return text;
  }
}

@Component({
    selector: 'app-dropdown',
    imports: [FormsModule, NgTemplateOutlet, OverlayModule, MotionEnterDirective],
    providers: [
        {
            provide: NG_VALUE_ACCESSOR,
            useExisting: forwardRef(() => DropdownComponent),
            multi: true,
        },
    ],
    template: `
    <div class="dropdown-shell" [class.open]="open" [class.disabled]="disabled">
      <button
        #triggerOrigin
        type="button"
        class="dropdown-trigger"
        [disabled]="disabled"
        [attr.aria-expanded]="open"
        [attr.aria-label]="ariaLabel || placeholder"
        [title]="selectedLabel || placeholder"
        (click)="toggle($event)"
        (blur)="handleBlur()"
        (keydown)="handleTriggerKeydown($event)">
        <span class="dropdown-value" [class.placeholder]="!selectedLabel">
          {{ selectedLabel || placeholder }}
        </span>
        <span class="dropdown-icon">expand_more</span>
      </button>
    </div>
    
    <ng-template #panelTpl>
      <div
        class="dropdown-overlay-panel"
        appMotionEnter="down"
        [motionDistance]="6"
        [motionScale]="0.97"
        motionSpring="snappy"
        [style.minWidth.px]="panelMinWidth"
        (click)="$event.stopPropagation()"
        (keydown)="handlePanelKeydown($event)">
    
        <!-- Live Search Bar -->
        @if (showSearchBar) {
          <div class="dropdown-search-wrap">
            <span class="dropdown-search-ico">search</span>
            <input
              #searchInput
              type="text"
              class="dropdown-search-input"
              [(ngModel)]="searchQuery"
              (ngModelChange)="onSearchChange()"
              [placeholder]="searchPlaceholder"
              aria-label="Filter dropdown options" />
              @if (searchQuery) {
                <button
                  type="button"
                  class="dropdown-search-clear"
                  (click)="clearSearch()"
                  title="Clear search">
                  <span>close</span>
                </button>
              }
            </div>
          }
    
          <!-- Option List -->
          <div class="dropdown-options-scroll">
            @for (option of filteredOptions; track trackByOption(index, option); let index = $index) {
              <button
                type="button"
                class="dropdown-item"
                [class.selected]="isSelected(option.actualValue)"
                [class.active]="index === activeIndex"
                [disabled]="option.disabled"
                (click)="selectOption(option, $event)"
                (mouseenter)="activeIndex = index">
                <span class="dropdown-item-label">
                  <ng-container [ngTemplateOutlet]="option.templateRef"></ng-container>
                </span>
                @if (isSelected(option.actualValue)) {
                  <span class="dropdown-item-check">check</span>
                }
              </button>
            }
    
            <!-- Locally Created Custom Options -->
            @for (custom of filteredCustomOptions; track trackByCustom(ci, custom); let ci = $index) {
              <button
                type="button"
                class="dropdown-item dropdown-item-custom"
                [class.selected]="isSelected(custom.value)"
                [class.active]="(filteredOptions.length + ci) === activeIndex"
                (click)="selectCustomOption(custom, $event)"
                (mouseenter)="activeIndex = filteredOptions.length + ci">
                <span class="dropdown-item-label">{{ custom.label }}</span>
                @if (isSelected(custom.value)) {
                  <span class="dropdown-item-check">check</span>
                }
              </button>
            }
    
            @if (filteredOptions.length === 0 && filteredCustomOptions.length === 0) {
              <div class="dropdown-empty">
                No matching items found.
              </div>
            }
          </div>
    
          <!-- Inline "+ Create New" Footer -->
          @if (creatable) {
            <div class="dropdown-create-footer">
              @if (canQuickCreateFromSearch && !showInlineCreate) {
                <button
                  type="button"
                  class="dropdown-create-quick-btn"
                  (click)="commitCreate(searchQuery)">
                  <span class="dropdown-create-ico">add_circle</span>
                  <span class="dropdown-create-txt">{{ createLabel }}: <strong>"{{ searchQuery.trim() }}"</strong></span>
                </button>
              }
              @if (!canQuickCreateFromSearch && !showInlineCreate) {
                <button
                  type="button"
                  class="dropdown-create-trigger-btn"
                  (click)="openInlineCreate($event)">
                  <span class="dropdown-create-ico">add</span>
                  <span>{{ createLabel }}</span>
                </button>
              }
              @if (showInlineCreate) {
                <div class="dropdown-create-form">
                  <input
                    #createInput
                    type="text"
                    class="dropdown-create-input"
                    [(ngModel)]="newOptionDraft"
                    [placeholder]="createPlaceholder"
                    (keydown.enter)="$event.preventDefault(); commitCreate(newOptionDraft)"
                    (keydown.escape)="$event.stopPropagation(); showInlineCreate = false" />
                    <button
                      type="button"
                      class="dropdown-create-save"
                      [disabled]="!newOptionDraft.trim()"
                      (click)="commitCreate(newOptionDraft)">
                      Add
                    </button>
                  </div>
                }
              </div>
            }
          </div>
        </ng-template>
    `,
    styles: [`
    :host {
      display: block;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      position: relative;
    }

    :host(.form-control) {
      padding: 0;
      border: 0;
      border-radius: 0;
      background: transparent;
      box-shadow: none;
      min-height: 0;
      height: auto;
    }

    :host(.form-control):focus {
      box-shadow: none;
    }

    .dropdown-shell {
      position: relative;
      width: 100%;
      min-width: 0;
      max-width: 100%;
    }

    .dropdown-trigger {
      width: 100%;
      min-width: 0;
      max-width: 100%;
      min-height: 40px;
      height: auto;
      padding: 8px 12px;
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-sm);
      font-family: var(--font-sans);
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--text-primary);
      background: var(--surface);
      text-align: left;
      cursor: pointer;
      transition: var(--transition);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .dropdown-trigger:hover:not(:disabled) {
      border-color: var(--text-subtle);
      background: var(--surface-subtle);
    }

    .dropdown-trigger:focus-visible,
    .dropdown-shell.open .dropdown-trigger {
      border-color: var(--border-focus);
      box-shadow: var(--ring-focus);
      outline: none;
    }

    .dropdown-trigger:disabled {
      background: var(--surface-alt);
      cursor: not-allowed;
    }

    /* Full readable wrapping inside forms & dialogs so long labels are never cut off */
    .dropdown-value {
      min-width: 0;
      flex: 1;
      white-space: normal;
      overflow-wrap: break-word;
      word-break: break-word;
      line-height: 1.3;
    }

    .dropdown-value.placeholder {
      color: var(--text-subtle);
    }

    /* Keep toolbar / compact table selects single-line to preserve row height */
    :host(.table-page-size-select) .dropdown-value,
    :host(.select-compact) .dropdown-value,
    :host(.lead-dd) .dropdown-value,
    :host(.ops-filter-select) .dropdown-value,
    :host(.sim-filter-select) .dropdown-value,
    :host(.sim-card-status-dd) .dropdown-value,
    :host(.sim-nowrap-dd) .dropdown-value,
    :host(.ctrl-sm) .dropdown-value,
    :host(.ctrl-sort) .dropdown-value,
    :host(.status-select) .dropdown-value {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .dropdown-icon,
    .dropdown-item-check {
      font-family: var(--font-icon);
      font-style: normal;
      font-size: 18px;
      line-height: 1;
      flex: 0 0 auto;
    }

    .dropdown-icon {
      color: var(--text-muted);
      transition: transform 0.2s ease, color 0.16s ease;
    }

    .dropdown-shell.open .dropdown-icon {
      color: var(--primary);
      transform: rotate(180deg);
    }

    :host(.table-page-size-select) .dropdown-trigger,
    :host(.select-compact) .dropdown-trigger {
      min-height: 32px;
      padding-top: 4px;
      padding-bottom: 4px;
    }

    /* ── CDK Overlay Panel (never clipped by modal/card overflow) ─────────── */
    .dropdown-overlay-panel {
      display: flex;
      flex-direction: column;
      width: max-content;
      max-width: min(560px, calc(100vw - 24px));
      max-height: min(360px, calc(100vh - 32px));
      background: var(--surface, #ffffff);
      border: 1px solid rgba(15, 23, 42, 0.08);
      border-radius: 20px;
      box-shadow: var(--shadow-lg), 0 0 0 1px rgba(15, 23, 42, 0.04);
      overflow: hidden;
      font-family: var(--font-sans);
      transform-origin: top left;
    }

    .dropdown-search-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border, #e4e8f0);
      background: var(--surface-subtle, #f8fafc);
      flex-shrink: 0;
    }

    .dropdown-search-ico {
      font-family: var(--font-icon);
      font-size: 17px;
      color: var(--text-subtle, #7c8798);
      flex-shrink: 0;
    }

    .dropdown-search-input {
      flex: 1;
      min-width: 140px;
      border: none;
      background: transparent;
      font-family: var(--font-sans);
      font-size: 0.84rem;
      color: var(--text-primary, #0f172a);
      outline: none;
    }

    .dropdown-search-clear {
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 50%;
      background: transparent;
      color: var(--text-subtle, #7c8798);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .dropdown-search-clear span {
      font-family: var(--font-icon);
      font-size: 15px;
    }

    .dropdown-search-clear:hover {
      background: var(--surface-alt, #f1f5f9);
      color: var(--text-primary, #0f172a);
    }

    .dropdown-options-scroll {
      overflow-y: auto;
      padding: 6px;
      flex: 1 1 auto;
      min-height: 0;
      scroll-behavior: smooth;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(148, 163, 184, 0.45) transparent;
    }

    .dropdown-options-scroll::-webkit-scrollbar { width: 6px; }
    .dropdown-options-scroll::-webkit-scrollbar-track { background: transparent; }
    .dropdown-options-scroll::-webkit-scrollbar-thumb {
      background: rgba(148, 163, 184, 0.42);
      border-radius: 999px;
    }

    .dropdown-item {
      width: 100%;
      min-width: 100%;
      border: 0;
      background: transparent;
      border-radius: 12px;
      color: var(--text-secondary, #334155);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-family: var(--font-sans);
      font-size: 0.875rem;
      line-height: 1.35;
      padding: 8px 11px;
      text-align: left;
      transition: background 0.12s ease, color 0.12s ease;
    }

    .dropdown-item:hover:not(:disabled),
    .dropdown-item.active:not(:disabled) {
      background: var(--surface-hover, #f4f6fa);
      color: var(--text-primary, #0f172a);
    }

    .dropdown-item.selected {
      background: var(--primary-soft, #eff6ff);
      color: var(--primary, #2563eb);
      font-weight: 600;
    }

    .dropdown-item:disabled {
      color: var(--text-subtle, #7c8798);
      cursor: not-allowed;
    }

    .dropdown-item-label {
      min-width: 0;
      flex: 1;
      white-space: normal;
      overflow-wrap: break-word;
      word-break: break-word;
      line-height: 1.35;
    }

    .dropdown-item-check {
      color: var(--primary, #2563eb);
    }

    .dropdown-empty {
      padding: 14px 12px;
      text-align: center;
      font-size: 0.82rem;
      color: var(--text-muted, #5b6678);
    }

    .dropdown-create-footer {
      border-top: 1px solid var(--border, #e4e8f0);
      background: var(--surface-subtle, #f8fafc);
      padding: 6px;
      flex-shrink: 0;
    }

    .dropdown-create-trigger-btn,
    .dropdown-create-quick-btn {
      width: 100%;
      border: 1px dashed var(--primary-border, #bfdbfe);
      border-radius: 12px;
      background: var(--primary-soft, #eff6ff);
      color: var(--primary, #2563eb);
      font-family: var(--font-sans);
      font-size: 0.82rem;
      font-weight: 700;
      padding: 7px 10px;
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      text-align: left;
      transition: background 0.12s ease, border-color 0.12s ease;
    }

    .dropdown-create-trigger-btn:hover,
    .dropdown-create-quick-btn:hover {
      background: var(--surface, #ffffff);
      border-style: solid;
      border-color: var(--primary, #2563eb);
    }

    .dropdown-create-ico {
      font-family: var(--font-icon);
      font-size: 16px;
      flex-shrink: 0;
    }

    .dropdown-create-txt {
      white-space: normal;
      overflow-wrap: break-word;
    }

    .dropdown-create-form {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .dropdown-create-input {
      flex: 1;
      min-width: 140px;
      height: 32px;
      padding: 0 9px;
      border: 1px solid var(--border-focus, #2563eb);
      border-radius: var(--radius-xs, 6px);
      background: var(--surface, #ffffff);
      font-family: var(--font-sans);
      font-size: 0.83rem;
      color: var(--text-primary, #0f172a);
      outline: none;
    }

    .dropdown-create-save {
      height: 32px;
      padding: 0 12px;
      border: none;
      border-radius: var(--radius-xs, 6px);
      background: var(--primary, #2563eb);
      color: #ffffff;
      font-family: var(--font-sans);
      font-size: 0.8rem;
      font-weight: 700;
      cursor: pointer;
      flex-shrink: 0;
    }

    .dropdown-create-save:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    @media (max-width: 1024px) and (pointer: coarse) {
      .dropdown-item {
        min-height: 42px;
        padding: 9px 12px;
      }

      .dropdown-search-clear {
        width: 32px;
        height: 32px;
      }
    }

    @media (max-width: 768px) {
      .dropdown-overlay-panel {
        max-height: min(360px, calc(100dvh - 96px));
      }

      .dropdown-search-input,
      .dropdown-create-input {
        font-size: 16px;
      }

      .dropdown-item {
        min-height: 44px;
        padding: 10px 12px;
      }

      .dropdown-search-wrap {
        padding: 10px 12px;
      }

      .dropdown-search-clear {
        width: 32px;
        height: 32px;
      }

      .dropdown-create-input,
      .dropdown-create-save {
        height: 40px;
      }

      .dropdown-create-trigger-btn,
      .dropdown-create-quick-btn {
        min-height: 42px;
        padding: 9px 12px;
      }

      :host(.table-page-size-select) .dropdown-trigger,
      :host(.select-compact) .dropdown-trigger {
        min-height: 38px;
      }
    }
  `],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class DropdownComponent implements ControlValueAccessor, AfterContentInit, OnDestroy {
  @Input() placeholder = 'Select an option';
  @Input() ariaLabel = '';
  @Input() searchable: boolean | null = null;
  @Input() searchPlaceholder = 'Search…';
  @Input() creatable = false;
  @Input() createLabel = 'Add new option';
  @Input() createPlaceholder = 'Type new value…';
  /** Optional key to persist locally created string options in localStorage. */
  @Input() storageKey = '';

  @Output() change = new EventEmitter<unknown>();
  @Output() createOption = new EventEmitter<string>();

  @ContentChildren(DropdownOptionComponent) options!: QueryList<DropdownOptionComponent>;
  @ViewChild('triggerOrigin', { static: true }) triggerOrigin!: ElementRef<HTMLElement>;
  @ViewChild('panelTpl', { static: true }) panelTpl!: TemplateRef<unknown>;
  @ViewChild('searchInput') searchInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('createInput') createInputRef?: ElementRef<HTMLInputElement>;

  disabled = false;
  open = false;
  activeIndex = -1;
  selectedLabel = '';
  panelMinWidth = 220;

  searchQuery = '';
  showInlineCreate = false;
  newOptionDraft = '';
  canQuickCreateFromSearch = false;

  filteredOptions: DropdownOptionComponent[] = [];
  customOptions: CustomDropdownEntry[] = [];
  filteredCustomOptions: CustomDropdownEntry[] = [];

  private internalValue: unknown;
  private overlayRef: OverlayRef | null = null;
  private overlaySubs = new Subscription();
  private contentSub?: Subscription;
  private focusTimer: ReturnType<typeof setTimeout> | null = null;
  private onChange: (value: unknown) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  constructor(
    private overlay: Overlay,
    private vcr: ViewContainerRef,
    private cdr: ChangeDetectorRef,
  ) {}

  trackByOption = (_: number, opt: DropdownOptionComponent): unknown => opt.actualValue;
  trackByCustom = (_: number, custom: CustomDropdownEntry): string => custom.value;

  ngAfterContentInit(): void {
    this.loadStoredCustomOptions();
    this.contentSub = this.options.changes.subscribe(() => {
      this.optionList.forEach(o => o.invalidateTextCache());
      this.rebuildFiltered();
      this.syncActiveIndex();
      this.syncSelectedLabel();
      this.cdr.markForCheck();
    });
    this.rebuildFiltered();
    this.syncActiveIndex();
    this.syncSelectedLabel();
  }

  ngOnDestroy(): void {
    this.closePanel();
    this.contentSub?.unsubscribe();
  }

  get optionList(): DropdownOptionComponent[] {
    return this.options?.toArray() ?? [];
  }

  get showSearchBar(): boolean {
    if (this.searchable === true) return true;
    if (this.searchable === false) return false;
    return this.creatable || this.optionList.length >= 7;
  }

  writeValue(value: unknown): void {
    this.internalValue = value;
    this.syncActiveIndex();
    this.syncSelectedLabel();
    this.cdr.markForCheck();
  }

  registerOnChange(fn: (value: unknown) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled = disabled;
    if (disabled && this.open) {
      this.closePanel();
    }
    this.cdr.markForCheck();
  }

  toggle(event: Event): void {
    event.stopPropagation();
    if (this.disabled) return;
    if (this.open) {
      this.closePanel();
    } else {
      this.openPanel();
    }
  }

  openPanel(): void {
    if (this.disabled || this.open) return;

    const triggerWidth = this.triggerOrigin?.nativeElement?.getBoundingClientRect().width || 220;
    const maxW = typeof window !== 'undefined' ? Math.max(180, window.innerWidth - 24) : 560;
    this.panelMinWidth = Math.min(Math.max(Math.round(triggerWidth), 200), maxW);
    this.searchQuery = '';
    this.showInlineCreate = false;
    this.newOptionDraft = '';
    this.rebuildFiltered();
    this.syncActiveIndex();

    const positionStrategy = this.overlay
      .position()
      .flexibleConnectedTo(this.triggerOrigin)
      .withPositions(DROPDOWN_POSITIONS)
      .withFlexibleDimensions(false)
      .withPush(true)
      .withViewportMargin(16);

    this.overlayRef = this.overlay.create({
      positionStrategy,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
    });

    this.overlaySubs.unsubscribe();
    this.overlaySubs = new Subscription();

    this.overlaySubs.add(
      this.overlayRef.backdropClick().subscribe(() => this.closePanel())
    );
    this.overlaySubs.add(
      this.overlayRef.keydownEvents().subscribe((ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          this.closePanel(true);
        }
      })
    );

    const portal = new TemplatePortal(this.panelTpl, this.vcr);
    this.overlayRef.attach(portal);
    this.open = true;
    this.cdr.markForCheck();
    this.scrollActiveIntoView();

    const isCoarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (this.showSearchBar && !isCoarse) {
      this.scheduleFocus(() => this.searchInputRef?.nativeElement?.focus());
    }
  }

  closePanel(restoreFocus = false): void {
    if (this.focusTimer) {
      clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
    this.overlaySubs.unsubscribe();
    this.overlaySubs = new Subscription();
    if (this.overlayRef) {
      this.overlayRef.dispose();
      this.overlayRef = null;
    }
    if (this.open) {
      this.open = false;
      this.showInlineCreate = false;
      this.searchQuery = '';
      this.onTouched();
      this.cdr.markForCheck();
      if (restoreFocus) {
        this.triggerOrigin?.nativeElement?.focus();
      }
    }
  }

  onSearchChange(): void {
    this.rebuildFiltered();
    const firstEnabled = this.filteredOptions.findIndex(o => !o.disabled);
    if (firstEnabled >= 0) {
      this.activeIndex = firstEnabled;
    } else if (this.filteredCustomOptions.length > 0) {
      this.activeIndex = this.filteredOptions.length;
    } else {
      this.activeIndex = -1;
    }
    this.cdr.markForCheck();
  }

  clearSearch(): void {
    this.searchQuery = '';
    this.onSearchChange();
    this.searchInputRef?.nativeElement?.focus();
  }

  openInlineCreate(event: Event): void {
    event.stopPropagation();
    this.showInlineCreate = true;
    this.newOptionDraft = this.searchQuery.trim();
    this.cdr.markForCheck();
    this.scheduleFocus(() => this.createInputRef?.nativeElement?.focus());
  }

  commitCreate(rawValue: string): void {
    const label = String(rawValue || '').trim();
    if (!label) return;

    if (this.createOption.observed) {
      // Delegate creation to parent component (persists to DB and updates option list)
      this.closePanel(true);
      this.createOption.emit(label);
      return;
    }

    // Self-managed local creation mode: append to dropdown list, persist & select
    const existing = this.optionList.find(o => o.displayText.toLowerCase() === label.toLowerCase());
    if (existing) {
      this.selectOption(existing);
      return;
    }

    let custom = this.customOptions.find(c => c.label.toLowerCase() === label.toLowerCase());
    if (!custom) {
      custom = { value: label, label };
      this.customOptions = [...this.customOptions, custom];
      this.saveStoredCustomOptions();
    }
    this.selectCustomOption(custom);
  }

  selectOption(option: DropdownOptionComponent, event?: Event, restoreFocus = false): void {
    event?.stopPropagation();
    if (option.disabled) return;

    this.internalValue = option.actualValue;
    this.onChange(this.internalValue);
    this.onTouched();
    this.change.emit(this.internalValue);
    this.closePanel(restoreFocus);
    this.syncSelectedLabel();
    this.cdr.markForCheck();
  }

  selectCustomOption(custom: CustomDropdownEntry, event?: Event, restoreFocus = false): void {
    event?.stopPropagation();
    this.internalValue = custom.value;
    this.onChange(this.internalValue);
    this.onTouched();
    this.change.emit(this.internalValue);
    this.closePanel(restoreFocus);
    this.syncSelectedLabel();
    this.cdr.markForCheck();
  }

  isSelected(value: unknown): boolean {
    return this.valuesMatch(value, this.internalValue);
  }

  handleBlur(): void {
    if (!this.open) {
      this.onTouched();
    }
  }

  private selectByActiveIndex(restoreFocus: boolean): boolean {
    if (this.activeIndex < 0) return false;
    if (this.activeIndex < this.filteredOptions.length) {
      const opt = this.filteredOptions[this.activeIndex];
      if (opt && !opt.disabled) {
        this.selectOption(opt, undefined, restoreFocus);
        return true;
      }
      return false;
    }
    const customIdx = this.activeIndex - this.filteredOptions.length;
    const custom = this.filteredCustomOptions[customIdx];
    if (custom) {
      this.selectCustomOption(custom, undefined, restoreFocus);
      return true;
    }
    return false;
  }

  handleTriggerKeydown(event: KeyboardEvent): void {
    if (this.disabled) return;

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!this.open) {
        this.openPanel();
      } else {
        this.selectByActiveIndex(true);
      }
      return;
    }

    if (event.key === 'Escape') {
      this.closePanel(true);
      return;
    }

    if (event.key === 'Home' && this.open) {
      event.preventDefault();
      this.jumpActiveEdge('start');
      return;
    }

    if (event.key === 'End' && this.open) {
      event.preventDefault();
      this.jumpActiveEdge('end');
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open) {
        this.openPanel();
      }
      this.moveActiveIndex(event.key === 'ArrowDown' ? 1 : -1);
    }
  }

  handlePanelKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.moveActiveIndex(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      this.jumpActiveEdge('start');
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      this.jumpActiveEdge('end');
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.closePanel(true);
      return;
    }
    if (event.key === 'Enter' && !this.showInlineCreate) {
      if (this.selectByActiveIndex(true)) {
        event.preventDefault();
      } else if (this.canQuickCreateFromSearch) {
        event.preventDefault();
        this.commitCreate(this.searchQuery);
      }
    }
  }

  private scheduleFocus(fn: () => void): void {
    if (this.focusTimer) clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => {
      this.focusTimer = null;
      fn();
    }, 0);
  }

  private rebuildFiltered(): void {
    const q = this.searchQuery.trim().toLowerCase();
    const list = this.optionList;
    this.filteredOptions = q
      ? list.filter(o => o.searchableText.includes(q))
      : list;
    this.filteredCustomOptions = q
      ? this.customOptions.filter(c => c.label.toLowerCase().includes(q))
      : this.customOptions;

    if (!this.creatable || !q) {
      this.canQuickCreateFromSearch = false;
    } else {
      const existsInOptions = list.some(o => o.displayText.toLowerCase() === q);
      const existsInCustom = this.customOptions.some(c => c.label.toLowerCase() === q);
      this.canQuickCreateFromSearch = !existsInOptions && !existsInCustom;
    }
  }

  private enabledNavigableIndices(): number[] {
    const indices: number[] = [];
    this.filteredOptions.forEach((option, index) => {
      if (!option.disabled) indices.push(index);
    });
    const base = this.filteredOptions.length;
    this.filteredCustomOptions.forEach((_, ci) => {
      indices.push(base + ci);
    });
    return indices;
  }

  private moveActiveIndex(step: number): void {
    const enabled = this.enabledNavigableIndices();
    if (!enabled.length) return;

    const currentIndex = enabled.indexOf(this.activeIndex);
    const nextPos = currentIndex === -1
      ? (step > 0 ? 0 : enabled.length - 1)
      : (currentIndex + step + enabled.length) % enabled.length;

    this.activeIndex = enabled[nextPos];
    this.cdr.markForCheck();
    this.scrollActiveIntoView();
  }

  private jumpActiveEdge(edge: 'start' | 'end'): void {
    const enabled = this.enabledNavigableIndices();
    if (!enabled.length) return;
    this.activeIndex = edge === 'start' ? enabled[0] : enabled[enabled.length - 1];
    this.cdr.markForCheck();
    this.scrollActiveIntoView();
  }

  private scrollActiveIntoView(): void {
    if (typeof requestAnimationFrame === 'undefined' || typeof document === 'undefined') return;
    requestAnimationFrame(() => {
      const el = document.querySelector('.dropdown-overlay-panel .dropdown-item.active') as HTMLElement | null;
      el?.scrollIntoView({ block: 'nearest' });
    });
  }

  private syncActiveIndex(): void {
    const selectedStandard = this.filteredOptions.findIndex(o => this.isSelected(o.actualValue) && !o.disabled);
    if (selectedStandard >= 0) {
      this.activeIndex = selectedStandard;
      return;
    }
    const selectedCustom = this.filteredCustomOptions.findIndex(c => this.isSelected(c.value));
    if (selectedCustom >= 0) {
      this.activeIndex = this.filteredOptions.length + selectedCustom;
      return;
    }
    const firstEnabled = this.filteredOptions.findIndex(o => !o.disabled);
    if (firstEnabled >= 0) {
      this.activeIndex = firstEnabled;
      return;
    }
    this.activeIndex = this.filteredCustomOptions.length > 0 ? this.filteredOptions.length : -1;
  }

  private syncSelectedLabel(): void {
    const matchedOption = this.optionList.find(o => this.valuesMatch(o.actualValue, this.internalValue));
    if (matchedOption) {
      this.selectedLabel = matchedOption.displayText;
      return;
    }

    const matchedCustom = this.customOptions.find(c => this.valuesMatch(c.value, this.internalValue));
    if (matchedCustom) {
      this.selectedLabel = matchedCustom.label;
      return;
    }

    this.selectedLabel = this.internalValue == null || this.internalValue === ''
      ? ''
      : String(this.internalValue);
  }

  private loadStoredCustomOptions(): void {
    if (!this.storageKey) return;
    try {
      const raw = localStorage.getItem(`smart_dd_${this.storageKey}`);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.customOptions = parsed
          .filter(x => x && typeof x.value === 'string' && typeof x.label === 'string')
          .slice(0, 50);
      }
    } catch {
      // ignore storage failure
    }
  }

  private saveStoredCustomOptions(): void {
    if (!this.storageKey) return;
    try {
      localStorage.setItem(`smart_dd_${this.storageKey}`, JSON.stringify(this.customOptions.slice(-50)));
    } catch {
      // ignore storage failure
    }
  }

  private valuesMatch(left: unknown, right: unknown): boolean {
    if (left === right) return true;
    if (left == null || right == null) return left === right;
    if (typeof left === 'object' || typeof right === 'object') return false;
    return String(left) === String(right);
  }
}
