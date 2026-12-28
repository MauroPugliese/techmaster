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
import { RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ApiService, AuthService, ConfirmService, ToastService } from '../../../core/services/services';
import {
  FleetReplacedComponentSummary,
  InventoryItem,
  PowerScheduleMode,
  Simulator,
  SimulatorScheduleConfig,
  SimulatorStationKind,
  SimulatorStatus,
  SimulatorSubsystem,
  SimulatorSubsystemCode,
  SimulatorSubsystemStatus,
  SubsystemHistoryEntry
} from '../../../core/models/interfaces';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { ReportButtonComponent } from '../../../shared/components/report-button/report-button.component';
import { HairlineFigureComponent } from '../../../shared/components/hairline-figure/hairline-figure.component';
import { UiRadialGaugeComponent } from '../../../shared/ui/ui-radial-gauge.component';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import {
  MotionCountUpDirective,
  MotionSpotlightDirective,
  expandCollapse
} from '../../../shared/animations';
import {
  DEVICE_SUBSYSTEM_OPTIONS,
  SIM_STATUS_META,
  STATION_KIND_LABELS,
  SUBSYSTEM_META,
  SUBSYSTEM_STATUS_META,
  TEST_DEVICE_STATUS_OPTIONS
} from '../simulator-helpers';

export type SimulatorWorkspaceTab = 'overview' | 'subsystems';

