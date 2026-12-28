// =============================================================================
// shared/components/report-button/report-button.component.ts — Opens a report with its preview
// =============================================================================
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { ReportService } from '../../../core/services/report.service';

type ReportParams = Record<string, unknown>;

@Component({
  selector: 'app-report-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="btn btn-secondary" [class.btn-sm]="small" aria-haspopup="dialog"
      title="See the pages, then save them as PDF, Word or Excel" (click)="open()">
      <span class="btn-icon" aria-hidden="true">{{ icon }}</span>{{ label }}
    </button>
  `,
  styles: [`
    :host { display: inline-flex; }
    .btn { flex: 1; }
  `]
})
export class ReportButtonComponent {
  /** Id of the report, as in GET /api/reports. */
  @Input({ required: true }) report = '';
  /** Filters of the page: the report opens with the same ones. A function is read when the button is pressed. */
  @Input() params: ReportParams | (() => ReportParams) = {};
  @Input() label = 'Export';
  @Input() icon = 'ios_share';
  @Input() small = false;

  constructor(private reports: ReportService) {}

  open(): void {
    this.reports.open(this.report, typeof this.params === 'function' ? this.params() : this.params);
  }
}
