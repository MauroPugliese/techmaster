// =============================================================================
// shared/components/report-dialog/report-dialog.component.ts — Preview of a report before saving it
// -----------------------------------------------------------------------------
// Shows the real pages of the report (or the sheets of the Excel file) next to its options.
// Any page opens it with ReportService.open(id, filters).
// =============================================================================
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavigationStart, Router } from '@angular/router';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, catchError, filter, map, of, switchMap, takeUntil, timer } from 'rxjs';
import { ReportFilter, ReportFormat, ReportPreview, ReportRequest, ReportService } from '../../../core/services/report.service';
import { ToastService } from '../../../core/services/toast.service';
import { modalPanelAnimation, overlayBackdropAnimation, reducedMotionEnabled } from '../../animations';
import { captureFocus, restoreFocus } from '../../utils/focus-restore.util';
import { hasOpenPicker } from '../../utils/overlay-stack.util';
import { DateTimePickerComponent } from '../datetime-picker/datetime-picker.component';
import { formatLocalYmd } from '../datetime-picker/datetime-picker.utils';
import { DropdownComponent, DropdownOptionComponent } from '../dropdown/dropdown.component';
import { PdfPagesComponent } from './pdf-pages.component';

const FORMAT_ICONS: Record<ReportFormat, string> = { pdf: 'picture_as_pdf', docx: 'description', xlsx: 'table_chart' };
const FORMAT_NOTES: Record<ReportFormat, string> = {
  pdf: 'Ready to print or send.',
  docx: 'The same pages, with text and charts you can edit.',
  xlsx: 'Only the data, one list per sheet.'
};
const ZOOM_STEP = 1.25;

@Component({
  selector: 'app-report-dialog',
  imports: [A11yModule, FormsModule, DateTimePickerComponent, DropdownComponent, DropdownOptionComponent, PdfPagesComponent],
  animations: [overlayBackdropAnimation, modalPanelAnimation],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './report-dialog.component.html',
  styleUrl: './report-dialog.component.scss'
})
export class ReportDialogComponent implements OnInit, OnDestroy {
  /** Filters on show. Those the page did not use stay out, also when they are cleared later. */
  filters: ReportFilter[] = [];
  request: ReportRequest | null = null;
  preview: ReportPreview | null = null;
  loading = false;
  error = '';
  downloading = false;
  format: ReportFormat = 'pdf';
  sheetIndex = 0;
  page = 1;
  zoom: number | null = null;
  scale = 1;
  /** On small screens the options cover the pages. */
  optionsOpen = false;
  readonly reduceMotion = reducedMotionEnabled();
  readonly icons = FORMAT_ICONS;
  readonly notes = FORMAT_NOTES;

  private readonly destroy$ = new Subject<void>();
  /** Milliseconds to wait before asking for the pages again. */
  private readonly reload$ = new Subject<number>();
  private hidden = new Set<string>();
  private shownExtras = new Set<string>();
  private lastFocused: HTMLElement | null = null;

