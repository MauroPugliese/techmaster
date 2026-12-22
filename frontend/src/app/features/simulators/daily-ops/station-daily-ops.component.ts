import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import {
  ExternalCrewSuggestions,
  ShiftUsageStatus,
  SimulatorDailySheetResponse,
  SimulatorDailyShift,
  SimulatorShiftEntry,
  SimulatorShiftPreset,
  SimulatorStationKind,
  SimulatorSubsystemCode
} from '../../../core/models/interfaces';
import { ApiService, AuthService, ConfirmService, SocketService, ToastService } from '../../../core/services/services';
import { ToastActionService } from '../../../shared/services/toast-action.service';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import {
  DEFAULT_TEST_PROGRAMS,
  DEVICE_SUBSYSTEM_OPTIONS,
  STATION_KIND_LABELS,
  formatMinutesHhMm,
  SHIFT_USAGE_STATUS_META
} from '../simulator-helpers';
import { WEATHER_PRESETS } from '../../operations/operation-helpers';
import {
  BulkSimTimeModalComponent,
  BulkTimeMode
} from '../modals/bulk-sim-time-modal.component';
import { BulkTestProgramModalComponent } from '../modals/bulk-test-program-modal.component';
import { TestPlaceImportModalComponent } from '../modals/test-place-import-modal.component';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { TimePickerComponent } from '../../../shared/components/time-picker/time-picker.component';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { ExportMenuComponent } from '../../../shared/components/export-menu/export-menu.component';
import { MotionEnterDirective, popover } from '../../../shared/animations';

const TEST_PROGRAMS_STORAGE_KEY = 'smart_daily_test_programs';
const EXTERNAL_LEADERS_STORAGE_KEY = 'smart_external_test_leaders';

function toLocalYyyyMmDd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseLocalYyyyMmDd(yyyyMmDd: string): Date {
  const parts = String(yyyyMmDd || '').split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
}

