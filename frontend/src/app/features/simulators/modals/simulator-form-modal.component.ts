import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Output
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, ToastService } from '../../../core/services/services';
import {
  PowerScheduleMode,
  Simulator,
  SimulatorScheduleConfig,
  SimulatorStationKind,
  SimulatorStatus
} from '../../../core/models/interfaces';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import { modalPanel, overlayBackdrop } from '../../../shared/animations';
import { buildDefaultScheduleConfig } from '../simulator-helpers';

@Component({
  selector: 'app-simulator-form-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DropdownComponent, DropdownOptionComponent, DateTimePickerComponent],
  templateUrl: './simulator-form-modal.component.html',
  styleUrls: ['./simulator-form-modal.component.scss'],
  animations: [overlayBackdrop, modalPanel],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SimulatorFormModalComponent {
  @Output() saved = new EventEmitter<Simulator>();

  visible = false;
  saving = false;
  errorMsg = '';
  editingSim: Simulator | null = null;
  private fleetSnapshot: Simulator[] = [];

  readonly weekDayOptions = [
    { day: 1, label: 'Mon' },
    { day: 2, label: 'Tue' },
    { day: 3, label: 'Wed' },
    { day: 4, label: 'Thu' },
    { day: 5, label: 'Fri' },
    { day: 6, label: 'Sat' },
    { day: 0, label: 'Sun' }
  ];

  form: {
    code: string;
    name: string;
    bay_code: string;
    station_kind: SimulatorStationKind;
    status: SimulatorStatus;
    sort_order: number;
    commission_date: Date | null;
    power_schedule: PowerScheduleMode;
    custom_power_hours_per_day: number;
    custom_power_days: number[];
    custom_power_label: string;
    notes: string;
  } = this.createEmptyForm();

  constructor(
    private api: ApiService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (hasBlockingTopOverlay()) return;
    if (this.visible) {
      this.close();
    }
  }

  get modalTitle(): string {
    if (this.editingSim) return `Edit Station · ${this.editingSim.code}`;
    if (this.form.station_kind === 'TEST_PLACE') return 'Add Test Place';
    if (this.form.station_kind === 'IOS_CONSOLE') return 'Add IOS Console';
    return 'Add Proc. Device';
  }

  get submitLabel(): string {
    if (this.saving) return 'Saving…';
    if (this.editingSim) return 'Save Changes';
    if (this.form.station_kind === 'TEST_PLACE') return 'Create Test Place';
    if (this.form.station_kind === 'IOS_CONSOLE') return 'Create IOS Console';
    return 'Create Proc. Device';
  }

  get powerSchedulePreviewLabel(): string {
    if (this.form.power_schedule === '24x7') return '24h · 7/7 Continuous';
    if (this.form.power_schedule === '24x5') return '24h · 5/7 Mon–Fri';
    const customLabel = (this.form.custom_power_label || '').trim();
    if (customLabel) return customLabel;
    const hrs = Number(this.form.custom_power_hours_per_day) || 24;
    const days = this.form.custom_power_days?.length || 5;
    return `${hrs}h · ${days}/7 Custom`;
  }

  isCustomDayActive(day: number): boolean {
    return (this.form.custom_power_days || []).includes(day);
  }

  toggleCustomDay(day: number): void {
    const current = this.form.custom_power_days || [1, 2, 3, 4, 5];
    if (current.includes(day)) {
      if (current.length <= 1) return;
      this.form = { ...this.form, custom_power_days: current.filter(d => d !== day) };
    } else {
      this.form = { ...this.form, custom_power_days: [...current, day].sort((a, b) => a - b) };
    }
    this.cdr.markForCheck();
  }

  private createEmptyForm() {
    const now = new Date();
    return {
      code: '',
      name: '',
      bay_code: '',
      station_kind: 'TEST_PLACE' as SimulatorStationKind,
      status: 'READY' as SimulatorStatus,
      sort_order: 1,
      commission_date: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
      power_schedule: '24x5' as PowerScheduleMode,
      custom_power_hours_per_day: 24,
      custom_power_days: [1, 2, 3, 4, 5],
      custom_power_label: '',
      notes: ''
    };
  }

  private normalizeAllowedKind(kind?: SimulatorStationKind | null): SimulatorStationKind {
    if (kind === 'IOS_CONSOLE' || kind === 'PROC_DEVICE' || kind === 'TEST_PLACE') {
      return kind;
    }
    return 'TEST_PLACE';
  }

  private applyKindPreset(kind: SimulatorStationKind): void {
    const allowedKind = this.normalizeAllowedKind(kind);
    const sameKindCount = this.fleetSnapshot.filter((s) => s.station_kind === allowedKind).length;
    const nextNum = sameKindCount + 1;
    const pad2 = String(nextNum).padStart(2, '0');
    const base = this.createEmptyForm();

    if (allowedKind === 'IOS_CONSOLE') {
      base.station_kind = 'IOS_CONSOLE';
      base.code = `IOS-${pad2}`;
      base.name = `IOS CONSOLE ${nextNum}`;
      base.bay_code = `IOS-${pad2}`;
    } else if (allowedKind === 'PROC_DEVICE') {
      base.station_kind = 'PROC_DEVICE';
      base.code = `PD-${pad2}`;
      base.name = `PROC DEVICE ${nextNum}`;
      base.bay_code = `PD-${pad2}`;
    } else {
      base.station_kind = 'TEST_PLACE';
      base.code = `TP-${pad2}`;
      base.name = `TEST PLACE ${nextNum}`;
      base.bay_code = `TPS-${pad2}`;
    }
    base.sort_order = nextNum;
    this.form = base;
  }

  selectKind(kind: SimulatorStationKind): void {
    const allowed = this.normalizeAllowedKind(kind);
    if (this.form.station_kind === allowed) return;
    if (!this.editingSim) {
      this.applyKindPreset(allowed);
    } else {
      this.form = { ...this.form, station_kind: allowed };
    }
    this.errorMsg = '';
    this.cdr.markForCheck();
  }

  open(
    sim?: Simulator | null,
    defaultKind: SimulatorStationKind = 'TEST_PLACE',
    existingFleet: Simulator[] = []
  ): void {
    this.errorMsg = '';
    this.editingSim = sim || null;
    this.fleetSnapshot = existingFleet || [];

    if (sim) {
      const cfg = sim.schedule_config;
      const commIso = cfg?.commission_date || sim.created_at?.slice(0, 10) || null;
      const psRaw = String(cfg?.power_schedule || '24x5').toLowerCase();
      const powerSchedule: PowerScheduleMode = psRaw === '24x7' ? '24x7' : (psRaw === 'custom' ? 'custom' : '24x5');
      this.form = {
        code: sim.code || '',
        name: sim.name || '',
        bay_code: sim.bay_code || '',
        station_kind: this.normalizeAllowedKind(sim.station_kind),
        status: sim.status || 'READY',
        sort_order: Number(sim.sort_order ?? 1),
        commission_date: commIso ? new Date(`${commIso.slice(0, 10)}T00:00:00`) : null,
        power_schedule: powerSchedule,
        custom_power_hours_per_day: Number(cfg?.custom_power_hours_per_day) || 24,
        custom_power_days: Array.isArray(cfg?.custom_power_days) && cfg.custom_power_days.length > 0
          ? [...cfg.custom_power_days]
          : [1, 2, 3, 4, 5],
        custom_power_label: cfg?.custom_power_label || '',
        notes: sim.notes || ''
      };
    } else {
      this.applyKindPreset(defaultKind);
    }

    this.visible = true;
    this.cdr.markForCheck();
  }

  close(): void {
    this.visible = false;
    this.editingSim = null;
    this.cdr.markForCheck();
  }

  onOverlayClick(e: MouseEvent): void {
    if ((e.target as HTMLElement).classList.contains('modal-overlay')) {
      this.close();
    }
  }

  private toDateOnlyString(d: Date | null): string | null {
    if (!d) return null;
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${yr}-${mo}-${da}`;
  }

  private defaultDeviceLabelForKind(kind: SimulatorStationKind): string {
    if (kind === 'IOS_CONSOLE') return 'IOS Console';
    if (kind === 'PROC_DEVICE') return 'Proc. Device';
    return 'Test Place';
  }

  save(): void {
    if (this.saving) return;
    if (!this.form.code.trim() || !this.form.name.trim() || !this.form.bay_code.trim()) {
      this.errorMsg = 'Code, Station Name, and Bay / Location are required.';
      this.cdr.markForCheck();
      return;
    }

    if (this.form.power_schedule === 'custom') {
      const ch = Number(this.form.custom_power_hours_per_day);
      if (!Number.isFinite(ch) || ch < 0.5 || ch > 24) {
        this.errorMsg = 'Custom hours per day must be between 0.5 and 24.';
        this.cdr.markForCheck();
        return;
      }
      if (!this.form.custom_power_days || this.form.custom_power_days.length === 0) {
        this.errorMsg = 'Select at least one active weekday for a custom power schedule.';
        this.cdr.markForCheck();
        return;
      }
    }

    const kind = this.normalizeAllowedKind(this.form.station_kind);
    const isEdit = Boolean(this.editingSim);
    const existingCfg = this.editingSim?.schedule_config;
    const defCfg = buildDefaultScheduleConfig('SHIFTS');

    const scheduleConfig: SimulatorScheduleConfig = {
      operating_start: existingCfg?.operating_start || defCfg.operating_start,
      operating_end: existingCfg?.operating_end || defCfg.operating_end,
      default_slot_hours: existingCfg?.default_slot_hours || defCfg.default_slot_hours,
      turnaround_minutes: existingCfg?.turnaround_minutes || 0,
      slot_presets: existingCfg?.slot_presets || [],
      shift_presets: existingCfg?.shift_presets || defCfg.shift_presets,
      commission_date: this.toDateOnlyString(this.form.commission_date),
      power_schedule: this.form.power_schedule,
      ...(this.form.power_schedule === 'custom' ? {
        custom_power_hours_per_day: Math.round(Number(this.form.custom_power_hours_per_day) * 10) / 10,
        custom_power_days: [...this.form.custom_power_days].sort((a, b) => a - b),
        custom_power_label: this.form.custom_power_label.trim() || null
      } : {})
    };

    this.saving = true;
    this.errorMsg = '';
    this.cdr.markForCheck();

    const payload: Record<string, any> = {
      code: this.form.code.trim().toUpperCase(),
      name: this.form.name.trim(),
      bay_code: this.form.bay_code.trim().toUpperCase(),
      station_kind: kind,
      scheduling_mode: 'SHIFTS',
      schedule_config: scheduleConfig,
      sort_order: Number(this.form.sort_order) || 1,
      status: this.form.status,
      daily_available_hours: this.form.power_schedule === 'custom'
        ? Math.round(Number(this.form.custom_power_hours_per_day) * 10) / 10
        : 24,
      notes: this.form.notes.trim() || null
    };

    if (!isEdit) {
      payload['platform_category'] = 'FTD_FNPT';
      payload['aircraft_type'] = this.defaultDeviceLabelForKind(kind);
      payload['scaffold_subsystems'] = false;
      payload['scaffold_qtg'] = false;
    }

    const req$ = this.editingSim
      ? this.api.put<any>(`/simulators/${this.editingSim.id}`, payload)
      : this.api.post<any>('/simulators', payload);

    req$.subscribe({
      next: (res) => {
        this.saving = false;
        const sim = res?.data;
        this.toast.success(this.editingSim ? 'Station updated.' : 'New station added.');
        this.close();
        if (sim) this.saved.emit(sim);
      },
      error: (err) => {
        this.saving = false;
        this.errorMsg = err?.error?.message || 'Unable to save station.';
        this.cdr.markForCheck();
      }
    });
  }
}
