// =============================================================================
// analytics/components/reports-center — Every report the user can open, by subject
// =============================================================================
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subject, takeUntil } from 'rxjs';
import { ReportFormat, ReportService, ReportSummary } from '../../../../core/services/report.service';

const FORMAT_NAMES: Record<ReportFormat, string> = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel' };

@Component({
  selector: 'app-reports-center',
  imports: [FormsModule],
  templateUrl: './reports-center.component.html',
  styleUrl: './reports-center.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReportsCenterComponent implements OnInit, OnDestroy {
  /** Period and device type of the Analytics page. */
  @Input() params: Record<string, string> = {};
  @Input() jsonReady = false;
  @Output() readonly exportJsonRequested = new EventEmitter<void>();

  loading = true;
  failed = false;
  search = '';
  private reports: ReportSummary[] = [];
  private readonly destroy$ = new Subject<void>();

  constructor(private reportService: ReportService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    this.loading = true;
    this.failed = false;
    this.reportService.list().pipe(takeUntil(this.destroy$)).subscribe({
      next: (reports) => {
        this.reports = reports;
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.failed = true;
        this.cdr.markForCheck();
      }
    });
  }

  /** The reports found, under their subject, in the order of the server. */
  get groups(): Array<{ name: string; reports: ReportSummary[] }> {
    const words = this.search.trim().toLowerCase();
    const groups = new Map<string, ReportSummary[]>();
    for (const report of this.reports) {
      if (!`${report.title} ${report.description} ${report.group}`.toLowerCase().includes(words)) continue;
      groups.set(report.group, [...(groups.get(report.group) ?? []), report]);
    }
    return [...groups].map(([name, reports]) => ({ name, reports }));
  }

  formatsOf(report: ReportSummary): string {
    return report.formats.map((format) => FORMAT_NAMES[format]).join(', ');
  }

  open(report: ReportSummary): void {
    // "All time" is only where the page starts: each report has a better period of its own.
    const { period, ...rest } = this.params;
    this.reportService.open(report.id, period && period !== 'all' ? this.params : rest);
  }
}