@Component({
    selector: 'app-simulator-workspace',
    imports: [
        CommonModule,
        FormsModule,
        DatePipe,
        RouterLink,
        DropdownComponent,
        DropdownOptionComponent,
        DateTimePickerComponent,
        ReportButtonComponent,
        HairlineFigureComponent,
        UiRadialGaugeComponent,
        SlidingTabsDirective,
        MotionSpotlightDirective,
        MotionCountUpDirective
    ],
    templateUrl: './simulator-workspace.component.html',
    styleUrls: ['./simulator-workspace.component.scss'],
    animations: [expandCollapse],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class SimulatorWorkspaceComponent implements OnChanges, OnDestroy {
  private readonly destroy$ = new Subject<void>();
  private dossierReqSeq = 0;

  @Input() simulatorId: number | null = null;
  @Input() fleet: Simulator[] = [];
  @Input() initialTab: SimulatorWorkspaceTab = 'overview';

  @Output() closeWorkspace = new EventEmitter<void>();
  @Output() switchSimulator = new EventEmitter<number>();
  @Output() editSimulatorRequested = new EventEmitter<Simulator>();
  @Output() fleetChanged = new EventEmitter<void>();
  @Output() tabChanged = new EventEmitter<SimulatorWorkspaceTab>();
  @Output() openMntRecords = new EventEmitter<{ simulatorId: number; stationName: string }>();

  activeTab: SimulatorWorkspaceTab = 'overview';
  loading = false;
  dossier: Simulator | null = null;

  // Overview & Power Config
  configStatus: SimulatorStatus = 'READY';
  configCommissionDate: Date | null = null;
  configPowerSchedule: PowerScheduleMode = '24x5';
  configCustomHours = 24;
  configCustomDays: number[] = [1, 2, 3, 4, 5];
  configCustomLabel = '';
  configNotes = '';
  savingConfig = false;

  readonly weekDayOptions = [
    { day: 1, label: 'Mon' },
    { day: 2, label: 'Tue' },
    { day: 3, label: 'Wed' },
    { day: 4, label: 'Thu' },
    { day: 5, label: 'Fri' },
    { day: 6, label: 'Sat' },
    { day: 0, label: 'Sun' }
  ];

  // Add / Log Replacement / Edit Replaced Component inline panel
  showSubForm = false;
  showFleetBenchmarks = false;
  fleetBenchQuery = '';
  editingSub: SimulatorSubsystem | null = null;
  warehouseItems: InventoryItem[] = [];
  componentSearchQuery = '';
  expandedSubIds = new Set<number>();
  subForm: {
    warehouse_item_id: number | null;
    deduct_stock: boolean;
    subsystem_code: SimulatorSubsystemCode;
    name: string;
    part_number: string;
    previous_serial_number: string;
    serial_number: string;
    status: SimulatorSubsystemStatus;
    installed_date: Date | null;
    reason: string;
    notes: string;
  } = this.emptySubForm();
  savingSub = false;

  readonly deviceStatusOptions = TEST_DEVICE_STATUS_OPTIONS;
  readonly subsystemOptions = DEVICE_SUBSYSTEM_OPTIONS;

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private toast: ToastService,
    private confirm: ConfirmService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['initialTab'] && this.initialTab) {
      this.activeTab = this.initialTab === 'subsystems' ? 'subsystems' : 'overview';
    }
    if (changes['simulatorId'] && this.simulatorId) {
      this.loadDossier(this.simulatorId);
    }
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private emptySubForm() {
    return {
      warehouse_item_id: null as number | null,
      deduct_stock: true,
      subsystem_code: 'POWER_POE' as SimulatorSubsystemCode,
      name: '',
      part_number: '',
      previous_serial_number: '',
      serial_number: '',
      status: 'NOMINAL' as SimulatorSubsystemStatus,
      installed_date: new Date() as Date | null,
      reason: '',
      notes: ''
    };
  }

  loadDossier(id: number, silent = false): void {
    const seq = ++this.dossierReqSeq;
    if (!silent || !this.dossier || this.dossier.id !== id) {
      this.loading = true;
      this.showFleetBenchmarks = false;
      this.fleetBenchQuery = '';
      this.cdr.markForCheck();
    }

    this.api.get<any>(`/simulators/${id}`).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        if (seq !== this.dossierReqSeq) return;
        this.dossier = res?.data || null;
        this.warehouseItems = Array.isArray(this.dossier?.warehouse_items) ? this.dossier!.warehouse_items! : [];
        if (this.dossier) {
          this.configStatus = this.dossier.status || 'READY';
          const cfg = this.dossier.schedule_config;
          const commIso = cfg?.commission_date || this.dossier.created_at?.slice(0, 10) || null;
          this.configCommissionDate = commIso ? new Date(`${commIso.slice(0, 10)}T00:00:00`) : null;
          const psRaw = String(cfg?.power_schedule || '24x5').toLowerCase();
          this.configPowerSchedule = psRaw === '24x7' ? '24x7' : (psRaw === 'custom' ? 'custom' : '24x5');
          this.configCustomHours = Number(cfg?.custom_power_hours_per_day) || 24;
          this.configCustomDays = cfg?.custom_power_days?.length
            ? [...cfg.custom_power_days]
            : [1, 2, 3, 4, 5];
          this.configCustomLabel = cfg?.custom_power_label || '';
          this.configNotes = this.dossier.notes || '';
        }
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.dossierReqSeq) return;
        this.loading = false;
        this.toast.error('Failed to load device dossier.');
        this.cdr.markForCheck();
      }
    });
  }

  get powerScheduleBadgeLabel(): string {
    if (this.dossier?.hours_summary?.power_schedule_label && this.configPowerSchedule === this.dossier?.hours_summary?.power_schedule) {
      if (this.configPowerSchedule === '24x7') return '24h · 7/7 Continuous';
      if (this.configPowerSchedule === '24x5') return '24h · 5/7 Mon–Fri';
      return this.dossier.hours_summary.power_schedule_label;
    }
    if (this.configPowerSchedule === '24x7') return '24h · 7/7 Continuous';
    if (this.configPowerSchedule === '24x5') return '24h · 5/7 Mon–Fri';
    const lbl = (this.configCustomLabel || '').trim();
    if (lbl) return lbl;
    return `${this.configCustomHours || 24}h · ${(this.configCustomDays || []).length || 5}/7 Custom`;
  }

  get powerScheduleShortLabel(): string {
    if (this.configPowerSchedule === '24x7') return '24/7';
    if (this.configPowerSchedule === '24x5') return '24/5';
    return (this.configCustomLabel || '').trim() || `${this.configCustomHours || 24}h · ${(this.configCustomDays || []).length || 5}/7`;
  }

  isConfigCustomDayActive(day: number): boolean {
    return (this.configCustomDays || []).includes(day);
  }

  toggleConfigCustomDay(day: number): void {
    const current = this.configCustomDays || [1, 2, 3, 4, 5];
    if (current.includes(day)) {
      if (current.length <= 1) return;
      this.configCustomDays = current.filter(d => d !== day);
    } else {
      this.configCustomDays = [...current, day].sort((a, b) => a - b);
    }
    this.cdr.markForCheck();
  }

  selectTab(tab: SimulatorWorkspaceTab): void {
    this.activeTab = tab;
    this.tabChanged.emit(tab);
  }

  get replacedSubsystems(): SimulatorSubsystem[] {
    return (this.dossier?.subsystems || []).filter(s => s.is_replaced !== false);
  }

  get filteredReplacedSubsystems(): SimulatorSubsystem[] {
    const q = this.componentSearchQuery.trim().toLowerCase();
    const list = this.replacedSubsystems;
    if (!q) return list;
    return list.filter(s => {
      const hay = `${s.name || ''} ${s.part_number || ''} ${s.serial_number || ''} ${s.previous_serial_number || ''} ${s.replacement_reason || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  get knownComponentNames(): string[] {
    const set = new Set<string>(this.dossier?.known_component_names || []);
    for (const s of this.replacedSubsystems) {
      if (s.name) set.add(s.name);
    }
    for (const w of this.warehouseItems) {
      if (w.name) set.add(w.name);
    }
    if (set.size === 0) {
      set.add('Camera PSU (PoE)');
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  get knownPartNumbers(): string[] {
    const set = new Set<string>();
    for (const w of this.warehouseItems) {
      const pn = String(w.part_number || w.sku || '').trim();
      if (pn) set.add(pn);
    }
    for (const s of this.replacedSubsystems) {
      const pn = String(s.part_number || '').trim();
      if (pn) set.add(pn);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  get selectedWarehouseItem(): InventoryItem | null {
    if (!this.subForm.warehouse_item_id) return null;
    return this.warehouseItems.find(w => Number(w.id) === Number(this.subForm.warehouse_item_id)) || null;
  }

  get fleetBenchmarks(): Array<{
    stat: FleetReplacedComponentSummary;
    onThisStation: SimulatorSubsystem | null;
  }> {
    const stats = this.dossier?.fleet_component_stats || [];
    const byName = new Map(
      this.replacedSubsystems.map(s => [String(s.name || '').trim().toLowerCase(), s])
    );
    return stats.map(stat => ({
      stat,
      onThisStation: byName.get(String(stat.component_name || '').trim().toLowerCase()) || null
    }));
  }

  get filteredFleetBenchmarks() {
    const q = this.fleetBenchQuery.trim().toLowerCase();
    if (!q) return this.fleetBenchmarks;
    return this.fleetBenchmarks.filter(b =>
      String(b.stat.component_name || '').toLowerCase().includes(q) ||
      String(b.stat.subsystem_code || '').toLowerCase().includes(q)
    );
  }

  get fleetBenchMissingCount(): number {
    return this.fleetBenchmarks.filter(b => !b.onThisStation).length;
  }

  fleetRolloutPct(stat: FleetReplacedComponentSummary): number {
    const total = Math.max(1, Number(stat.total_stations_in_scope) || 1);
    return Math.min(100, Math.round(((Number(stat.stations_replaced_count) || 0) / total) * 100));
  }

  get testingBarPct(): number {
    const hs = this.dossier?.hours_summary;
    if (!hs || !hs.scheduled_power_hours) return 0;
    return Math.min(100, Math.round((hs.testing_hours / hs.scheduled_power_hours) * 100));
  }

  get offlineBarPct(): number {
    const hs = this.dossier?.hours_summary;
    if (!hs || !hs.scheduled_power_hours) return 0;
    return Math.min(100 - this.testingBarPct, Math.round((hs.offline_hours / hs.scheduled_power_hours) * 100));
  }

  get standbyBarPct(): number {
    return Math.max(0, 100 - this.testingBarPct - this.offlineBarPct);
  }

  get currentFleetIndex(): number {
    const id = this.dossier?.id ?? this.simulatorId;
    if (!id || !this.fleet.length) return -1;
    return this.fleet.findIndex((s) => s.id === id);
  }

  onSwitcherSelect(nextId: number): void {
    const numId = Number(nextId);
    if (!numId || numId === (this.dossier?.id ?? this.simulatorId)) return;
    this.switchSimulator.emit(numId);
  }

  stepSimulator(delta: number): void {
    if (this.fleet.length <= 1) return;
    const idx = this.currentFleetIndex;
    const base = idx >= 0 ? idx : 0;
    const nextIdx = (base + delta + this.fleet.length) % this.fleet.length;
    const target = this.fleet[nextIdx];
    if (target) {
      this.switchSimulator.emit(target.id);
    }
  }

  simStatusMeta(st?: SimulatorStatus) {
    return SIM_STATUS_META[st || 'READY'] || SIM_STATUS_META.READY;
  }

  stationKindLabel(kind?: SimulatorStationKind): string {
    return STATION_KIND_LABELS[kind || 'TEST_PLACE'] || 'Test Place';
  }

  dailyShiftsViewFor(sim: Simulator): string {
    if (sim.station_kind === 'IOS_CONSOLE') return 'ios-consoles';
    if (sim.station_kind === 'PROC_DEVICE') return 'proc-devices';
    return 'test-places';
  }

  subMeta(code?: string) {
    return (SUBSYSTEM_META as any)[code || 'COMPONENT'] || SUBSYSTEM_META.COMPONENT;
  }

  subStatusMeta(st?: SimulatorSubsystemStatus) {
    return SUBSYSTEM_STATUS_META[st || 'NOMINAL'] || SUBSYSTEM_STATUS_META.NOMINAL;
  }

  triggerMntModal(): void {
    if (!this.dossier) return;
    this.openMntRecords.emit({ simulatorId: this.dossier.id, stationName: this.dossier.name });
  }

  private toDateOnlyString(d: Date | null): string | null {
    if (!d) return null;
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${yr}-${mo}-${da}`;
  }

  saveOverviewConfig(): void {
    if (!this.dossier || this.savingConfig) return;
    if (this.configPowerSchedule === 'custom') {
      const ch = Number(this.configCustomHours);
      if (!Number.isFinite(ch) || ch < 0.5 || ch > 24) {
        this.toast.warning('Custom hours per day must be between 0.5 and 24.');
        return;
      }
      if (!this.configCustomDays || this.configCustomDays.length === 0) {
        this.toast.warning('Select at least one active day for the custom power schedule.');
        return;
      }
    }

    this.savingConfig = true;
    const existingCfg = this.dossier.schedule_config;
    const nextCfg: SimulatorScheduleConfig = {
      operating_start: existingCfg?.operating_start || '06:30',
      operating_end: existingCfg?.operating_end || '18:00',
      default_slot_hours: existingCfg?.default_slot_hours || 6,
      turnaround_minutes: existingCfg?.turnaround_minutes || 0,
      slot_presets: existingCfg?.slot_presets || [],
      shift_presets: existingCfg?.shift_presets || [],
      commission_date: this.toDateOnlyString(this.configCommissionDate),
      power_schedule: this.configPowerSchedule,
      ...(this.configPowerSchedule === 'custom' ? {
        custom_power_hours_per_day: Math.round(Number(this.configCustomHours) * 10) / 10,
        custom_power_days: [...this.configCustomDays].sort((a, b) => a - b),
        custom_power_label: this.configCustomLabel.trim() || null
      } : {})
    };

    this.api.put<any>(`/simulators/${this.dossier.id}`, {
      status: this.configStatus,
      schedule_config: nextCfg,
      daily_available_hours: this.configPowerSchedule === 'custom'
        ? Math.round(Number(this.configCustomHours) * 10) / 10
        : 24,
      notes: this.configNotes.trim() || null
    }).subscribe({
      next: () => {
        this.savingConfig = false;
        this.toast.success('Device status & power schedule updated.');
        this.loadDossier(this.dossier!.id);
        this.fleetChanged.emit();
      },
      error: (err) => {
        this.savingConfig = false;
        this.toast.error(err?.error?.message || 'Unable to save station configuration.');
        this.cdr.markForCheck();
      }
    });
  }

  // ── Replaced Components Actions & Warehouse Auto-Fill ──────────────────────
  private mapWarehouseSubsystemCode(raw?: string | null, fallbackName = ''): SimulatorSubsystemCode | null {
    const valid = new Set(this.subsystemOptions.map(o => o.code));
    const upper = String(raw || '').trim().toUpperCase() as SimulatorSubsystemCode;
    if (valid.has(upper)) return upper;
    const low = `${raw || ''} ${fallbackName}`.toLowerCase();
    if (low.includes('poe') || low.includes('psu') || low.includes('power') || low.includes('aliment')) return 'POWER_POE';
    if (low.includes('cam') || low.includes('vision') || low.includes('telecam')) return 'CAMERA';
    if (low.includes('net') || low.includes('switch') || low.includes('lan') || low.includes('router')) return 'NETWORK';
    if (low.includes('disp') || low.includes('monit') || low.includes('screen')) return 'DISPLAY';
    if (low.includes('pc') || low.includes('host') || low.includes('ssd') || low.includes('usb')) return 'PERIPHERALS';
    return null;
  }

  private resolvePreviousSerial(cleanName: string, pn: string): string {
    const nLow = cleanName.trim().toLowerCase();
    const pLow = pn.trim().toLowerCase();

    const matchedSub = this.replacedSubsystems.find(s =>
      (nLow && String(s.name || '').trim().toLowerCase() === nLow && s.serial_number) ||
      (pLow && String(s.part_number || '').trim().toLowerCase() === pLow && s.serial_number)
    );
    if (matchedSub?.serial_number) return matchedSub.serial_number;

    const simId = Number(this.dossier?.id || 0);
    if (simId) {
      const installedMatch = this.warehouseItems.find(w =>
        Number(w.installed_simulator_id) === simId &&
        w.id !== this.subForm.warehouse_item_id &&
        ((pLow && (String(w.part_number || '').toLowerCase() === pLow || String(w.sku || '').toLowerCase() === pLow)) ||
         (nLow && String(w.name || '').trim().toLowerCase() === nLow)) &&
        Boolean(w.serial_number)
      );
      if (installedMatch?.serial_number) return installedMatch.serial_number;
    }

    return '';
  }

  onWarehouseItemSelected(itemId: number | null): void {
    const id = itemId ? Number(itemId) : null;
    if (!id) {
      this.subForm = { ...this.subForm, warehouse_item_id: null };
      this.cdr.markForCheck();
      return;
    }

    const item = this.warehouseItems.find(w => Number(w.id) === id);
    if (!item) return;

    const resolvedPn = String(item.part_number || item.sku || '').trim();
    const mappedCode = this.mapWarehouseSubsystemCode(item.subsystem_code, item.name);
    const prevSn = this.resolvePreviousSerial(item.name || '', resolvedPn);

    this.subForm = {
      ...this.subForm,
      warehouse_item_id: item.id,
      name: item.name || this.subForm.name,
      part_number: resolvedPn || this.subForm.part_number,
      subsystem_code: mappedCode || this.subForm.subsystem_code,
      serial_number: String(item.serial_number || '').trim() || this.subForm.serial_number,
      previous_serial_number: this.subForm.previous_serial_number || prevSn,
      deduct_stock: Number(item.quantity || 0) > 0
    };
    this.cdr.markForCheck();
  }

  onComponentNameSelected(rawName: string): void {
    const clean = String(rawName || '').trim();
    const low = clean.toLowerCase();
    const next = { ...this.subForm, name: clean };

    if (low) {
      const whMatch = this.warehouseItems.find(w => String(w.name || '').trim().toLowerCase() === low);
      if (whMatch) {
        const pn = String(whMatch.part_number || whMatch.sku || '').trim();
        next.warehouse_item_id = whMatch.id;
        if (pn) next.part_number = pn;
        const mapped = this.mapWarehouseSubsystemCode(whMatch.subsystem_code, whMatch.name);
        if (mapped) next.subsystem_code = mapped;
        if (whMatch.serial_number && !next.serial_number) next.serial_number = String(whMatch.serial_number).trim();
        next.deduct_stock = Number(whMatch.quantity || 0) > 0;
        if (!next.previous_serial_number) {
          next.previous_serial_number = this.resolvePreviousSerial(clean, pn);
        }
      } else if (!next.previous_serial_number) {
        next.previous_serial_number = this.resolvePreviousSerial(clean, next.part_number || '');
      }
    }

    this.subForm = next;
    this.cdr.markForCheck();
  }

  onPartNumberSelectedOrTyped(rawPn: string): void {
    const cleanPn = String(rawPn || '').trim();
    const pnLow = cleanPn.toLowerCase();
    const next = { ...this.subForm, part_number: cleanPn };

    if (pnLow) {
      const whMatch = this.warehouseItems.find(w =>
        String(w.part_number || '').trim().toLowerCase() === pnLow ||
        String(w.sku || '').trim().toLowerCase() === pnLow
      );
      if (whMatch) {
        next.warehouse_item_id = whMatch.id;
        if (whMatch.name) next.name = whMatch.name;
        const mapped = this.mapWarehouseSubsystemCode(whMatch.subsystem_code, whMatch.name);
        if (mapped) next.subsystem_code = mapped;
        if (whMatch.serial_number && !next.serial_number) next.serial_number = String(whMatch.serial_number).trim();
        next.deduct_stock = Number(whMatch.quantity || 0) > 0;
        if (!next.previous_serial_number) {
          next.previous_serial_number = this.resolvePreviousSerial(whMatch.name || '', cleanPn);
        }
      } else {
        const subMatch = this.replacedSubsystems.find(s => String(s.part_number || '').trim().toLowerCase() === pnLow);
        if (subMatch) {
          if (!next.name) next.name = subMatch.name;
          if (!next.previous_serial_number && subMatch.serial_number) {
            next.previous_serial_number = subMatch.serial_number;
          }
        }
      }
    }

    this.subForm = next;
    this.cdr.markForCheck();
  }

  onCreatePartNumber(rawPn: string): void {
    const clean = String(rawPn || '').trim().slice(0, 100);
    if (!clean) return;
    this.onPartNumberSelectedOrTyped(clean);
  }

  toggleSubHistory(subId: number): void {
    const next = new Set(this.expandedSubIds);
    if (next.has(subId)) {
      next.delete(subId);
    } else {
      next.add(subId);
    }
    this.expandedSubIds = next;
    this.cdr.markForCheck();
  }

  isSubHistoryExpanded(subId: number): boolean {
    return this.expandedSubIds.has(subId);
  }

  subHistoryEntries(sub: SimulatorSubsystem): SubsystemHistoryEntry[] {
    if (Array.isArray(sub.history) && sub.history.length > 0) {
      return sub.history;
    }
    return [{
      maintenance_id: Number(sub.last_maintenance_id || 0),
      replaced_at: sub.installed_at || sub.last_calibrated_at || null,
      title: sub.replacement_reason || `${sub.name} installed`,
      part_number: sub.part_number || null,
      previous_serial_number: sub.previous_serial_number || null,
      serial_number: sub.serial_number || null,
      status: 'COMPLETED',
      notes: sub.notes || sub.replacement_reason || null,
      technician_name: null,
      runtime_hours: Number(sub.component_hours?.effective_power_on_hours || 0),
      is_current: true
    }];
  }

  formatElapsedSince(sub: SimulatorSubsystem): string {
    if (!sub.installed_at) return `${sub.days_since_install ?? 0}d ago`;
    const instMs = new Date(sub.installed_at).getTime();
    if (Number.isNaN(instMs)) return `${sub.days_since_install ?? 0}d ago`;
    const diffHours = Math.max(0, Math.floor((Date.now() - instMs) / 3600000));
    if (diffHours < 1) return 'just now';
    if (diffHours < 24) return `${diffHours}h ago`;
    return `${sub.days_since_install ?? Math.floor(diffHours / 24)}d ago`;
  }

  openLogReplacement(preset?: { name?: string; subsystem_code?: SimulatorSubsystemCode; prevSerial?: string; partNumber?: string }): void {
    this.editingSub = null;
    this.subForm = this.emptySubForm();
    if (preset?.partNumber) {
      this.onPartNumberSelectedOrTyped(preset.partNumber);
    }
    if (preset?.name) {
      this.onComponentNameSelected(preset.name);
    }
    if (preset?.subsystem_code) {
      this.subForm = { ...this.subForm, subsystem_code: preset.subsystem_code };
    }
    if (preset?.prevSerial) {
      this.subForm = { ...this.subForm, previous_serial_number: preset.prevSerial };
    }
    this.showSubForm = true;
    this.cdr.markForCheck();
  }

  openReplaceAgain(sub: SimulatorSubsystem): void {
    this.openLogReplacement({
      name: sub.name,
      subsystem_code: sub.subsystem_code,
      prevSerial: sub.serial_number || '',
      partNumber: sub.part_number || ''
    });
  }

  openEditSubsystem(sub: SimulatorSubsystem): void {
    this.editingSub = sub;
    const inst = sub.installed_at ? new Date(sub.installed_at) : new Date();
    const pnLow = String(sub.part_number || '').trim().toLowerCase();
    const nLow = String(sub.name || '').trim().toLowerCase();
    const matchedWh = this.warehouseItems.find(w =>
      (pnLow && (String(w.part_number || '').trim().toLowerCase() === pnLow || String(w.sku || '').trim().toLowerCase() === pnLow)) ||
      (nLow && String(w.name || '').trim().toLowerCase() === nLow)
    );
    this.subForm = {
      warehouse_item_id: matchedWh?.id ?? null,
      deduct_stock: false,
      subsystem_code: sub.subsystem_code || 'COMPONENT',
      name: sub.name,
      part_number: sub.part_number || '',
      previous_serial_number: sub.previous_serial_number || '',
      serial_number: sub.serial_number || '',
      status: sub.status || 'NOMINAL',
      installed_date: !Number.isNaN(inst.getTime()) ? inst : new Date(),
      reason: sub.replacement_reason || '',
      notes: sub.notes || ''
    };
    this.showSubForm = true;
    this.cdr.markForCheck();
  }

  onCreateKnownComponentName(raw: string): void {
    const clean = String(raw || '').trim().slice(0, 150);
    if (!clean) return;
    this.onComponentNameSelected(clean);
  }

  saveSubsystem(): void {
    if (!this.dossier || this.savingSub) return;
    const cleanName = this.subForm.name.trim();
    if (!cleanName) {
      this.toast.warning('Replaced component name is required.');
      return;
    }

    this.savingSub = true;
    this.cdr.markForCheck();
    const installedIso = (this.subForm.installed_date || new Date()).toISOString();
    const cleanPn = this.subForm.part_number.trim() || null;
    const prevSn = this.subForm.previous_serial_number.trim() || null;
    const newSn = this.subForm.serial_number.trim() || null;

    if (this.editingSub) {
      this.api.put<any>(`/simulators/${this.dossier.id}/subsystems/${this.editingSub.id}`, {
        subsystem_code: this.subForm.subsystem_code,
        name: cleanName,
        part_number: cleanPn,
        previous_serial_number: prevSn,
        serial_number: newSn,
        status: this.subForm.status,
        installed_at: installedIso,
        replacement_reason: this.subForm.reason.trim() || null,
        notes: this.subForm.notes.trim() || null
      }).subscribe({
        next: () => {
          this.savingSub = false;
          this.showSubForm = false;
          this.toast.success('Replaced component updated.');
          this.loadDossier(this.dossier!.id);
          this.fleetChanged.emit();
        },
        error: (err) => {
          this.savingSub = false;
          this.toast.error(err?.error?.message || 'Unable to update component.');
          this.cdr.markForCheck();
        }
      });
      return;
    }

    // Unified single maintenance report: creates COMPLETED MaintenanceRecord, optional warehouse stock deduction & auto-syncs Replaced Component!
    const reasonText = this.subForm.reason.trim() || `Replaced ${cleanName}`;
    const whItem = this.selectedWarehouseItem;
    const shouldDeduct = Boolean(whItem && this.subForm.deduct_stock && Number(whItem.quantity || 0) > 0);
    const partsUsed = whItem
      ? [{
          item_id: whItem.id,
          sku: whItem.sku,
          part_number: cleanPn || whItem.part_number || whItem.sku || null,
          broken_serial_number: prevSn,
          new_serial_number: newSn,
          name: cleanName,
          quantity: 1,
          unit: whItem.unit || 'pcs'
        }]
      : [];

    this.api.post<any>('/maintenance', {
      simulator_id: this.dossier.id,
      type: 'CORRECTIVE',
      status: 'COMPLETED',
      priority: 'MEDIUM',
      severity: 'MINOR',
      subsystem_code: this.subForm.subsystem_code,
      component_name: cleanName,
      part_number: cleanPn,
      broken_serial_number: prevSn,
      new_serial_number: newSn,
      deduct_stock: shouldDeduct,
      ...(partsUsed.length > 0 ? { parts_used: partsUsed } : {}),
      title: `${cleanName} replaced`,
      description: this.subForm.notes.trim() || reasonText,
      scheduled_date: installedIso,
      completed_date: installedIso,
      replaced_components: [
        {
          name: cleanName,
          subsystem_code: this.subForm.subsystem_code,
          part_number: cleanPn,
          previous_serial_number: prevSn,
          serial_number: newSn,
          replacement_reason: reasonText,
          notes: this.subForm.notes.trim() || null,
          installed_at: installedIso
        }
      ]
    }).subscribe({
      next: () => {
        this.savingSub = false;
        this.showSubForm = false;
        this.toast.success('Maintenance report & component replacement saved.');
        this.loadDossier(this.dossier!.id);
        this.fleetChanged.emit();
      },
      error: (err) => {
        this.savingSub = false;
        this.toast.error(err?.error?.message || 'Unable to log component replacement.');
        this.cdr.markForCheck();
      }
    });
  }

  changeSubsystemStatus(sub: SimulatorSubsystem, status: SimulatorSubsystemStatus): void {
    if (!this.dossier || sub.status === status) return;
    this.api.put<any>(`/simulators/${this.dossier.id}/subsystems/${sub.id}`, { status }).subscribe({
      next: () => {
        this.toast.success(`${sub.name} marked ${status}.`);
        this.loadDossier(this.dossier!.id);
        this.fleetChanged.emit();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to update component status.')
    });
  }

  async deleteSubsystem(sub: SimulatorSubsystem): Promise<void> {
    if (!this.dossier) return;
    const ok = await this.confirm.confirm(
      `Remove replaced component "${sub.name}" from ${this.dossier.code}?`,
      'Remove Component Record',
      true
    );
    if (!ok) return;

    this.api.delete(`/simulators/${this.dossier.id}/subsystems/${sub.id}`).subscribe({
      next: () => {
        this.toast.success('Component record removed.');
        this.loadDossier(this.dossier!.id);
        this.fleetChanged.emit();
      },
      error: () => this.toast.error('Unable to remove component record.')
    });
  }
}
