import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject, firstValueFrom, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { formatLocalYmd } from '../../shared/components/datetime-picker/datetime-picker.utils';
import { base64ToBytes } from '../../shared/utils/base64.util';
import { DateFilterService } from './date-filter.service';

export type ReportFormat = 'pdf' | 'docx' | 'xlsx';
/** Options of a report as sent to the API: period, from, to, date, record, cover, hide and the filters. */
export type ReportQuery = Record<string, string>;

/** A report the user can open. */
export interface ReportSummary {
  id: string;
  title: string;
  description: string;
  group: string;
  needsRecord: boolean;
  period: string;
  formats: ReportFormat[];
}

export interface ReportOption {
  value: string;
  label: string;
}

export interface ReportFilter {
  key: string;
  label: string;
  type: 'select' | 'search';
  options?: ReportOption[];
  value: string;
  /** Name of the empty choice, when it is not "All". */
  none?: string;
  /** Offered only when the page that opened the report uses it. */
  extra?: boolean;
}

export interface ReportSheet {
  name: string;
  total: number;
  columns: Array<{ label: string; type: string }>;
  rows: string[][];
}

/** The pages of a report before it is generated, and the options it accepts. */
export interface ReportPreview {
  id: string;
  title: string;
  formats: Array<{ value: ReportFormat; label: string }>;
  record: { label: string; options: ReportOption[]; value: string } | null;
  period_mode: 'range' | 'day' | 'none';
  periods: ReportOption[];
  period: { key: string; from: string | null; to: string | null; label: string } | null;
  filters: ReportFilter[];
  sections: Array<{ id: string; title: string }>;
  cover: boolean;
  pages: number;
  pdf: string;
  sheets: ReportSheet[];
}

interface ReportFile {
  name: string;
  mime: string;
  content: string;
}

export interface ReportRequest {
  id: string;
  query: ReportQuery;
}

/** Lists the reports, asks for their pages and files, and opens the report dialog. */
@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly baseUrl = `${environment.apiUrl}/reports`;
  private readonly requests = new Subject<ReportRequest>();
  /** Reports to show in the dialog. */
  readonly requests$ = this.requests.asObservable();

  constructor(private http: HttpClient, private dateFilter: DateFilterService) {}

  /**
   * Opens a report with the filters the page already has. Without dates of its own it takes
   * the ones chosen in the header.
   */
  open(id: string, params: Record<string, unknown> = {}): void {
    const query: ReportQuery = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') query[key] = String(value);
    }
    if (!['period', 'from', 'to', 'date'].some((key) => query[key])) {
      const { from, to } = this.dateFilter.effectiveRange;
      if (from) query['from'] = formatLocalYmd(from);
      if (to) query['to'] = formatLocalYmd(to);
    }
    this.requests.next({ id, query });
  }

  list(): Observable<ReportSummary[]> {
    return this.http.get<{ data: ReportSummary[] }>(this.baseUrl).pipe(map((res) => res.data));
  }

  preview({ id, query }: ReportRequest): Observable<ReportPreview> {
    return this.http.get<{ data: ReportPreview }>(`${this.baseUrl}/${id}/preview`, { params: query }).pipe(map((res) => res.data));
  }

  /** Generates the file, saves it and returns its name. */
  async download({ id, query }: ReportRequest, format: ReportFormat): Promise<string> {
    const { data } = await firstValueFrom(this.http.get<{ data: ReportFile }>(`${this.baseUrl}/${id}/file`, { params: { ...query, format } }));
    const url = URL.createObjectURL(new Blob([base64ToBytes(data.content)], { type: data.mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = data.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return data.name;
  }

  /** The reason the server gave, when it is one the user can do something about. */
  errorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse) || error.status < 400 || error.status >= 500) return fallback;
    const message = (error.error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message ? message : fallback;
  }
}