function shiftLocalDate(yyyyMmDd: string, deltaDays: number): string {
  const parts = String(yyyyMmDd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return toLocalYyyyMmDd(new Date());
  const d = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  return toLocalYyyyMmDd(d);
}

@Component({
  selector: 'app-station-daily-ops',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    BulkSimTimeModalComponent,
    BulkTestProgramModalComponent,
    TestPlaceImportModalComponent,
    DateTimePickerComponent,
    TimePickerComponent,
    DropdownComponent,
    DropdownOptionComponent,
    ExportMenuComponent,
    MotionEnterDirective
  ],
  templateUrl: './station-daily-ops.component.html',
  styleUrls: ['./station-daily-ops.component.scss'],
  animations: [popover],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StationDailyOpsComponent implements OnInit, OnChanges, OnDestroy {
  private readonly destroy$ = new Subject<void>();
  private loadSeq = 0;
  private savedEntryTimer: ReturnType<typeof setTimeout> | null = null;

  @Input() stationKind: SimulatorStationKind = 'TEST_PLACE';
  @Input() refreshTick = 0;
  @Input() initialDate: string | null = null;

  @Output() openMntRecords = new EventEmitter<{ simulatorId: number; stationName: string }>();
  @Output() openWorkspace = new EventEmitter<number>();
  @Output() addStationRequested = new EventEmitter<SimulatorStationKind>();
  @Output() sheetUpdated = new EventEmitter<void>();

  @ViewChild('bulkTimeModal') bulkTimeModal!: BulkSimTimeModalComponent;
  @ViewChild('bulkProgramModal') bulkProgramModal?: BulkTestProgramModalComponent;
  @ViewChild('customShiftInput') customShiftInputRef?: ElementRef<HTMLInputElement>;

  selectedDate = toLocalYyyyMmDd(new Date());
  selectedDateObj: Date = parseLocalYyyyMmDd(this.selectedDate);
  sheet: SimulatorDailySheetResponse | null = null;
  activeShiftId: number | null = null;
  statusFilter: 'ALL' | ShiftUsageStatus = 'ALL';

  showDailyNote = false;
  showDaySettings = false;
  showScheduleModal = false;
  scheduleModalTab: 'import' | 'schedule' = 'import';
  openStatusMenuEntryId: number | null = null;
  noteModalEntry: SimulatorShiftEntry | null = null;
  noteModalText = '';

  // Optional Shift Mission & External Crew Modal
  sessionModalEntry: SimulatorShiftEntry | null = null;
  sessionForm = {
    sim_testing_start: '00:00',
    sim_testing_end: '00:00',
    test_program: '',
    mission_name: '',
    instructor_name: '',
    pilot_name: '',
    copilot_name: '',
    scenario_code: '',
    weather_profile: '',
    notes: ''
  };
  savingSessionModal = false;
  crewSuggestions: ExternalCrewSuggestions = {
    instructors: [],
    pilots: [],
    missions: [],
    scenarios: [],
    customers: [],
    test_programs: [...DEFAULT_TEST_PROGRAMS],
    test_leaders: []
  };
  savedTestPrograms: string[] = [];
  savedExternalLeaders: string[] = [];
  readonly weatherPresets = WEATHER_PRESETS;

  loading = false;
  savingLog = false;
  savingShift = false;
  addingShift = false;
  showCustomShiftMenu = false;
  customShiftName = '';
  readonly customShiftPresets = ['DEMO', 'TRAINING', 'ACCEPTANCE', 'DRY RUN', 'VIP'];
  copyingPrev = false;
  signingOff = false;

  // Quick Fault -> Maintenance WO Modal for NA rows
  readonly deviceSubsystemOptions = DEVICE_SUBSYSTEM_OPTIONS;
  knownComponentNames: string[] = [];
  private knownComponentsLoaded = false;
  faultWoEntry: SimulatorShiftEntry | null = null;
  faultWoForm = {
    title: '',
    severity: 'AOG' as 'MINOR' | 'DEGRADED' | 'AOG',
    subsystem_code: 'COMPONENT' as SimulatorSubsystemCode,
    description: '',
    component_replaced: false,
    component_name: '',
    part_number: '',
    broken_serial_number: '',
    new_serial_number: ''
  };
  savingFaultWo = false;

  logDraft = {
    system_readiness_time: '06:30',
    post_testing_time: '17:00',
    logout_time: '18:00',
    general_notes: ''
  };
  preFlightDraft = '06:40';
  shiftNameDraft = '';
  noteDrafts: Record<number, string> = {};
  savingEntryIds = new Set<number>();
  savedEntryId: number | null = null;

  exportParams: Record<string, string> = {
    date: toLocalYyyyMmDd(new Date()),
    station_kind: 'TEST_PLACE'
  };

  readonly statusChoices: ShiftUsageStatus[] = ['IN_USE', 'READY', 'NA'];
  // Kept in codebase for potential future activation; currently hidden & disabled
  readonly showMissionCrewColumn = false;
  unlockingShift = false;

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private socketService: SocketService,
    private toast: ToastService,
    private toastAction: ToastActionService,
    private confirm: ConfirmService,
    private cdr: ChangeDetectorRef
  ) {}

  get isShiftLocked(): boolean {
    return Boolean(this.activeShift?.signed_off_at);
  }

  get canEditSheet(): boolean {
    return this.auth.canWrite && !this.isShiftLocked;
  }

  @HostListener('document:click')
  onDocClick(): void {
    let changed = false;
    if (this.openStatusMenuEntryId !== null) {
      this.openStatusMenuEntryId = null;
      changed = true;
    }
    if (this.showCustomShiftMenu) {
      this.showCustomShiftMenu = false;
      changed = true;
    }
    if (changed) this.cdr.markForCheck();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (hasBlockingTopOverlay()) {
      return;
    }
    let changed = false;
    if (this.openStatusMenuEntryId !== null) {
      this.openStatusMenuEntryId = null;
      changed = true;
    }
    if (this.showCustomShiftMenu) {
      this.showCustomShiftMenu = false;
      changed = true;
    }
    if (this.noteModalEntry) {
      this.noteModalEntry = null;
      changed = true;
    }
    if (this.sessionModalEntry) {
      this.sessionModalEntry = null;
      changed = true;
    }
    if (this.faultWoEntry) {
      this.faultWoEntry = null;
      changed = true;
    }
    if (changed) this.cdr.markForCheck();
  }

  ngOnInit(): void {
    this.savedTestPrograms = this.readStringListStorage(TEST_PROGRAMS_STORAGE_KEY);
    this.savedExternalLeaders = this.readStringListStorage(EXTERNAL_LEADERS_STORAGE_KEY);
    if (this.initialDate && /^\d{4}-\d{2}-\d{2}$/.test(this.initialDate)) {
      this.setSelectedDate(this.initialDate);
    }
    this.syncExportParams();
    this.loadSheet();
    this.loadCrewSuggestions();

    this.socketService.domainUpdates$
      .pipe(debounceTime(450), takeUntil(this.destroy$))
      .subscribe(evt => {
        const d = evt?.domain;
        if (!d || d === 'daily-ops' || d === 'simulators') {
          this.loadSheet();
        }
      });
  }

  private loadCrewSuggestions(): void {
    this.api.get<{ data: ExternalCrewSuggestions }>('/simulators/crew-suggestions')
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (res?.data) {
            this.crewSuggestions = res.data;
            this.cdr.markForCheck();
          }
        },
        error: () => {}
      });
  }

  ngOnDestroy(): void {
    if (this.savedEntryTimer) {
      clearTimeout(this.savedEntryTimer);
      this.savedEntryTimer = null;
    }
    this.destroy$.next();
    this.destroy$.complete();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['initialDate'] && this.initialDate && /^\d{4}-\d{2}-\d{2}$/.test(this.initialDate) && this.initialDate !== this.selectedDate) {
      this.setSelectedDate(this.initialDate);
      this.activeShiftId = null;
      this.syncExportParams();
      if (!changes['initialDate'].firstChange) {
        this.loadSheet();
        return;
      }
    }
    if (changes['stationKind'] && !changes['stationKind'].firstChange) {
      this.activeShiftId = null;
      this.statusFilter = 'ALL';
      this.openStatusMenuEntryId = null;
      this.syncExportParams();
      this.loadSheet();
    } else if (changes['refreshTick'] && !changes['refreshTick'].firstChange) {
      this.loadSheet();
    }
  }

  private syncExportParams(): void {
    this.exportParams = {
      date: this.selectedDate,
      station_kind: this.stationKind
    };
  }

  get preFlightTooltip(): string {
    if (this.stationKind === 'IOS_CONSOLE') return 'Pre-Flight Test of IOS Consoles';
    if (this.stationKind === 'PROC_DEVICE') return 'Pre-Flight Test of Proc. Devices';
    if (this.stationKind === 'FFS_BAY') return 'System Readiness Check';
    return 'Pre-Flight Test of TPs';
  }

  get showTestProgramColumn(): boolean {
    return this.stationKind === 'TEST_PLACE' || this.stationKind === 'PROC_DEVICE';
  }

  get isIosConsole(): boolean {
    return this.stationKind === 'IOS_CONSOLE';
  }

  get isTestPlace(): boolean {
    return this.stationKind === 'TEST_PLACE';
  }

  get schedulePlanCapacityGap(): number {
    const plan = this.sheet?.schedule_plan;
    if (!plan) return 0;
    const needed = (Number(plan.full_test_subjects) || 0) + (Number(plan.jtac_subjects) || 0);
    const configured = Number(this.sheet?.stations?.length || 0);
    return needed > configured ? needed - configured : 0;
  }

  openScheduleModal(tab: 'import' | 'schedule' = 'import'): void {
    this.scheduleModalTab = tab;
    this.showScheduleModal = true;
    this.cdr.markForCheck();
  }

  closeScheduleModal(): void {
    this.showScheduleModal = false;
    this.cdr.markForCheck();
  }

  onScheduleImported(): void {
    this.loadSheet();
    this.loadCrewSuggestions();
    this.sheetUpdated.emit();
  }

  onScheduleDateSelected(dateStr: string): void {
    if (!dateStr) return;
    if (dateStr === this.selectedDate) {
      this.loadSheet();
      return;
    }
    this.onDateChange(dateStr);
  }

  get tableColCount(): number {
    return (
      7 +
      (this.showTestProgramColumn ? 1 : 0) +
      (this.isIosConsole ? 1 : 0) +
      (!this.isIosConsole && this.showMissionCrewColumn ? 1 : 0)
    );
  }

  get testProgramOptions(): string[] {
    const map = new Map<string, string>();
    const add = (val?: string | null) => {
      const s = String(val || '').trim();
      if (s && !map.has(s.toLowerCase())) {
        map.set(s.toLowerCase(), s);
      }
    };
    DEFAULT_TEST_PROGRAMS.forEach(add);
    (this.crewSuggestions.test_programs || []).forEach(add);
    this.savedTestPrograms.forEach(add);
    for (const sh of this.sheet?.shifts || []) {
      for (const e of sh.entries || []) {
        add(e.test_program);
      }
    }
    return [...map.values()];
  }

  get testLeaderOptions(): string[] {
    const map = new Map<string, string>();
    const add = (val?: string | null) => {
      const s = String(val || '').trim();
      if (s && !map.has(s.toLowerCase())) {
        map.set(s.toLowerCase(), s);
      }
    };
    (this.crewSuggestions.test_leaders || []).forEach(add);
    this.savedExternalLeaders.forEach(add);
    for (const sh of this.sheet?.shifts || []) {
      for (const e of sh.entries || []) {
        add(e.test_leader_name);
      }
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }

  private readStringListStorage(key: string): string[] {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map(v => String(v || '').trim()).filter(Boolean)
        : [];
    } catch {
      return [];
    }
  }

  private persistStringListItem(key: string, current: string[], value: string): string[] {
    const clean = String(value || '').trim();
    if (!clean) return current;
    if (current.some(v => v.toLowerCase() === clean.toLowerCase())) return current;
    const next = [...current, clean];
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // ignore storage quota failure
    }
    return next;
  }

  get hasDailyNote(): boolean {
    return Boolean((this.logDraft.general_notes || '').trim());
  }

  get formattedDateShort(): string {
    const parts = this.selectedDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return this.selectedDate;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
    return `${dd}-${mm}-${yy} · ${weekday}`;
  }

  get isToday(): boolean {
    return this.selectedDate === toLocalYyyyMmDd(new Date());
  }

  get activeShift(): SimulatorDailyShift | null {
    if (!this.sheet?.shifts?.length) return null;
    if (this.activeShiftId !== null) {
      const found = this.sheet.shifts.find((s) => s.id === this.activeShiftId);
      if (found) return found;
    }
    return this.sheet.shifts[0];
  }

  copyPreviousDay(): void {
    if (this.copyingPrev) return;
    this.copyingPrev = true;
    this.cdr.markForCheck();

    this.api
      .post<{ data: SimulatorDailySheetResponse; meta?: { copiedFromDate: string; carriedOverNaCount: number } }>(
        '/simulators/daily-sheet/copy-previous',
        { date: this.selectedDate, station_kind: this.stationKind }
      )
      .subscribe({
        next: (res) => {
          this.copyingPrev = false;
          if (res?.data) {
            this.sheet = res.data;
            if (res.data.log) {
              this.logDraft = {
                system_readiness_time: res.data.log.system_readiness_time || '06:30',
                post_testing_time: res.data.log.post_testing_time || '17:00',
                logout_time: res.data.log.logout_time || '18:00',
                general_notes: res.data.log.general_notes || ''
              };
            }
            if (res.data.shifts?.length) {
              this.activeShiftId = res.data.shifts[0].id;
              this.preFlightDraft = res.data.shifts[0].pre_flight_test_time || '06:40';
              this.shiftNameDraft = res.data.shifts[0].shift_name || '';
              this.syncNoteDrafts(res.data.shifts);
            }
          }
          const fromDate = res?.meta?.copiedFromDate || 'previous sheet';
          const naCount = res?.meta?.carriedOverNaCount ?? 0;
          this.toast.success(
            naCount > 0
              ? `Copied from ${fromDate} (${naCount} unresolved NA station${naCount > 1 ? 's' : ''} carried over).`
              : `Copied operating schedule from ${fromDate}.`
          );
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.copyingPrev = false;
          this.toast.error(err?.error?.message || 'No previous day sheet found to copy.');
          this.cdr.markForCheck();
        }
      });
  }

  signOffShift(): void {
    const shift = this.activeShift;
    if (!shift || this.signingOff || !this.auth.canManage) return;
    this.signingOff = true;
    this.cdr.markForCheck();

    this.api
      .post<{ data: SimulatorDailyShift }>(`/simulators/daily-sheet/shifts/${shift.id}/sign-off`, {})
      .subscribe({
        next: (res) => {
          this.signingOff = false;
          if (res?.data) {
            shift.signed_off_at = res.data.signed_off_at;
            shift.signed_off_by = res.data.signed_off_by;
            shift.signer = res.data.signer;
          }
          this.toast.success(`${shift.shift_name} locked against edits.`);
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.signingOff = false;
          this.toast.error(err?.error?.message || 'Failed to lock shift.');
          this.cdr.markForCheck();
        }
      });
  }

  unlockShift(): void {
    const shift = this.activeShift;
    if (!shift || !shift.signed_off_at || this.unlockingShift || !this.auth.canManage) return;
    this.unlockingShift = true;
    this.cdr.markForCheck();

    this.api
      .post<{ data: SimulatorDailyShift }>(`/simulators/daily-sheet/shifts/${shift.id}/unlock`, {})
      .subscribe({
        next: (res) => {
          this.unlockingShift = false;
          if (res?.data) {
            shift.signed_off_at = res.data.signed_off_at ?? null;
            shift.signed_off_by = res.data.signed_off_by ?? null;
            shift.signer = res.data.signer ?? null;
          } else {
            shift.signed_off_at = null;
            shift.signed_off_by = null;
            shift.signer = null;
          }
          this.toast.success(`${shift.shift_name} unlocked for editing.`);
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.unlockingShift = false;
          this.toast.error(err?.error?.message || 'Failed to unlock shift.');
          this.cdr.markForCheck();
        }
      });
  }

  private ensureKnownComponentsLoaded(): void {
    if (this.knownComponentsLoaded) return;
    this.knownComponentsLoaded = true;
    this.api.get<{ data?: { known_component_names?: string[] }; known_component_names?: string[] }>(
      '/simulators/replaced-components/summary'
    ).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        const names = res?.data?.known_component_names || res?.known_component_names || [];
        if (Array.isArray(names)) {
          this.knownComponentNames = names;
          this.cdr.markForCheck();
        }
      },
      error: () => {
        this.knownComponentsLoaded = false;
      }
    });
  }

  onCreateFaultComponentName(label: string): void {
    const clean = label.trim();
    if (!clean) return;
    if (!this.knownComponentNames.some(k => k.toLowerCase() === clean.toLowerCase())) {
      this.knownComponentNames = [clean, ...this.knownComponentNames];
    }
    this.faultWoForm.component_name = clean;
    this.cdr.markForCheck();
  }

  openFaultWoModal(entry: SimulatorShiftEntry, ev?: Event): void {
    ev?.stopPropagation();
    this.ensureKnownComponentsLoaded();
    const note = (this.noteDrafts[entry.id] ?? entry.notes ?? '').trim();
    const stName = entry.station?.name || entry.station?.code || `Station #${entry.simulator_id}`;
    this.faultWoEntry = entry;
    this.faultWoForm = {
      title: note ? note.slice(0, 120) : `${stName} — Not Available (NA) Fault`,
      severity: 'AOG',
      subsystem_code: this.stationKind === 'IOS_CONSOLE' ? 'DISPLAY' : 'COMPONENT',
      description: note || `Logged from Daily Station Operations (${this.selectedDate} · ${this.activeShift?.shift_name || 'SHIFT 1'}). Station marked NA.`,
      component_replaced: false,
      component_name: '',
      part_number: '',
      broken_serial_number: '',
      new_serial_number: ''
    };
    this.cdr.markForCheck();
  }

  closeFaultWoModal(): void {
    this.faultWoEntry = null;
    this.cdr.markForCheck();
  }

  submitFaultWo(): void {
    const entry = this.faultWoEntry;
    if (!entry || this.savingFaultWo || !this.faultWoForm.title.trim()) return;
    this.savingFaultWo = true;
    this.cdr.markForCheck();

    const replacedName = this.faultWoForm.component_replaced ? this.faultWoForm.component_name.trim() : '';
    const partNumber = this.faultWoForm.part_number.trim() || null;
    const brokenSerial = this.faultWoForm.broken_serial_number.trim() || null;
    const newSerial = this.faultWoForm.new_serial_number.trim() || null;

    this.api
      .post<any>('/maintenance', {
        simulator_id: entry.simulator_id,
        title: this.faultWoForm.title.trim(),
        description: this.faultWoForm.description.trim() || this.faultWoForm.title.trim(),
        type: 'CORRECTIVE',
        is_snag: true,
        severity: this.faultWoForm.severity,
        subsystem_code: this.faultWoForm.subsystem_code,
        priority: this.faultWoForm.severity === 'AOG' ? 'CRITICAL' : 'HIGH',
        status: replacedName ? 'COMPLETED' : 'IN_PROGRESS',
        scheduled_date: new Date().toISOString(),
        ...(replacedName ? {
          component_name: replacedName,
          part_number: partNumber,
          broken_serial_number: brokenSerial,
          new_serial_number: newSerial,
          replaced_components: [{
            name: replacedName,
            subsystem_code: this.faultWoForm.subsystem_code,
            part_number: partNumber,
            previous_serial_number: brokenSerial,
            serial_number: newSerial,
            replacement_reason: this.faultWoForm.description.trim() || this.faultWoForm.title.trim()
          }]
        } : {})
      })
      .subscribe({
        next: (res) => {
          this.savingFaultWo = false;
          const woId = res?.data?.id;
          this.faultWoEntry = null;
          this.toast.success(`Corrective Work Order${woId ? ` #${woId}` : ''} logged in Maintenance.`);
          this.loadSheet();
          this.sheetUpdated.emit();
        },
        error: (err) => {
          this.savingFaultWo = false;
          this.toast.error(err?.error?.message || 'Failed to create maintenance work order.');
          this.cdr.markForCheck();
        }
      });
  }

  get visibleEntries(): SimulatorShiftEntry[] {
    const entries = this.activeShift?.entries || [];
    if (this.statusFilter === 'ALL') return entries;
    return entries.filter((e) => e.usage_status === this.statusFilter);
  }

  get activeShiftStats(): {
    total: number;
    inUse: number;
    ready: number;
    na: number;
    shiftMinutes: number;
  } {
    const entries = this.activeShift?.entries || [];
    let inUse = 0;
    let ready = 0;
    let na = 0;
    let shiftMinutes = 0;
    for (const e of entries) {
      if (e.usage_status === 'IN_USE') inUse += 1;
      else if (e.usage_status === 'NA') na += 1;
      else ready += 1;
      shiftMinutes += Number(e.duration_minutes) || 0;
    }
    return { total: entries.length, inUse, ready, na, shiftMinutes };
  }

  loadSheet(): void {
    const seq = ++this.loadSeq;
    this.loading = true;
    this.openStatusMenuEntryId = null;
    this.syncExportParams();
    this.cdr.markForCheck();

    this.api
      .get<{ data: SimulatorDailySheetResponse }>('/simulators/daily-sheet', {
        date: this.selectedDate,
        station_kind: this.stationKind
      })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (seq !== this.loadSeq) return;
          const data = res?.data;
          this.sheet = data || null;
          this.loading = false;

          if (data?.log) {
            this.logDraft = {
              system_readiness_time: data.log.system_readiness_time || '06:30',
              post_testing_time: data.log.post_testing_time || '17:00',
              logout_time: data.log.logout_time || '18:00',
              general_notes: data.log.general_notes || ''
            };
            this.showDailyNote = Boolean((data.log.general_notes || '').trim());
          }

          if (data?.shifts?.length) {
            const existing = data.shifts.find((s) => s.id === this.activeShiftId);
            this.activeShiftId = existing ? existing.id : data.shifts[0].id;
            const current = data.shifts.find((s) => s.id === this.activeShiftId) || data.shifts[0];
            this.preFlightDraft = current.pre_flight_test_time || '06:40';
            this.shiftNameDraft = current.shift_name || '';
            this.syncNoteDrafts(data.shifts);
          } else {
            this.activeShiftId = null;
            this.shiftNameDraft = '';
          }

          this.cdr.markForCheck();
        },
        error: (err) => {
          if (seq !== this.loadSeq) return;
          this.loading = false;
          this.toast.error(err?.error?.message || 'Failed to load daily operating sheet.');
          this.cdr.markForCheck();
        }
      });
  }

  private syncNoteDrafts(shifts: SimulatorDailyShift[]): void {
    const next: Record<number, string> = {};
    for (const shift of shifts) {
      for (const entry of shift.entries || []) {
        next[entry.id] = entry.notes || '';
      }
    }
    this.noteDrafts = next;
  }

  private setSelectedDate(iso: string): void {
    this.selectedDate = iso;
    this.selectedDateObj = parseLocalYyyyMmDd(iso);
  }

  prevDay(): void {
    this.setSelectedDate(shiftLocalDate(this.selectedDate, -1));
    this.activeShiftId = null;
    this.loadSheet();
  }

  nextDay(): void {
    this.setSelectedDate(shiftLocalDate(this.selectedDate, 1));
    this.activeShiftId = null;
    this.loadSheet();
  }

  goToday(): void {
    this.setSelectedDate(toLocalYyyyMmDd(new Date()));
    this.activeShiftId = null;
    this.loadSheet();
  }

  onDatePick(d: Date | null): void {
    if (!d) return;
    const nextIso = toLocalYyyyMmDd(d);
    if (nextIso === this.selectedDate) return;
    this.setSelectedDate(nextIso);
    this.activeShiftId = null;
    this.loadSheet();
  }

  onDateChange(value: string): void {
    if (!value || value === this.selectedDate) return;
    this.setSelectedDate(value);
    this.activeShiftId = null;
    this.loadSheet();
  }

  toggleDailyNote(): void {
    this.showDailyNote = !this.showDailyNote;
    this.cdr.markForCheck();
  }

  saveOperatingHours(): void {
    if (this.savingLog) return;
    this.savingLog = true;
    this.cdr.markForCheck();

    this.api
      .put<{ data: any }>('/simulators/daily-sheet', {
        date: this.selectedDate,
        station_kind: this.stationKind,
        system_readiness_time: this.logDraft.system_readiness_time,
        post_testing_time: this.logDraft.post_testing_time,
        logout_time: this.logDraft.logout_time,
        general_notes: this.logDraft.general_notes
      })
      .subscribe({
        next: (res) => {
          this.savingLog = false;
          if (this.sheet && res?.data) {
            this.sheet.log = res.data;
          }
          this.toast.success('Operating hours saved.');
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.savingLog = false;
          this.toast.error(err?.error?.message || 'Could not update operating hours.');
          this.cdr.markForCheck();
        }
      });
  }

  selectShift(shift: SimulatorDailyShift): void {
    this.activeShiftId = shift.id;
    this.preFlightDraft = shift.pre_flight_test_time || '06:40';
    this.shiftNameDraft = shift.shift_name || '';
    this.openStatusMenuEntryId = null;
    this.showCustomShiftMenu = false;
    this.cdr.markForCheck();
  }

  toggleCustomShiftMenu(ev: Event): void {
    ev.stopPropagation();
    this.showCustomShiftMenu = !this.showCustomShiftMenu;
    if (this.showCustomShiftMenu) {
      this.customShiftName = '';
      setTimeout(() => this.customShiftInputRef?.nativeElement?.focus(), 0);
    }
    this.cdr.markForCheck();
  }

  applyCustomShiftPreset(label: string): void {
    this.customShiftName = label;
    setTimeout(() => this.customShiftInputRef?.nativeElement?.focus(), 0);
    this.cdr.markForCheck();
  }

  submitCustomShift(): void {
    const clean = this.customShiftName.trim().slice(0, 40);
    if (!clean) {
      this.toast.warning('Enter a custom shift name (e.g. DEMO).');
      return;
    }
    this.showCustomShiftMenu = false;
    this.addShift(clean);
  }

  addShift(customName?: string): void {
    if (this.addingShift) return;
    const cleanCustom = String(customName || '').trim().slice(0, 40);
    this.addingShift = true;
    this.cdr.markForCheck();

    this.api
      .post<{ data: SimulatorDailySheetResponse; createdShiftId?: number }>(
        '/simulators/daily-sheet/shifts',
        {
          date: this.selectedDate,
          station_kind: this.stationKind,
          ...(cleanCustom ? { shift_name: cleanCustom } : {})
        }
      )
      .subscribe({
        next: (res) => {
          this.addingShift = false;
          this.customShiftName = '';
          this.showCustomShiftMenu = false;
          if (res?.data) {
            this.sheet = res.data;
            if (res.createdShiftId) {
              this.activeShiftId = res.createdShiftId;
            } else if (res.data.shifts.length) {
              this.activeShiftId = res.data.shifts[res.data.shifts.length - 1].id;
            }
            const cur = this.activeShift;
            if (cur) {
              this.preFlightDraft = cur.pre_flight_test_time;
              this.shiftNameDraft = cur.shift_name || '';
            }
            this.syncNoteDrafts(res.data.shifts);
          }
          const createdName = this.activeShift?.shift_name || 'New shift';
          this.toast.success(`${createdName} added.`);
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.addingShift = false;
          this.toast.error(err?.error?.message || 'Failed to add shift.');
          this.cdr.markForCheck();
        }
      });
  }

  saveShiftName(): void {
    const shift = this.activeShift;
    if (!shift || this.savingShift || !this.canEditSheet) return;
    const nextName = this.shiftNameDraft.trim().toUpperCase().slice(0, 40);
    if (!nextName || nextName === shift.shift_name) {
      this.shiftNameDraft = shift.shift_name;
      return;
    }

    this.savingShift = true;
    this.cdr.markForCheck();

    this.api
      .put<{ data: SimulatorDailyShift }>(`/simulators/daily-sheet/shifts/${shift.id}`, {
        shift_name: nextName
      })
      .subscribe({
        next: (res) => {
          this.savingShift = false;
          const updatedName = res?.data?.shift_name || nextName;
          if (this.sheet) {
            this.sheet = {
              ...this.sheet,
              shifts: this.sheet.shifts.map(s =>
                s.id === shift.id ? { ...s, shift_name: updatedName } : s
              )
            };
          }
          this.shiftNameDraft = updatedName;
          this.toast.success(`Shift renamed to ${updatedName}.`);
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.savingShift = false;
          this.shiftNameDraft = shift.shift_name;
          this.toast.error(err?.error?.message || 'Failed to rename shift.');
          this.cdr.markForCheck();
        }
      });
  }

  async deleteShift(shift: SimulatorDailyShift, ev: Event): Promise<void> {
    ev.stopPropagation();
    if (!this.sheet || this.sheet.shifts.length <= 1) return;
    const ok = await this.confirm.confirm(
      `Remove ${shift.shift_name} and its entries for ${this.formattedDateShort}?`,
      'Delete Shift',
      true
    );
    if (!ok) return;

    this.api.delete<{ data: SimulatorDailySheetResponse }>(`/simulators/daily-sheet/shifts/${shift.id}`).subscribe({
      next: () => {
        this.toast.success(`${shift.shift_name} removed.`);
        this.activeShiftId = null;
        this.loadSheet();
        this.sheetUpdated.emit();
      },
      error: (err) => {
        this.toast.error(err?.error?.message || 'Could not remove shift.');
      }
    });
  }

  savePreFlightTime(): void {
    const shift = this.activeShift;
    if (!shift || this.savingShift) return;
    if (this.preFlightDraft === shift.pre_flight_test_time) return;

    this.savingShift = true;
    this.cdr.markForCheck();

    this.api
      .put<{ data: SimulatorDailyShift }>(`/simulators/daily-sheet/shifts/${shift.id}`, {
        pre_flight_test_time: this.preFlightDraft
      })
      .subscribe({
        next: (res) => {
          this.savingShift = false;
          if (res?.data) {
            shift.pre_flight_test_time = res.data.pre_flight_test_time;
            this.preFlightDraft = res.data.pre_flight_test_time;
          }
          this.toast.success(`${shift.shift_name} pre-flight saved.`);
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.savingShift = false;
          this.toast.error(err?.error?.message || 'Failed to update pre-flight time.');
          this.cdr.markForCheck();
        }
      });
  }

  openBulk(mode: BulkTimeMode): void {
    const shift = this.activeShift;
    if (!shift || !this.bulkTimeModal) return;
    this.openStatusMenuEntryId = null;
    this.bulkTimeModal.open({ shift, mode });
  }

  openBulkProgram(): void {
    const shift = this.activeShift;
    if (!shift || !this.bulkProgramModal || !this.canEditSheet) return;
    this.openStatusMenuEntryId = null;
    this.bulkProgramModal.open({
      shift,
      stationKindLabel: STATION_KIND_LABELS[this.stationKind] || 'Station',
      programOptions: this.testProgramOptions
    });
  }

  onBulkProgramApplied(ev?: { test_program: string | null }): void {
    if (ev?.test_program) {
      this.savedTestPrograms = this.persistStringListItem(TEST_PROGRAMS_STORAGE_KEY, this.savedTestPrograms, ev.test_program);
    }
    this.loadSheet();
    this.loadCrewSuggestions();
    this.sheetUpdated.emit();
  }

  onEntryTestProgramChange(entry: SimulatorShiftEntry, value: string | null): void {
    const nextVal = value ? String(value).trim() : null;
    const prevVal = entry.test_program ? String(entry.test_program).trim() : null;
    if (nextVal === prevVal) return;
    if (nextVal) {
      this.savedTestPrograms = this.persistStringListItem(TEST_PROGRAMS_STORAGE_KEY, this.savedTestPrograms, nextVal);
    }
    this.patchEntry(entry, { test_program: nextVal });
  }

  onCreateTestProgram(entry: SimulatorShiftEntry, rawLabel: string): void {
    const clean = String(rawLabel || '').trim().slice(0, 80);
    if (!clean) return;
    this.savedTestPrograms = this.persistStringListItem(TEST_PROGRAMS_STORAGE_KEY, this.savedTestPrograms, clean);
    this.patchEntry(entry, { test_program: clean });
  }

  onEntryTestLeaderChange(entry: SimulatorShiftEntry, value: string | null): void {
    const nextVal = value ? String(value).trim() : null;
    const prevVal = entry.test_leader_name ? String(entry.test_leader_name).trim() : null;
    if (nextVal === prevVal) return;
    if (nextVal) {
      this.savedExternalLeaders = this.persistStringListItem(EXTERNAL_LEADERS_STORAGE_KEY, this.savedExternalLeaders, nextVal);
    }
    this.patchEntry(entry, { test_leader_name: nextVal });
  }

  onCreateTestLeader(entry: SimulatorShiftEntry, rawLabel: string): void {
    const clean = String(rawLabel || '').trim().slice(0, 120);
    if (!clean) return;
    this.savedExternalLeaders = this.persistStringListItem(EXTERNAL_LEADERS_STORAGE_KEY, this.savedExternalLeaders, clean);
    this.patchEntry(entry, { test_leader_name: clean });
  }

  toggleStatusMenu(entryId: number, ev: Event): void {
    ev.stopPropagation();
    this.openStatusMenuEntryId = this.openStatusMenuEntryId === entryId ? null : entryId;
    this.cdr.markForCheck();
  }

  pickStatus(entry: SimulatorShiftEntry, nextStatus: ShiftUsageStatus, ev: Event): void {
    ev.stopPropagation();
    this.openStatusMenuEntryId = null;
    this.setEntryStatus(entry, nextStatus);
  }

  setEntryStatus(entry: SimulatorShiftEntry, nextStatus: ShiftUsageStatus): void {
    if (entry.usage_status === nextStatus) return;
    const payload: Record<string, any> = { usage_status: nextStatus };
    if (nextStatus === 'READY' || nextStatus === 'NA') {
      payload['sim_testing_start'] = '00:00';
      payload['sim_testing_end'] = '00:00';
    }
    this.patchEntry(entry, payload);
  }

  onEntryTimeChange(entry: SimulatorShiftEntry, field: 'start' | 'end', value: string): void {
    const payload =
      field === 'start'
        ? { sim_testing_start: value || '00:00' }
        : { sim_testing_end: value || '00:00' };
    this.patchEntry(entry, payload);
  }

  isNoteDirty(entry: SimulatorShiftEntry): boolean {
    return (this.noteDrafts[entry.id] ?? '') !== (entry.notes ?? '');
  }

  noteRowCount(entryId: number): number {
    const text = this.noteDrafts[entryId] || '';
    if (!text) return 1;
    const lines = text.split('\n');
    let total = 0;
    for (const line of lines) {
      total += Math.max(1, Math.ceil(line.length / 44));
    }
    return Math.min(5, Math.max(1, total));
  }

  autoResizeTextarea(ev: Event): void {
    const el = ev.target as HTMLTextAreaElement | null;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  onNoteKeydown(ev: KeyboardEvent, entry: SimulatorShiftEntry): void {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      (ev.target as HTMLElement)?.blur();
      this.saveEntryNote(entry);
    }
  }

  openNoteModal(entry: SimulatorShiftEntry, ev?: Event): void {
    ev?.stopPropagation();
    this.noteModalEntry = entry;
    this.noteModalText = this.noteDrafts[entry.id] ?? entry.notes ?? '';
    this.cdr.markForCheck();
  }

  closeNoteModal(): void {
    this.noteModalEntry = null;
    this.cdr.markForCheck();
  }

  saveNoteFromModal(): void {
    const entry = this.noteModalEntry;
    if (!entry) return;
    this.noteDrafts[entry.id] = this.noteModalText;
    this.noteModalEntry = null;
    this.patchEntry(entry, { notes: this.noteModalText }, true);
  }

  openSessionModal(entry: SimulatorShiftEntry, ev?: Event): void {
    if (!this.showMissionCrewColumn) return;
    ev?.stopPropagation();
    this.sessionModalEntry = entry;
    this.sessionForm = {
      sim_testing_start: entry.sim_testing_start || '00:00',
      sim_testing_end: entry.sim_testing_end || '00:00',
      test_program: entry.test_program || '',
      mission_name: entry.mission_name || '',
      instructor_name: entry.instructor_name || '',
      pilot_name: entry.pilot_name || '',
      copilot_name: entry.copilot_name || '',
      scenario_code: entry.scenario_code || '',
      weather_profile: entry.weather_profile || '',
      notes: this.noteDrafts[entry.id] ?? entry.notes ?? ''
    };
    this.cdr.markForCheck();
  }

  closeSessionModal(): void {
    this.sessionModalEntry = null;
    this.cdr.markForCheck();
  }

  sessionModalPresets(): SimulatorShiftPreset[] {
    const presets = this.sessionModalEntry?.station?.schedule_config?.shift_presets;
    return Array.isArray(presets) ? presets : [];
  }

  applySessionPreset(preset: SimulatorShiftPreset): void {
    this.sessionForm = {
      ...this.sessionForm,
      sim_testing_start: preset.start || '07:00',
      sim_testing_end: preset.end || '13:00'
    };
    this.cdr.markForCheck();
  }

  saveSessionModal(): void {
    const entry = this.sessionModalEntry;
    if (!entry || this.savingSessionModal) return;
    this.savingSessionModal = true;
    this.cdr.markForCheck();

    const payload: Record<string, any> = {
      sim_testing_start: this.sessionForm.sim_testing_start || '00:00',
      sim_testing_end: this.sessionForm.sim_testing_end || '00:00',
      ...(this.showTestProgramColumn ? { test_program: this.sessionForm.test_program.trim() || null } : {}),
      mission_name: this.sessionForm.mission_name.trim() || null,
      instructor_name: this.sessionForm.instructor_name.trim() || null,
      pilot_name: this.sessionForm.pilot_name.trim() || null,
      copilot_name: this.sessionForm.copilot_name.trim() || null,
      scenario_code: this.sessionForm.scenario_code.trim() || null,
      weather_profile: this.sessionForm.weather_profile.trim() || null,
      notes: this.sessionForm.notes.trim() || null
    };

    this.api
      .patch<{ data: SimulatorShiftEntry }>(`/simulators/daily-sheet/entries/${entry.id}`, payload)
      .subscribe({
        next: (res) => {
          this.savingSessionModal = false;
          if (res?.data) {
            entry.usage_status = res.data.usage_status;
            entry.sim_testing_start = res.data.sim_testing_start;
            entry.sim_testing_end = res.data.sim_testing_end;
            entry.test_program = res.data.test_program ?? null;
            entry.test_leader_name = res.data.test_leader_name ?? null;
            entry.mission_name = res.data.mission_name;
            entry.instructor_name = res.data.instructor_name;
            entry.pilot_name = res.data.pilot_name;
            entry.copilot_name = res.data.copilot_name;
            entry.scenario_code = res.data.scenario_code;
            entry.weather_profile = res.data.weather_profile;
            entry.notes = res.data.notes;
            entry.duration_minutes = res.data.duration_minutes;
            this.noteDrafts[entry.id] = res.data.notes || '';
          }
          this.sessionModalEntry = null;
          this.recomputeSummary();
          this.loadCrewSuggestions();
          this.toast.success('Shift session details saved.');
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.savingSessionModal = false;
          this.toast.error(err?.error?.message || 'Failed to save session details.');
          this.cdr.markForCheck();
        }
      });
  }

  hasEntryMissionOrCrew(entry: SimulatorShiftEntry): boolean {
    return Boolean(
      entry.mission_name ||
      entry.instructor_name ||
      entry.pilot_name ||
      entry.copilot_name ||
      entry.scenario_code ||
      entry.weather_profile
    );
  }

  entryCrewSummary(entry: SimulatorShiftEntry): string {
    const parts: string[] = [];
    if (entry.instructor_name) parts.push(`Instr: ${entry.instructor_name}`);
    const pilots = [entry.pilot_name, entry.copilot_name].filter(Boolean).join(' / ');
    if (pilots) parts.push(`Pilot: ${pilots}`);
    return parts.join(' · ');
  }

  saveEntryNote(entry: SimulatorShiftEntry): void {
    const draft = this.noteDrafts[entry.id] ?? '';
    if (draft === (entry.notes ?? '')) return;
    this.patchEntry(entry, { notes: draft }, true);
  }

  private patchEntry(entry: SimulatorShiftEntry, payload: Record<string, any>, isNote = false, skipUndo = false): void {
    const snapshot = {
      usage_status: entry.usage_status,
      sim_testing_start: entry.sim_testing_start,
      sim_testing_end: entry.sim_testing_end,
      test_program: entry.test_program ?? null,
      test_leader_name: entry.test_leader_name ?? null,
      notes: entry.notes,
      duration_minutes: entry.duration_minutes,
      noteDraft: this.noteDrafts[entry.id]
    };

    const statusChanged = payload['usage_status'] !== undefined && payload['usage_status'] !== snapshot.usage_status;

    // Optimistic UI update so toggles feel instantaneous
    if (payload['usage_status'] !== undefined) entry.usage_status = payload['usage_status'];
    if (payload['sim_testing_start'] !== undefined) entry.sim_testing_start = payload['sim_testing_start'];
    if (payload['sim_testing_end'] !== undefined) entry.sim_testing_end = payload['sim_testing_end'];
    if (payload['test_program'] !== undefined) entry.test_program = payload['test_program'];
    if (payload['test_leader_name'] !== undefined) entry.test_leader_name = payload['test_leader_name'];
    if (payload['notes'] !== undefined) {
      entry.notes = payload['notes'];
      this.noteDrafts[entry.id] = payload['notes'] || '';
    }
    if (payload['usage_status'] === 'READY' || payload['usage_status'] === 'NA') {
      entry.duration_minutes = 0;
    } else if (payload['sim_testing_start'] !== undefined || payload['sim_testing_end'] !== undefined) {
      const [sh, sm] = String(entry.sim_testing_start || '00:00').split(':').map(Number);
      const [eh, em] = String(entry.sim_testing_end || '00:00').split(':').map(Number);
      if (![sh, sm, eh, em].some(Number.isNaN)) {
        const sMin = sh * 60 + sm;
        const eMin = eh * 60 + em;
        entry.duration_minutes = eMin >= sMin ? eMin - sMin : (1440 - sMin) + eMin;
      }
    }

    this.recomputeSummary();
    this.savingEntryIds.add(entry.id);
    this.cdr.markForCheck();

    this.api
      .patch<{ data: SimulatorShiftEntry }>(`/simulators/daily-sheet/entries/${entry.id}`, payload)
      .subscribe({
        next: (res) => {
          this.savingEntryIds.delete(entry.id);
          if (res?.data) {
            entry.usage_status = res.data.usage_status;
            entry.sim_testing_start = res.data.sim_testing_start;
            entry.sim_testing_end = res.data.sim_testing_end;
            entry.test_program = res.data.test_program ?? null;
            entry.test_leader_name = res.data.test_leader_name ?? null;
            entry.notes = res.data.notes;
            entry.duration_minutes = res.data.duration_minutes;
            this.noteDrafts[entry.id] = res.data.notes || '';
          }
          if (payload['test_program'] !== undefined || payload['test_leader_name'] !== undefined) {
            this.loadCrewSuggestions();
          }
          if (isNote) {
            this.savedEntryId = entry.id;
            if (this.savedEntryTimer) clearTimeout(this.savedEntryTimer);
            this.savedEntryTimer = setTimeout(() => {
              this.savedEntryTimer = null;
              if (this.savedEntryId === entry.id) {
                this.savedEntryId = null;
                this.cdr.markForCheck();
              }
            }, 1400);
          }
          if (statusChanged && !skipUndo) {
            const devName = entry.station?.bay_code || entry.station?.code || 'Station';
            this.toastAction.showUndo(
              `${devName} set to ${this.statusMeta(entry.usage_status).label}.`,
              () => {
                this.patchEntry(
                  entry,
                  {
                    usage_status: snapshot.usage_status,
                    sim_testing_start: snapshot.sim_testing_start,
                    sim_testing_end: snapshot.sim_testing_end
                  },
                  false,
                  true
                );
              },
              { type: 'info', title: 'Status Updated' }
            );
          }
          this.recomputeSummary();
          this.sheetUpdated.emit();
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.savingEntryIds.delete(entry.id);
          // Rollback optimistic snapshot on API failure
          entry.usage_status = snapshot.usage_status;
          entry.sim_testing_start = snapshot.sim_testing_start;
          entry.sim_testing_end = snapshot.sim_testing_end;
          entry.test_program = snapshot.test_program;
          entry.test_leader_name = snapshot.test_leader_name;
          entry.notes = snapshot.notes;
          entry.duration_minutes = snapshot.duration_minutes;
          this.noteDrafts[entry.id] = snapshot.noteDraft;
          this.recomputeSummary();
          this.toast.error(err?.error?.message || 'Failed to save station row.');
          this.cdr.markForCheck();
        }
      });
  }

  private recomputeSummary(): void {
    if (!this.sheet) return;
    const rank: Record<string, number> = { READY: 1, IN_USE: 2, NA: 3 };
    const effectiveBySim = new Map<number, ShiftUsageStatus>();
    let totalMinutes = 0;
    for (const s of this.sheet.shifts) {
      for (const e of s.entries || []) {
        const cur = effectiveBySim.get(e.simulator_id);
        const st = e.usage_status || 'READY';
        if (!cur || (rank[st] || 0) >= (rank[cur] || 0)) {
          effectiveBySim.set(e.simulator_id, st);
        }
        totalMinutes += Number(e.duration_minutes) || 0;
      }
    }
    let inUse = 0;
    let ready = 0;
    let na = 0;
    for (const st of effectiveBySim.values()) {
      if (st === 'IN_USE') inUse += 1;
      else if (st === 'NA') na += 1;
      else ready += 1;
    }
    this.sheet.summary = {
      ...this.sheet.summary,
      in_use_count: inUse,
      ready_count: ready,
      na_count: na,
      total_session_minutes: totalMinutes
    };
  }

  onBulkApplied(): void {
    this.loadSheet();
    this.sheetUpdated.emit();
  }

  countShiftInUse(shift: SimulatorDailyShift): number {
    return (shift.entries || []).filter((e) => e.usage_status === 'IN_USE').length;
  }

  countShiftNa(shift: SimulatorDailyShift): number {
    return (shift.entries || []).filter((e) => e.usage_status === 'NA').length;
  }

  statusMeta(status: ShiftUsageStatus) {
    return SHIFT_USAGE_STATUS_META[status] || SHIFT_USAGE_STATUS_META.READY;
  }

  fmtDuration(minutes?: number | null): string {
    return formatMinutesHhMm(minutes);
  }

  fmtHoursCell(minutes?: number | null): string {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    return m === 0 ? '—' : formatMinutesHhMm(m);
  }

  triggerMntModal(entry: SimulatorShiftEntry, ev?: Event): void {
    ev?.stopPropagation();
    const label = entry.station?.name || entry.station?.code || `Station #${entry.simulator_id}`;
    this.openMntRecords.emit({ simulatorId: entry.simulator_id, stationName: label });
  }

  triggerWorkspace(entry: SimulatorShiftEntry, ev: Event): void {
    ev.stopPropagation();
    this.openWorkspace.emit(entry.simulator_id);
  }

  trackByShiftId(_: number, s: SimulatorDailyShift): number {
    return s.id;
  }

  trackByEntryId(_: number, e: SimulatorShiftEntry): number {
    return e.id;
  }

  trackByString(_: number, val: string): string {
    return val;
  }
}
