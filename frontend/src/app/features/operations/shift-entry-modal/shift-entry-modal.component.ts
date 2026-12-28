import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  Output
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ApiService, AuthService, ToastService } from '../../../core/services/services';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import {
  ExternalCrewSuggestions,
  ShiftUsageStatus,
  Simulator,
  SimulatorShiftPreset,
  TimelineShiftBlock
} from '../../../core/models/interfaces';
import { TimePickerComponent } from '../../../shared/components/time-picker/time-picker.component';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { modalPanel, overlayBackdrop } from '../../../shared/animations';
import { SHIFT_USAGE_STATUS_META, WEATHER_PRESETS } from '../../simulators/simulator-helpers';

@Component({
    selector: 'app-shift-entry-modal',
    imports: [FormsModule, TimePickerComponent, DropdownComponent, DropdownOptionComponent],
    templateUrl: './shift-entry-modal.component.html',
    styleUrls: ['./shift-entry-modal.component.scss'],
    animations: [overlayBackdrop, modalPanel],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShiftEntryModalComponent implements OnDestroy {
  private readonly destroy$ = new Subject<void>();

  @Input() simulators: Simulator[] = [];
  @Input() shiftsByKind: Record<string, Array<{ id: number; shift_number: number; shift_name: string }>> = {};
  @Input() crewSuggestions: ExternalCrewSuggestions = { instructors: [], pilots: [], missions: [], scenarios: [] };

  @Output() mutated = new EventEmitter<void>();
  @Output() openFullDailySheet = new EventEmitter<{ stationKind: string; dateIso: string }>();

  readonly shiftStatusChoices: ShiftUsageStatus[] = ['IN_USE', 'READY', 'NA'];
  readonly weatherPresets = WEATHER_PRESETS;

  showQuickShiftModal = false;
  quickShiftIsEdit = false;
  showQuickShiftExtra = false;
  readonly quickShiftDurationChips = [2, 4, 6, 8];
  quickShiftSim: Simulator | null = null;
  quickShiftSimId: number | null = null;
  quickShiftDate = '';
  quickShiftAvailableShifts: Array<{ id: number; shift_number: number; shift_name: string }> = [];
  quickShiftSaving = false;
  quickShiftError = '';
  quickShiftForm: {
    shift_id: number | 'NEW' | null;
    usage_status: ShiftUsageStatus;
    sim_testing_start: string;
    sim_testing_end: string;
    mission_name: string;
    instructor_name: string;
    pilot_name: string;
    copilot_name: string;
    scenario_code: string;
    weather_profile: string;
    notes: string;
  } = {
    shift_id: null,
    usage_status: 'IN_USE',
    sim_testing_start: '07:00',
    sim_testing_end: '13:00',
    mission_name: '',
    instructor_name: '',
    pilot_name: '',
    copilot_name: '',
    scenario_code: '',
    weather_profile: '',
    notes: ''
  };

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (hasBlockingTopOverlay() || !this.showQuickShiftModal) return;
    this.showQuickShiftModal = false;
    this.cdr.markForCheck();
  }

  get quickShiftDeviceOptions(): Simulator[] {
    return [...(this.simulators || [])]
      .filter(s => (s.station_kind || 'TEST_PLACE') !== 'FFS_BAY')
      .sort((a, b) => String(a.bay_code || a.code).localeCompare(String(b.bay_code || b.code)));
  }

  onQuickShiftSimChange(simId: number | null): void {
    const found = this.quickShiftDeviceOptions.find(s => Number(s.id) === Number(simId)) || null;
    if (!found) return;
    this.quickShiftSim = found;
    this.quickShiftSimId = found.id;
    const kind = found.station_kind || 'TEST_PLACE';
    const shifts = this.shiftsByKind?.[kind] || [];
    if (shifts.length > 0) {
      this.quickShiftAvailableShifts = shifts;
      this.quickShiftForm.shift_id = shifts[0].id;
    } else {
      this.quickShiftAvailableShifts = [];
      this.quickShiftForm.shift_id = 'NEW';
    }
    this.cdr.markForCheck();
  }

  openQuickShiftModal(opts: {
    simulator: Simulator;
    dateIso: string;
    block?: TimelineShiftBlock | null;
    startHour?: number;
    availableShifts?: Array<{ id: number; shift_number: number; shift_name: string }>;
  }): void {
    this.quickShiftSim = opts.simulator;
    this.quickShiftSimId = opts.simulator.id;
    this.quickShiftDate = opts.block?.log_date || opts.dateIso;
    const kind = opts.simulator.station_kind || 'TEST_PLACE';
    this.quickShiftAvailableShifts = (opts.availableShifts && opts.availableShifts.length > 0)
      ? opts.availableShifts
      : (this.shiftsByKind?.[kind] || []);
    this.quickShiftError = '';
    this.quickShiftSaving = false;

    const presets = opts.simulator.schedule_config?.shift_presets || [];
    const defaultStart = opts.startHour !== undefined
      ? `${String(opts.startHour).padStart(2, '0')}:00`
      : (presets[0]?.start || '07:00');
    const defaultDur = Number(opts.simulator.schedule_config?.default_slot_hours) || 6;
    const endHr = opts.startHour !== undefined ? ((opts.startHour + Math.round(defaultDur)) % 24) : 13;
    const defaultEnd = opts.startHour !== undefined
      ? `${String(endHr).padStart(2, '0')}:00`
      : (presets[0]?.end || '13:00');

    const b = opts.block;
    this.quickShiftIsEdit = Boolean(b);
    this.showQuickShiftExtra = Boolean(
      b?.instructor_name || b?.pilot_name || b?.copilot_name || b?.scenario_code || b?.weather_profile
    );
    this.quickShiftForm = {
      shift_id: b?.shift_id ?? (this.quickShiftAvailableShifts[0]?.id ?? null),
      usage_status: b?.usage_status || 'IN_USE',
      sim_testing_start: b?.display_start_time || b?.start_time || defaultStart,
      sim_testing_end: b?.display_end_time || (b?.end_time === '24:00' ? '00:00' : b?.end_time) || defaultEnd,
      mission_name: b?.mission_name || '',
      instructor_name: b?.instructor_name || '',
      pilot_name: b?.pilot_name || '',
      copilot_name: b?.copilot_name || '',
      scenario_code: b?.scenario_code || '',
      weather_profile: b?.weather_profile || '',
      notes: b?.notes || ''
    };
    this.showQuickShiftModal = true;
    this.cdr.markForCheck();
  }

  closeQuickShiftModal(e?: MouseEvent): void {
    if (!e || (e.target as HTMLElement).classList.contains('modal-overlay')) {
      this.showQuickShiftModal = false;
      this.cdr.markForCheck();
    }
  }

  quickShiftPresets(): SimulatorShiftPreset[] {
    const p = this.quickShiftSim?.schedule_config?.shift_presets;
    if (Array.isArray(p) && p.length > 0) return p;
    return [
      { name: 'SHIFT 1', start: '07:00', end: '13:00' },
      { name: 'SHIFT 2', start: '13:30', end: '19:30' }
    ];
  }

  applyQuickShiftPreset(p: SimulatorShiftPreset): void {
    this.quickShiftForm = {
      ...this.quickShiftForm,
      usage_status: 'IN_USE',
      sim_testing_start: p.start,
      sim_testing_end: p.end
    };
    this.cdr.markForCheck();
  }

  shiftStatusMeta(st: ShiftUsageStatus) {
    return SHIFT_USAGE_STATUS_META[st] || SHIFT_USAGE_STATUS_META.READY;
  }

  get quickShiftDurationLabel(): string {
    const parseMin = (v?: string): number | null => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
      if (!m) return null;
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
      return hh * 60 + mm;
    };
    const s = parseMin(this.quickShiftForm.sim_testing_start);
    const e = parseMin(this.quickShiftForm.sim_testing_end);
    if (s === null || e === null) return '—';
    const nextDay = e <= s;
    const diff = nextDay ? (1440 - s + e) : (e - s);
    if (diff <= 0) return '—';
    const h = Math.floor(diff / 60);
    const rem = diff % 60;
    const dur = h === 0 ? `${rem}m` : (rem === 0 ? `${h}h` : `${h}h ${String(rem).padStart(2, '0')}m`);
    return nextDay ? `${dur} · +1d` : dur;
  }

  get quickShiftOptionalCount(): number {
    const f = this.quickShiftForm;
    return [f.instructor_name, f.pilot_name, f.copilot_name, f.scenario_code, f.weather_profile]
      .filter(v => Boolean(v && v.trim())).length;
  }

  applyQuickShiftDuration(hours: number): void {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(this.quickShiftForm.sim_testing_start || '07:00').trim());
    const startH = m ? Number(m[1]) : 7;
    const startM = m ? Number(m[2]) : 0;
    const total = ((startH * 60 + startM) + Math.round(hours * 60)) % 1440;
    const endH = Math.floor(total / 60);
    const endM = total % 60;
    this.quickShiftForm = {
      ...this.quickShiftForm,
      usage_status: 'IN_USE',
      sim_testing_end: `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`
    };
    this.cdr.markForCheck();
  }

  statusIcon(st: ShiftUsageStatus): string {
    if (st === 'IN_USE') return 'play_circle';
    if (st === 'NA') return 'block';
    return 'check_circle';
  }

  statusSubLabel(st: ShiftUsageStatus): string {
    if (st === 'IN_USE') return 'Active testing';
    if (st === 'NA') return 'Unavailable';
    return 'Available slot';
  }

  saveQuickShift(): void {
    if (!this.quickShiftSim || this.quickShiftSaving) return;
    this.quickShiftSaving = true;
    this.quickShiftError = '';
    this.cdr.markForCheck();

    const isNewShift = this.quickShiftForm.shift_id === 'NEW';
    const payload: Record<string, any> = {
      date: this.quickShiftDate,
      simulator_id: this.quickShiftSim.id,
      create_new_shift: isNewShift,
      shift_id: !isNewShift && this.quickShiftForm.shift_id ? Number(this.quickShiftForm.shift_id) : undefined,
      usage_status: this.quickShiftForm.usage_status,
      sim_testing_start: this.quickShiftForm.usage_status === 'IN_USE' ? (this.quickShiftForm.sim_testing_start || '00:00') : '00:00',
      sim_testing_end: this.quickShiftForm.usage_status === 'IN_USE' ? (this.quickShiftForm.sim_testing_end || '00:00') : '00:00',
      mission_name: this.quickShiftForm.mission_name.trim() || null,
      instructor_name: this.quickShiftForm.instructor_name.trim() || null,
      pilot_name: this.quickShiftForm.pilot_name.trim() || null,
      copilot_name: this.quickShiftForm.copilot_name.trim() || null,
      scenario_code: this.quickShiftForm.scenario_code.trim() || null,
      weather_profile: this.quickShiftForm.weather_profile.trim() || null,
      notes: this.quickShiftForm.notes.trim() || null
    };

    this.api.post<any>('/simulators/daily-sheet/quick-entry', payload).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.quickShiftSaving = false;
        this.showQuickShiftModal = false;
        this.toast.success(`Shift updated for ${this.quickShiftSim?.code}.`);
        this.mutated.emit();
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.quickShiftSaving = false;
        this.quickShiftError = err?.error?.message || 'Failed to save shift entry.';
        this.cdr.markForCheck();
      }
    });
  }

  jumpToFullDailySheet(): void {
    if (!this.quickShiftSim) return;
    const stationKind = this.quickShiftSim.station_kind || 'TEST_PLACE';
    const dateIso = this.quickShiftDate;
    this.showQuickShiftModal = false;
    this.openFullDailySheet.emit({ stationKind, dateIso });
    this.cdr.markForCheck();
  }
}
