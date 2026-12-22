import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import {
  TestPlaceDailyPlan,
  TestPlaceDayStatus,
  TestPlaceScheduleImportPreview,
  TestPlaceScheduleSummary
} from '../../../core/models/interfaces';
import { ApiService, AuthService, ConfirmService, ToastService } from '../../../core/services/services';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import { MotionCountUpDirective, modalPanel, overlayBackdrop } from '../../../shared/animations';

const DAY_STATUS_META: Record<TestPlaceDayStatus, { label: string; bg: string; color: string; border: string }> = {
  SCHEDULED:  { label: 'Scheduled',      bg: '#DCFCE7', color: '#15803D', border: '#86EFAC' },
  NO_TESTING: { label: 'No Testing',     bg: '#F1F5F9', color: '#475569', border: '#CBD5E1' },
  VACATION:   { label: 'Vacation',       bg: '#E0F2FE', color: '#0369A1', border: '#7DD3FC' },
  ABSENT:     { label: 'Absent',         bg: '#FEF3C7', color: '#B45309', border: '#FCD34D' },
  HOLIDAY:    { label: 'Public Holiday', bg: '#F3E8FF', color: '#7E22CE', border: '#D8B4FE' }
};

@Component({
  selector: 'app-test-place-import-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DropdownComponent, DropdownOptionComponent, MotionCountUpDirective],
  templateUrl: './test-place-import-modal.component.html',
  styleUrls: ['./test-place-import-modal.component.scss'],
  animations: [overlayBackdrop, modalPanel],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TestPlaceImportModalComponent implements OnChanges, OnDestroy {
  private readonly destroy$ = new Subject<void>();

  @Input() open = false;
  @Input() initialTab: 'import' | 'schedule' = 'import';
  @Output() close = new EventEmitter<void>();
  @Output() imported = new EventEmitter<void>();
  @Output() selectDate = new EventEmitter<string>();

  activeTab: 'import' | 'schedule' = 'import';

  // Import state
  dragOver = false;
  selectedFileName = '';
  selectedFileBase64 = '';
  applyToDailyOps = true;
  overwriteExisting = true;
  autoFixYearTypos = true;
  previewFilter: 'active' | 'all' = 'active';
  previewLoading = false;
  importing = false;
  importError = '';
  previewData: TestPlaceScheduleImportPreview | null = null;

  // Stored schedule state
  scheduleLoading = false;
  clearingYear = false;
  storedItems: TestPlaceDailyPlan[] = [];
  storedSummary: TestPlaceScheduleSummary | null = null;
  availableYears: number[] = [];
  configuredTestPlaces = 0;
  selectedYearFilter: string = '';
  storedOnlyActive = true;

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private toast: ToastService,
    private confirm: ConfirmService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) {
      this.activeTab = this.auth.canWrite ? this.initialTab : 'schedule';
      this.importError = '';
      if (this.activeTab === 'schedule') {
        this.loadStoredSchedule();
      }
      this.cdr.markForCheck();
    } else if (changes['initialTab'] && this.open) {
      this.activeTab = this.auth.canWrite ? this.initialTab : 'schedule';
      if (this.activeTab === 'schedule') {
        this.loadStoredSchedule();
      }
      this.cdr.markForCheck();
    }
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(ev: KeyboardEvent): void {
    if (!this.open || hasBlockingTopOverlay()) return;
    ev.stopPropagation();
    this.close.emit();
  }

  onBackdropClick(ev: MouseEvent): void {
    if ((ev.target as HTMLElement).classList.contains('modal-overlay')) {
      this.close.emit();
    }
  }

  setTab(tab: 'import' | 'schedule'): void {
    this.activeTab = tab;
    if (tab === 'schedule') {
      this.loadStoredSchedule();
    }
    this.cdr.markForCheck();
  }

  onDragOver(ev: DragEvent): void {
    ev.preventDefault();
    this.dragOver = true;
  }

  onDragLeave(ev: DragEvent): void {
    ev.preventDefault();
    this.dragOver = false;
  }

  onDrop(ev: DragEvent): void {
    ev.preventDefault();
    this.dragOver = false;
    const file = ev.dataTransfer?.files?.[0];
    if (file) this.handleFileSelected(file);
  }

  onFileInputChange(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input?.files?.[0];
    if (file) this.handleFileSelected(file);
    if (input) input.value = '';
  }

  private handleFileSelected(file: File): void {
    this.importError = '';
    if (file.size > 8 * 1024 * 1024) {
      this.importError = 'File exceeds the 8 MB upload limit.';
      this.cdr.markForCheck();
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.txt')) {
      this.importError = 'Unsupported format. Upload an Excel (.xlsx) or CSV (.csv) schedule file.';
      this.cdr.markForCheck();
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const b64 = result.includes(',') ? result.split(',').pop() || '' : result;
      this.selectedFileName = file.name;
      this.selectedFileBase64 = b64;
      this.runDryRunPreview();
    };
    reader.onerror = () => {
      this.importError = 'Unable to read the selected file.';
      this.cdr.markForCheck();
    };
    reader.readAsDataURL(file);
  }

  runDryRunPreview(): void {
    if (!this.selectedFileBase64) return;
    this.previewLoading = true;
    this.importError = '';
    this.cdr.markForCheck();

    this.api.post<{ data: TestPlaceScheduleImportPreview }>('/simulators/test-place-schedule/import', {
      filename: this.selectedFileName,
      content_base64: this.selectedFileBase64,
      dry_run: true,
      auto_fix_year_typos: this.autoFixYearTypos
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.previewLoading = false;
        this.previewData = res?.data || null;
        this.cdr.markForCheck();
      },
      error: err => {
        this.previewLoading = false;
        this.previewData = null;
        this.importError = err?.error?.message || 'Failed to parse the uploaded schedule file.';
        this.cdr.markForCheck();
      }
    });
  }

  confirmImport(): void {
    if (!this.selectedFileBase64 || this.importing) return;
    this.importing = true;
    this.importError = '';
    this.cdr.markForCheck();

    this.api.post<{ data: TestPlaceScheduleImportPreview }>('/simulators/test-place-schedule/import', {
      filename: this.selectedFileName,
      content_base64: this.selectedFileBase64,
      dry_run: false,
      apply_to_daily_ops: this.applyToDailyOps,
      overwrite_existing: this.overwriteExisting,
      auto_fix_year_typos: this.autoFixYearTypos
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.importing = false;
        const d = res?.data;
        const msg = d?.synced_days
          ? `Imported ${d.imported_days} schedule day(s) and synced ${d.synced_days} active day(s) to Test Places.`
          : `Imported ${d?.imported_days ?? 0} schedule day(s).`;
        this.toast.success(msg);
        if (d?.skipped_locked_shifts) {
          this.toast.warning(`${d.skipped_locked_shifts} locked shift(s) were left untouched.`);
        }
        this.imported.emit();
        this.activeTab = 'schedule';
        this.loadStoredSchedule();
        this.cdr.markForCheck();
      },
      error: err => {
        this.importing = false;
        this.importError = err?.error?.message || 'Schedule import failed.';
        this.toast.error(this.importError);
        this.cdr.markForCheck();
      }
    });
  }

  resetSelectedFile(): void {
    this.selectedFileName = '';
    this.selectedFileBase64 = '';
    this.previewData = null;
    this.importError = '';
    this.cdr.markForCheck();
  }

  get filteredPreviewEntries(): TestPlaceDailyPlan[] {
    const list = this.previewData?.entries || [];
    if (this.previewFilter === 'all') return list;
    return list.filter(e =>
      (e.full_test_subjects || 0) > 0 ||
      (e.jtac_subjects || 0) > 0 ||
      e.day_status === 'VACATION' ||
      e.day_status === 'ABSENT' ||
      e.day_status === 'HOLIDAY' ||
      e.date_corrected
    );
  }

  loadStoredSchedule(): void {
    this.scheduleLoading = true;
    this.cdr.markForCheck();

    this.api.get<{
      data: {
        items: TestPlaceDailyPlan[];
        summary: TestPlaceScheduleSummary;
        years: number[];
        configured_test_places: number;
      };
    }>('/simulators/test-place-schedule', {
      year: this.selectedYearFilter || '',
      only_active: this.storedOnlyActive ? 'true' : ''
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.scheduleLoading = false;
        const d = res?.data;
        this.storedItems = d?.items || [];
        this.storedSummary = d?.summary || null;
        this.availableYears = d?.years || [];
        this.configuredTestPlaces = d?.configured_test_places || 0;
        this.cdr.markForCheck();
      },
      error: () => {
        this.scheduleLoading = false;
        this.cdr.markForCheck();
      }
    });
  }

  async clearSelectedYear(): Promise<void> {
    const yearToDelete = this.selectedYearFilter || (this.availableYears[0] ? String(this.availableYears[0]) : '');
    if (!yearToDelete || this.clearingYear) return;

    const ok = await this.confirm.confirm(
      `Remove all imported Test Place schedule entries for ${yearToDelete}? Daily operational sheets already saved will remain intact.`,
      'Clear Imported Schedule',
      true,
      { confirmLabel: 'Clear Year' }
    );
    if (!ok) return;

    this.clearingYear = true;
    this.cdr.markForCheck();
    this.api.delete<{ data: { deletedCount: number } }>('/simulators/test-place-schedule', { year: yearToDelete })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          this.clearingYear = false;
          this.toast.success(`Removed ${res?.data?.deletedCount ?? 0} schedule entries for ${yearToDelete}.`);
          this.selectedYearFilter = '';
          this.imported.emit();
          this.loadStoredSchedule();
        },
        error: err => {
          this.clearingYear = false;
          this.toast.error(err?.error?.message || 'Failed to clear schedule.');
          this.cdr.markForCheck();
        }
      });
  }

  jumpToDate(dateStr: string): void {
    if (!dateStr) return;
    this.selectDate.emit(dateStr);
    this.close.emit();
  }

  weekdayEn(isoDate: string, fallback?: string | null): string {
    if (fallback) return fallback;
    const parts = String(isoDate || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString('en-US', { weekday: 'long' });
  }

  statusMeta(status: TestPlaceDayStatus) {
    return DAY_STATUS_META[status] || DAY_STATUS_META.NO_TESTING;
  }

  trackByDate(_: number, row: TestPlaceDailyPlan): string {
    return row.plan_date;
  }
}
