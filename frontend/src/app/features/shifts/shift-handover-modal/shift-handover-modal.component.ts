import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ApiService } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmService } from '../../../core/services/confirm.service';
import { ToastService } from '../../../core/services/toast.service';
import { ShiftHandover } from '../../../core/models/interfaces';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { formatLocalYmd } from '../../../shared/components/datetime-picker/datetime-picker.utils';
import { modalPanel, overlayBackdrop } from '../../../shared/animations';

const SHIFT_CODE_LABELS: Record<string, string> = {
  SHIFT_1:   'Shift 1',
  SHIFT_2:   'Shift 2',
  DAY:       'Day Shift',
  NEXT_DAY:  'Next Day',
  NIGHT:     'Night Shift',
  MORNING:   'Morning',
  AFTERNOON: 'Afternoon'
};

@Component({
    selector: 'app-shift-handover-modal',
    imports: [CommonModule, FormsModule, DatePipe, DateTimePickerComponent, DropdownComponent, DropdownOptionComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    animations: [overlayBackdrop, modalPanel],
    template: `
    @if (visible) {
      <div class="modal-overlay" [@overlayBackdrop] (click)="onBackdropClick($event)">
        <div class="modal handover-modal" [@modalPanel] role="dialog" aria-modal="true" aria-label="Shift Handover Log" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <div>
              <h3>Shift Handover Log</h3>
              <p class="ho-sub">Test Devices status, open faults, actions for next shift or day &amp; safety notes</p>
            </div>
            <button type="button" class="btn btn-ghost btn-icon-only" (click)="closed.emit()" title="Close">
              <span class="btn-icon">close</span>
            </button>
          </div>
          <div class="modal-body">
            @if (auth.canWrite) {
              <div class="ho-form-card">
                <div class="ho-form-head">
                  <strong>New Handover Entry</strong>
                  <div class="ho-head-btns">
                    @if (showForm) {
                      <button type="button"
                        class="btn btn-secondary btn-sm"
                        [disabled]="prefilling"
                        (click)="prefillFromLiveStatus()"
                        title="Pull live Test Devices status and open maintenance faults">
                        <span class="btn-icon">sync</span>
                        {{ prefilling ? 'Loading…' : 'Auto-fill Live Status' }}
                      </button>
                    }
                    <button type="button" class="btn btn-ghost btn-sm" (click)="showForm = !showForm">
                      {{ showForm ? 'Hide Form' : 'New Entry' }}
                    </button>
                  </div>
                </div>
                @if (showForm) {
                  <div class="ho-form-grid">
                    <div class="form-row ho-shift-row">
                      <div class="form-group">
                        <label class="form-label">Date</label>
                        <app-datetime-picker
                          class="form-control ho-num"
                          mode="date"
                          [clearable]="false"
                          ariaLabel="Handover Date"
                          [(ngModel)]="shiftDateObj">
                        </app-datetime-picker>
                      </div>
                      <div class="form-group">
                        <label class="form-label">From</label>
                        <app-dropdown class="form-control" [(ngModel)]="form.from_shift_code" ariaLabel="From Shift">
                          <app-dropdown-option value="SHIFT_1">Shift 1</app-dropdown-option>
                          <app-dropdown-option value="SHIFT_2">Shift 2</app-dropdown-option>
                          <app-dropdown-option value="DAY">Day Shift</app-dropdown-option>
                          <app-dropdown-option value="NIGHT">Night Shift</app-dropdown-option>
                        </app-dropdown>
                      </div>
                      <div class="form-group">
                        <label class="form-label">To</label>
                        <app-dropdown class="form-control" [(ngModel)]="form.to_shift_code" ariaLabel="To Next Shift or Day">
                          <app-dropdown-option value="SHIFT_2">Shift 2</app-dropdown-option>
                          <app-dropdown-option value="NEXT_DAY">Next Day</app-dropdown-option>
                          <app-dropdown-option value="SHIFT_1">Shift 1</app-dropdown-option>
                          <app-dropdown-option value="NIGHT">Night Shift</app-dropdown-option>
                        </app-dropdown>
                      </div>
                    </div>
                    <div class="form-row">
                      <div class="form-group">
                        <label class="form-label">Test Devices Status</label>
                        <textarea class="form-control"
                          rows="2"
                          [(ngModel)]="form.simulators_status_summary"
                        placeholder="e.g. TP-01 to TP-10 operational; TP-04 powered off for PoE swap"></textarea>
                      </div>
                      <div class="form-group">
                        <label class="form-label">Open Faults / Issues</label>
                        <textarea class="form-control"
                          rows="2"
                          [(ngModel)]="form.open_drs_summary"
                        placeholder="e.g. TP-07 camera PSU intermittent (WO #14 in progress)"></textarea>
                      </div>
                    </div>
                    <div class="form-row">
                      <div class="form-group">
                        <label class="form-label">Actions for Next Shift / Day</label>
                        <textarea class="form-control"
                          rows="2"
                          [(ngModel)]="form.pending_actions"
                        placeholder="e.g. Verify TP-04 camera feed before 07:00 testing start"></textarea>
                      </div>
                      <div class="form-group">
                        <label class="form-label">Safety &amp; Power Notes</label>
                        <textarea class="form-control"
                          rows="2"
                          [(ngModel)]="form.safety_loto_notes"
                        placeholder="e.g. TP-04 rack unplugged during PSU swap — keep powered off"></textarea>
                      </div>
                    </div>
                    <div class="ho-form-actions">
                      <button type="button"
                        class="btn btn-primary btn-sm"
                        [disabled]="saving || !hasFormContent"
                        (click)="submitHandover()">
                        {{ saving ? 'Saving...' : 'Submit Handover' }}
                      </button>
                    </div>
                  </div>
                }
              </div>
            }
            @if (loading) {
              <div class="ho-empty">Loading shift handover log...</div>
            }
            @if (!loading && handovers.length === 0) {
              <div class="ho-empty">
                No shift handovers recorded yet. Log the first entry above to brief the next shift or next day.
              </div>
            }
            @if (!loading && handovers.length > 0) {
              <div class="ho-list">
                @for (h of handovers; track trackById($index, h)) {
                  <article class="ho-entry">
                    <div class="ho-entry-top">
                      <div class="ho-entry-meta">
                        <span class="ho-date-pill ho-num">{{ h.shift_date }}</span>
                        <strong class="ho-flow">{{ shiftCodeLabel(h.from_shift_code) }} &rarr; {{ shiftCodeLabel(h.to_shift_code) }}</strong>
                        <span class="ho-author">by {{ userLabel(h.author) }}</span>
                      </div>
                      <div class="ho-entry-actions">
                        @if (h.acknowledged_at) {
                          <span class="ho-ack-pill ho-num">
                            Acknowledged by {{ userLabel(h.acknowledger) }} · {{ h.acknowledged_at | date:'shortTime' }}
                          </span>
                        } @else {
                          @if (auth.canWrite && h.authored_by !== auth.currentUser?.id) {
                            <button
                              type="button"
                              class="btn btn-secondary btn-sm"
                              [disabled]="ackingId === h.id"
                              (click)="acknowledge(h)">
                              {{ ackingId === h.id ? 'Signing...' : 'Acknowledge' }}
                            </button>
                          }
                          @if (h.authored_by === auth.currentUser?.id) {
                            <span class="ho-wait-pill">
                              Awaiting sign-off
                            </span>
                          }
                        }
                        @if (canDeleteHandover(h)) {
                          <button
                            type="button"
                            class="btn btn-ghost btn-icon-only btn-sm ho-del-btn"
                            [disabled]="deletingId === h.id"
                            (click)="deleteHandover(h)"
                            title="Delete handover entry">
                            <span class="btn-icon">delete</span>
                          </button>
                        }
                      </div>
                    </div>
                    <div class="ho-notes-grid">
                      @if (h.simulators_status_summary) {
                        <div class="ho-note">
                          <span class="note-lbl">Test Devices Status</span>
                          <div>{{ h.simulators_status_summary }}</div>
                        </div>
                      }
                      @if (h.open_drs_summary) {
                        <div class="ho-note">
                          <span class="note-lbl">Open Faults / Issues</span>
                          <div>{{ h.open_drs_summary }}</div>
                        </div>
                      }
                      @if (h.pending_actions) {
                        <div class="ho-note">
                          <span class="note-lbl">Next Shift / Day Actions</span>
                          <div>{{ h.pending_actions }}</div>
                        </div>
                      }
                      @if (h.safety_loto_notes) {
                        <div class="ho-note is-loto">
                          <span class="note-lbl">Safety &amp; Power Notes</span>
                          <div>{{ h.safety_loto_notes }}</div>
                        </div>
                      }
                    </div>
                  </article>
                }
              </div>
            }
          </div>
        </div>
      </div>
    }
    `,
    styles: [`
    .handover-modal { max-width: 820px; width: 95vw; font-family: var(--font-sans); }
    .ho-num { font-variant-numeric: tabular-nums; }
    .ho-sub { margin: 2px 0 0; font-size: 0.8rem; color: var(--text-muted); }
    .ho-form-card { padding: 12px 14px; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--surface-subtle); margin-bottom: 14px; }
    .ho-form-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 0.88rem; color: var(--text-primary); }
    .ho-head-btns { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ho-form-grid { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; }
    .ho-shift-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .ho-form-actions { display: flex; justify-content: flex-end; }
    .ho-empty { padding: 28px; text-align: center; color: var(--text-muted); font-size: 0.86rem; }
    .ho-list { display: flex; flex-direction: column; gap: 10px; max-height: 46vh; overflow-y: auto; }
    .ho-entry { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); display: flex; flex-direction: column; gap: 8px; }
    .ho-entry-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .ho-entry-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.82rem; }
    .ho-entry-actions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ho-date-pill { padding: 2px 8px; border-radius: 6px; background: #0f172a; color: #f8fafc; font-size: 0.72rem; font-weight: 700; }
    .ho-flow { color: var(--text-primary); }
    .ho-author { color: var(--text-muted); font-size: 0.78rem; }
    .ho-ack-pill { padding: 3px 9px; border-radius: 999px; background: #dcfce7; color: #15803d; font-size: 0.73rem; font-weight: 700; }
    .ho-wait-pill { padding: 3px 9px; border-radius: 999px; background: #f1f5f9; color: #64748b; font-size: 0.72rem; font-weight: 600; }
    .ho-del-btn { color: var(--text-muted); }
    .ho-del-btn:hover { color: var(--danger); }
    .ho-notes-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 8px; }
    .ho-note { padding: 8px 10px; border-radius: var(--radius-xs); background: var(--surface-subtle); border: 1px solid var(--border); font-size: 0.79rem; }
    .ho-note.is-loto { background: #fffbeb; border-color: #fde68a; color: #92400e; }
    .note-lbl { display: block; font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); margin-bottom: 3px; }
    @media (max-width: 640px) {
      .handover-modal { width: 100%; max-width: 100%; }
      .ho-shift-row { grid-template-columns: 1fr; }
      .ho-list { max-height: none; overflow-y: visible; }
      .ho-notes-grid { grid-template-columns: 1fr; }
      .ho-entry-actions .btn { min-height: 36px; }
      .ho-form-actions .btn { width: 100%; justify-content: center; }
    }
  `]
})
export class ShiftHandoverModalComponent implements OnChanges, OnDestroy {
  private readonly destroy$ = new Subject<void>();

  @Input() visible = false;
  @Output() closed = new EventEmitter<void>();

  loading = false;
  saving = false;
  prefilling = false;
  ackingId: number | null = null;
  deletingId: number | null = null;
  showForm = true;
  handovers: ShiftHandover[] = [];

  shiftDateObj: Date | null = new Date();
  form = this.emptyForm();

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private confirm: ConfirmService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['visible'] && this.visible) {
      this.loadHandovers();
    }
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  get hasFormContent(): boolean {
    return Boolean(
      this.form.simulators_status_summary.trim() ||
      this.form.open_drs_summary.trim() ||
      this.form.pending_actions.trim() ||
      this.form.safety_loto_notes.trim()
    );
  }

  private emptyForm() {
    return {
      shift_date: formatLocalYmd(new Date()),
      from_shift_code: 'SHIFT_1',
      to_shift_code: 'SHIFT_2',
      simulators_status_summary: '',
      open_drs_summary: '',
      pending_actions: '',
      safety_loto_notes: ''
    };
  }

  loadHandovers(): void {
    this.loading = true;
    this.cdr.markForCheck();
    this.api.get<any>('/shifts/handovers').pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.handovers = res?.data || [];
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.cdr.markForCheck();
      }
    });
  }

  prefillFromLiveStatus(): void {
    if (this.prefilling) return;
    this.prefilling = true;
    this.cdr.markForCheck();
    this.api.get<any>('/shifts/handovers/prefill').pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        const d = res?.data;
        if (d) {
          if (d.simulators_status_summary) {
            this.form.simulators_status_summary = d.simulators_status_summary;
          }
          if (d.open_drs_summary) {
            this.form.open_drs_summary = d.open_drs_summary;
          }
        }
        this.prefilling = false;
        this.toast.success('Live Test Devices status & open faults loaded.');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.prefilling = false;
        this.toast.error(err?.error?.message || 'Unable to load live status.');
        this.cdr.markForCheck();
      }
    });
  }

  submitHandover(): void {
    if (this.saving || !this.hasFormContent) return;
    this.saving = true;
    this.cdr.markForCheck();

    const payload = {
      ...this.form,
      shift_date: formatLocalYmd(this.shiftDateObj || new Date())
    };

    this.api.post<any>('/shifts/handovers', payload).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        const created = res?.data;
        if (created) {
          this.handovers = [created, ...this.handovers];
        } else {
          this.loadHandovers();
        }
        this.saving = false;
        this.shiftDateObj = new Date();
        this.form = this.emptyForm();
        this.toast.success('Shift handover recorded.');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.saving = false;
        this.toast.error(err?.error?.message || 'Failed to submit handover.');
        this.cdr.markForCheck();
      }
    });
  }

  acknowledge(h: ShiftHandover): void {
    if (this.ackingId) return;
    this.ackingId = h.id;
    this.cdr.markForCheck();

    this.api.patch<any>(`/shifts/handovers/${h.id}/acknowledge`, {}).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        const updated = res?.data;
        if (updated) {
          this.handovers = this.handovers.map(row => (row.id === h.id ? updated : row));
        }
        this.ackingId = null;
        this.toast.success('Handover acknowledged.');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.ackingId = null;
        this.toast.error(err?.error?.message || 'Unable to acknowledge handover.');
        this.cdr.markForCheck();
      }
    });
  }

  canDeleteHandover(h: ShiftHandover): boolean {
    return this.auth.canManage || Number(h.authored_by) === Number(this.auth.currentUser?.id);
  }

  async deleteHandover(h: ShiftHandover): Promise<void> {
    if (this.deletingId) return;
    const ok = await this.confirm.confirm(
      `Delete the shift handover from ${this.shiftCodeLabel(h.from_shift_code)} to ${this.shiftCodeLabel(h.to_shift_code)} on ${h.shift_date}?`,
      'Delete Handover',
      true,
      { confirmLabel: 'Delete' }
    );
    if (!ok) return;

    this.deletingId = h.id;
    this.cdr.markForCheck();

    this.api.delete<any>(`/shifts/handovers/${h.id}`).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.deletingId = null;
        this.handovers = this.handovers.filter(row => row.id !== h.id);
        this.toast.success('Handover deleted.');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.deletingId = null;
        this.toast.error(err?.error?.message || 'Unable to delete handover.');
        this.cdr.markForCheck();
      }
    });
  }

  shiftCodeLabel(code?: string | null): string {
    const key = String(code || '').trim().toUpperCase();
    return SHIFT_CODE_LABELS[key] || key || '—';
  }

  userLabel(u: any): string {
    if (!u) return 'Technician';
    const full = `${u.first_name || ''} ${u.last_name || ''}`.trim();
    return full || u.username || 'Technician';
  }

  onBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('modal-overlay')) {
      this.closed.emit();
    }
  }

  trackById(_: number, h: ShiftHandover): number {
    return h.id;
  }
}
