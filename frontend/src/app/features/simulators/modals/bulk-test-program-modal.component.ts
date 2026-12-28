import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Output
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { ApiService, ToastService } from '../../../core/services/services';
import { SimulatorDailyShift, SimulatorShiftEntry } from '../../../core/models/interfaces';
import { DEFAULT_TEST_PROGRAMS, SHIFT_USAGE_STATUS_META } from '../simulator-helpers';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import { modalPanel, overlayBackdrop } from '../../../shared/animations';

@Component({
    selector: 'app-bulk-test-program-modal',
    imports: [FormsModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    animations: [overlayBackdrop, modalPanel],
    template: `
    @if (visible && shift) {
      <div class="modal-overlay" [@overlayBackdrop] (click)="onBackdropClick($event)">
        <div class="modal bulk-prog-modal" [@modalPanel] role="dialog" aria-modal="true" aria-label="Bulk Test Program Assignment" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <div>
              <h3>Bulk Test Program · {{ shift.shift_name }}</h3>
              <p class="bp-sub">Apply the same Test Program across multiple {{ stationLabel }}s or customize individually later</p>
            </div>
            <button type="button" class="btn btn-ghost btn-icon-only" (click)="close()" title="Close" aria-label="Close">
              <span class="btn-icon">close</span>
            </button>
          </div>
          <div class="modal-body">
            <div class="bp-program-card">
              <div class="form-group">
                <label class="form-label">Test Program</label>
                <div class="bp-input-row">
                  <input
                    type="text"
                    class="form-control"
                    [(ngModel)]="selectedProgram"
                    placeholder="Select below or type a program (e.g. Full, PMT, SMT)..."
                    maxlength="80" />
                    @if (selectedProgram) {
                      <button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        (click)="selectedProgram = ''"
                        title="Clear selection (set to None)">
                        Clear (None)
                      </button>
                    }
                  </div>
                </div>
                <div class="bp-presets">
                  <span class="bp-preset-lbl">Quick programs:</span>
                  @for (prog of presetPrograms; track trackByString($index, prog)) {
                    <button
                      type="button"
                      class="bp-preset-chip"
                      [class.active]="selectedProgram.trim().toLowerCase() === prog.toLowerCase()"
                      (click)="selectedProgram = prog">
                      {{ prog }}
                    </button>
                  }
                  <button
                    type="button"
                    class="bp-preset-chip is-clear"
                    [class.active]="!selectedProgram.trim()"
                    (click)="selectedProgram = ''">
                    None
                  </button>
                </div>
              </div>
              <div class="bp-station-sec">
                <div class="bp-sec-head">
                  <strong>Select Target Stations ({{ selectedIds.size }} / {{ shift.entries.length }})</strong>
                  <div class="bp-sel-btns">
                    <button type="button" class="btn btn-ghost btn-sm" (click)="selectAvailable()">Ready / In Use Only</button>
                    <button type="button" class="btn btn-ghost btn-sm" (click)="selectAll()">All</button>
                    <button type="button" class="btn btn-ghost btn-sm" (click)="clearAll()">Clear</button>
                  </div>
                </div>
                <div class="bp-check-grid">
                  @for (entry of shift.entries; track trackByEntryId($index, entry)) {
                    <label
                      class="bp-check-tile"
                      [class.checked]="isChecked(entry.simulator_id)"
                      [class.is-na]="entry.usage_status === 'NA'">
                      <input
                        type="checkbox"
                        [checked]="isChecked(entry.simulator_id)"
                        (change)="toggleStation(entry.simulator_id)" />
                        <div class="bp-tile-body">
                          <div class="bp-tile-top">
                            <span class="bp-tile-code bp-num">{{ entry.station?.name || entry.station?.code || ('ST-' + entry.simulator_id) }}</span>
                            <span
                              class="bp-st-dot-pill"
                              [style.background]="statusMeta(entry.usage_status).bg"
                              [style.color]="statusMeta(entry.usage_status).color">
                              {{ statusMeta(entry.usage_status).label }}
                            </span>
                          </div>
                          <div class="bp-tile-prog">
                            Current:
                            <strong [class.has-prog]="!!entry.test_program">{{ entry.test_program || 'None' }}</strong>
                          </div>
                        </div>
                      </label>
                    }
                  </div>
                </div>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-ghost" (click)="close()">Cancel</button>
                <button
                  type="button"
                  class="btn btn-primary"
                  [disabled]="saving || selectedIds.size === 0"
                  (click)="applyBulk()">
                  <span class="btn-icon">done_all</span>
                  {{ saving ? 'Applying…' : (selectedProgram.trim() ? ('Apply "' + selectedProgram.trim() + '" to ' + selectedIds.size + ' Stations') : ('Clear Program on ' + selectedIds.size + ' Stations')) }}
                </button>
              </div>
            </div>
          </div>
        }
    `,
    styles: [`
    .bulk-prog-modal { max-width: 700px; width: 95vw; font-family: var(--font-sans); }
    .bp-num { font-variant-numeric: tabular-nums; }
    .bp-sub { margin: 2px 0 0; font-size: 0.8rem; color: var(--text-muted); }
    .bp-program-card {
      padding: 16px;
      border-radius: var(--radius-md);
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      margin-bottom: 16px;
      .form-group { margin-bottom: 10px; }
    }
    .bp-input-row { display: flex; align-items: center; gap: 8px; }
    .bp-presets { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .bp-preset-lbl { font-size: 0.74rem; font-weight: 700; color: var(--text-muted); }
    .bp-preset-chip {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-secondary);
      border-radius: var(--radius-pill);
      padding: 4px 12px;
      font-family: var(--font-sans);
      font-size: 0.76rem;
      font-weight: 700;
      cursor: pointer;
      transition: var(--transition);
      &:hover { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
      &.active { border-color: var(--primary); background: var(--primary); color: #fff; }
      &.is-clear { color: var(--text-muted); }
      &.is-clear.active { background: #475569; border-color: #475569; color: #fff; }
    }
    .bp-sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      font-size: 0.85rem;
      color: var(--text-primary);
    }
    .bp-sel-btns { display: flex; align-items: center; gap: 4px; }
    .bp-check-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
      gap: 8px;
      max-height: 36vh;
      overflow-y: auto;
      padding: 2px;
    }
    .bp-check-tile {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 9px 10px;
      border-radius: var(--radius-md);
      border: 1.5px solid var(--border);
      background: var(--surface);
      cursor: pointer;
      transition: var(--transition);

      input[type="checkbox"] {
        margin-top: 3px;
        width: 16px;
        height: 16px;
        accent-color: var(--primary);
        flex-shrink: 0;
      }
      &.checked {
        border-color: var(--primary);
        background: var(--primary-soft);
      }
      &.is-na {
        border-color: var(--danger-border);
        background: var(--danger-bg);
      }
    }
    .bp-tile-body { min-width: 0; flex: 1; }
    .bp-tile-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .bp-tile-code { font-size: 0.8rem; font-weight: 700; color: var(--text-primary); }
    .bp-st-dot-pill {
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 0.66rem;
      font-weight: 700;
    }
    .bp-tile-prog {
      font-size: 0.72rem;
      color: var(--text-muted);
      margin-top: 3px;
      strong { color: var(--text-subtle); font-weight: 600; }
      strong.has-prog { color: var(--primary); font-weight: 700; }
    }
    @media (max-width: 640px) {
      .bulk-prog-modal { width: 100%; max-width: 100%; }
      .bp-check-grid { grid-template-columns: 1fr; max-height: none; }
      .bp-input-row, .bp-sel-btns { flex-wrap: wrap; }
      .bp-preset-chip { min-height: 36px; }
      .bp-tile-code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    }
  `]
})
export class BulkTestProgramModalComponent {
  @Output() applied = new EventEmitter<{ test_program: string | null }>();

  visible = false;
  saving = false;
  shift: SimulatorDailyShift | null = null;
  stationLabel = 'Test Place';
  selectedProgram = 'Full';
  presetPrograms: string[] = [...DEFAULT_TEST_PROGRAMS];
  selectedIds = new Set<number>();

  constructor(
    private api: ApiService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (hasBlockingTopOverlay()) return;
    if (this.visible) this.close();
  }

  open(opts: { shift: SimulatorDailyShift; stationKindLabel?: string; programOptions?: string[] }): void {
    this.shift = opts.shift;
    this.stationLabel = opts.stationKindLabel || 'Test Place';
    const seen = new Map<string, string>();
    for (const p of [...DEFAULT_TEST_PROGRAMS, ...(opts.programOptions || [])]) {
      const cleaned = String(p || '').trim();
      if (cleaned && !seen.has(cleaned.toLowerCase())) {
        seen.set(cleaned.toLowerCase(), cleaned);
      }
    }
    this.presetPrograms = [...seen.values()];
    if (!this.selectedProgram) {
      this.selectedProgram = this.presetPrograms[0] || 'Full';
    }
    this.selectAvailable();
    this.visible = true;
    this.cdr.markForCheck();
  }

  close(): void {
    this.visible = false;
    this.cdr.markForCheck();
  }

  onBackdropClick(e: MouseEvent): void {
    if ((e.target as HTMLElement).classList.contains('modal-overlay')) {
      this.close();
    }
  }

  selectAvailable(): void {
    this.selectedIds.clear();
    for (const e of this.shift?.entries || []) {
      if (e.usage_status !== 'NA') {
        this.selectedIds.add(Number(e.simulator_id));
      }
    }
    this.cdr.markForCheck();
  }

  selectAll(): void {
    this.selectedIds.clear();
    for (const e of this.shift?.entries || []) {
      this.selectedIds.add(Number(e.simulator_id));
    }
    this.cdr.markForCheck();
  }

  clearAll(): void {
    this.selectedIds.clear();
    this.cdr.markForCheck();
  }

  isChecked(simId: number): boolean {
    return this.selectedIds.has(Number(simId));
  }

  toggleStation(simId: number): void {
    const id = Number(simId);
    if (this.selectedIds.has(id)) this.selectedIds.delete(id);
    else this.selectedIds.add(id);
    this.cdr.markForCheck();
  }

  applyBulk(): void {
    if (!this.shift || this.saving || this.selectedIds.size === 0) return;
    this.saving = true;
    this.cdr.markForCheck();

    const normalizedProgram = this.selectedProgram.trim() || null;
    const payload = {
      test_program: normalizedProgram,
      simulator_ids: [...this.selectedIds]
    };

    this.api.post<any>(`/simulators/daily-sheet/shifts/${this.shift.id}/bulk-program`, payload).subscribe({
      next: () => {
        this.saving = false;
        this.visible = false;
        this.toast.success(
          normalizedProgram
            ? `Applied "${normalizedProgram}" to ${this.selectedIds.size} station(s) in ${this.shift?.shift_name}.`
            : `Cleared Test Program on ${this.selectedIds.size} station(s) in ${this.shift?.shift_name}.`
        );
        this.applied.emit({ test_program: normalizedProgram });
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.saving = false;
        this.toast.error(err?.error?.message || 'Failed to apply bulk Test Program.');
        this.cdr.markForCheck();
      }
    });
  }

  statusMeta(st: any) {
    return (SHIFT_USAGE_STATUS_META as any)[st || 'READY'] || SHIFT_USAGE_STATUS_META.READY;
  }

  trackByEntryId(_: number, e: SimulatorShiftEntry): number {
    return e.id;
  }

  trackByString(_: number, val: string): string {
    return val;
  }
}