  constructor(private reports: ReportService, private toast: ToastService, private router: Router, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.reports.requests$.pipe(takeUntil(this.destroy$)).subscribe((request) => this.open(request));
    this.router.events.pipe(filter((event) => event instanceof NavigationStart), takeUntil(this.destroy$)).subscribe(() => this.close());
    this.reload$.pipe(
      switchMap((wait) => timer(wait)),
      switchMap(() => {
        const request = this.request;
        if (!request) return of(null);
        return this.reports.preview(request).pipe(
          map((preview) => ({ request, preview, error: '' })),
          catchError((err: unknown) => of({ request, preview: null, error: this.reports.errorMessage(err, 'The preview could not be created. Check the connection and try again.') }))
        );
      }),
      takeUntil(this.destroy$)
    ).subscribe((result) => {
      if (!result || result.request !== this.request) return;
      this.loading = false;
      this.error = result.error;
      if (result.preview) this.show(result.preview);
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.request && !hasOpenPicker()) this.close();
  }

  close(): void {
    if (!this.request) return;
    this.request = null;
    this.preview = null;
    this.loading = false;
    this.cdr.markForCheck();
    restoreFocus(this.lastFocused);
  }

  // ── Options ─────────────────────────────────────────────────────────────────

  get periodKey(): string {
    return this.preview?.period?.key ?? '';
  }

  setPeriod(key: string): void {
    const period = this.preview?.period;
    if (key === this.periodKey || !period) return;
    // A custom period starts from the days on screen, ready to be adjusted.
    const days = key === 'custom' ? { from: period.from ?? '', to: period.to ?? formatLocalYmd(new Date()) } : { from: '', to: '' };
    this.change({ period: key, ...days });
    this.preview = this.preview && { ...this.preview, period: { ...period, key, from: days.from || period.from, to: days.to || period.to } };
  }

  setDay(key: 'from' | 'to' | 'date', day: Date | null): void {
    this.change({ [key]: day ? formatLocalYmd(day) : '' });
  }

  setRecord(record: string): void {
    if (record !== this.value('record')) this.change({ record });
  }

  setFilter(item: ReportFilter, value: string): void {
    this.change({ [item.key]: value }, item.type === 'search' ? 450 : 0);
  }

  value(key: string): string {
    return this.request?.query[key] ?? '';
  }

  isIncluded(section: string): boolean {
    return !this.hidden.has(section);
  }

  /** A report needs at least one section. */
  isLastSection(section: string): boolean {
    return this.isIncluded(section) && (this.preview?.sections ?? []).filter((s) => this.isIncluded(s.id)).length === 1;
  }

  toggleSection(section: string): void {
    if (!this.hidden.delete(section)) this.hidden.add(section);
    this.change({ hide: [...this.hidden].join(',') });
  }

  toggleCover(): void {
    if (!this.preview) return;
    const cover = !this.preview.cover;
    this.preview = { ...this.preview, cover };
    this.change({ cover: cover ? '1' : '0' });
  }

  private change(values: Record<string, string>, wait = 150): void {
    if (!this.request) return;
    const query = { ...this.request.query, ...values };
    for (const key of Object.keys(query)) if (!query[key]) delete query[key];
    this.request = { ...this.request, query };
    this.reload(wait);
  }

  reload(wait = 0): void {
    this.loading = true;
    this.error = '';
    this.reload$.next(wait);
  }

  // ── Preview ─────────────────────────────────────────────────────────────────

  get isSheet(): boolean {
    return this.format === 'xlsx';
  }

  get formatLabel(): string {
    return this.preview?.formats.find((f) => f.value === this.format)?.label ?? '';
  }

  zoomBy(steps: 1 | -1): void {
    const next = steps > 0 ? this.scale * ZOOM_STEP : this.scale / ZOOM_STEP;
    this.zoom = Math.min(2, Math.max(0.25, next));
  }

  columnLetter(index: number): string {
    let letters = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
    return letters;
  }

  isNumber(type: string): boolean {
    return ['number', 'hours', 'money', 'percent'].includes(type);
  }

  onPagesFailed(): void {
    this.error = 'The pages could not be shown. You can still save the file.';
  }

  async download(): Promise<void> {
    const { request, preview, format } = this;
    if (!request || !preview || this.downloading) return;
    this.downloading = true;
    try {
      this.toast.success(await this.reports.download(request, format), 'Report saved');
    } catch (err) {
      this.toast.error(this.reports.errorMessage(err, 'The file could not be created. Try again.'));
    } finally {
      this.downloading = false;
      this.cdr.markForCheck();
    }
  }

  private open(request: ReportRequest): void {
    if (!this.request) this.lastFocused = captureFocus();
    this.request = request;
    this.preview = null;
    this.hidden = new Set();
    this.sheetIndex = 0;
    this.page = 1;
    this.zoom = null;
    this.optionsOpen = false;
    this.reload();
    this.cdr.markForCheck();
  }

  private show(preview: ReportPreview): void {
    if (!this.preview) this.shownExtras = new Set(preview.filters.filter((f) => f.extra && f.value).map((f) => f.key));
    this.filters = preview.filters.filter((f) => !f.extra || this.shownExtras.has(f.key));
    this.preview = preview;
    if (!preview.formats.some((f) => f.value === this.format)) this.format = 'pdf';
    if (this.sheetIndex >= preview.sheets.length) this.sheetIndex = 0;
    this.page = Math.min(this.page, preview.pages);
    if (!this.request) return;
    // From here on the options are the ones the server understood, also when the page sent others.
    const query = { ...this.request.query };
    for (const item of preview.filters) query[item.key] = item.value;
    if (preview.record) query['record'] = preview.record.value;
    if (preview.period_mode === 'day') query['date'] = preview.period?.from ?? '';
    for (const key of Object.keys(query)) if (!query[key]) delete query[key];
    this.request = { ...this.request, query };
  }
}
