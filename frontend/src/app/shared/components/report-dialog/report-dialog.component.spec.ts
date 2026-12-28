import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { NavigationStart, Router } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportFormat, ReportPreview, ReportQuery, ReportRequest, ReportService } from '../../../core/services/report.service';
import { ToastService } from '../../../core/services/toast.service';
import { PdfPagesComponent } from './pdf-pages.component';
import { ReportDialogComponent } from './report-dialog.component';

@Component({ selector: 'app-pdf-pages', changeDetection: ChangeDetectionStrategy.OnPush, template: '{{ pdf }}' })
class PdfPagesStubComponent {
  @Input() pdf = '';
  @Input() zoom: number | null = null;
  @Output() scaleChange = new EventEmitter<number>();
  @Output() pageChange = new EventEmitter<number>();
  @Output() failed = new EventEmitter<void>();
}

const preview = (changes: Partial<ReportPreview> = {}): ReportPreview => ({
  id: 'warehouse', title: 'Warehouse Report',
  formats: [{ value: 'pdf', label: 'PDF' }, { value: 'docx', label: 'Word' }, { value: 'xlsx', label: 'Excel' }],
  record: null, period_mode: 'range', periods: [{ value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom' }],
  period: { key: 'month', from: '2026-12-01', to: '2026-12-31', label: '1 Dec 2026 – 31 Dec 2026' },
  filters: [
    { key: 'stock_status', label: 'Stock level', type: 'select', options: [{ value: 'low', label: 'Low' }], value: '' },
    { key: 'lru_status', label: 'Condition', type: 'select', options: [{ value: 'INSTALLED', label: 'Installed' }], value: '', extra: true }
  ],
  sections: [{ id: 'summary', title: 'Executive summary' }, { id: 'costs', title: 'Costs' }],
  cover: true, pages: 8, pdf: 'PAGES',
  sheets: [{ name: 'Stock', total: 140, columns: [{ label: 'Part', type: 'text' }, { label: 'In stock', type: 'number' }], rows: [['Filter', '3']] }],
  ...changes
});

describe('Report dialog', () => {
  let fixture: ComponentFixture<ReportDialogComponent>;
  let requests$: Subject<ReportRequest>;
  let asked: ReportQuery[];
  let answer: () => Observable<ReportPreview>;
  let saved: Array<[string, ReportFormat, ReportQuery]>;
  let router$: Subject<unknown>;

  beforeEach(() => {
    vi.useFakeTimers();
    requests$ = new Subject();
    router$ = new Subject();
    asked = [];
    saved = [];
    answer = () => of(preview());
    TestBed.configureTestingModule({
      imports: [ReportDialogComponent],
      providers: [
        provideNoopAnimations(),
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: Router, useValue: { events: router$ } },
        {
          provide: ReportService,
          useValue: {
            requests$,
            preview: ({ query }: ReportRequest) => { asked.push(query); return answer(); },
            download: ({ id, query }: ReportRequest, format: ReportFormat) => { saved.push([id, format, query]); return Promise.resolve('report.xlsx'); },
            errorMessage: (error: unknown, fallback: string) => (error instanceof HttpErrorResponse ? error.error.message : fallback)
          }
        }
      ]
    });
    TestBed.overrideComponent(ReportDialogComponent, { remove: { imports: [PdfPagesComponent] }, add: { imports: [PdfPagesStubComponent] } });
    fixture = TestBed.createComponent(ReportDialogComponent);
    fixture.detectChanges();
  });

  afterEach(() => { vi.useRealTimers(); });

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const settle = async (ms = 500) => { await vi.advanceTimersByTimeAsync(ms); fixture.detectChanges(); };
  const open = async (query: ReportQuery = {}) => { requests$.next({ id: 'warehouse', query }); await settle(); };
  const button = (label: string) => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.includes(label));
  const last = () => asked[asked.length - 1];

  it('is closed until a page asks for a report, then shows its pages', async () => {
    expect(text()).toBe('');
    await open({ stock_status: 'low' });
    expect(asked).toEqual([{ stock_status: 'low' }]);
    expect(text()).toContain('Warehouse Report');
    expect(text()).toContain('1 Dec 2026 – 31 Dec 2026');
    expect(text()).toContain('Page 1 of 8');
    expect(text()).toContain('PAGES');
  });

  it('asks for the pages again when an option changes, once for changes made together', async () => {
    await open();
    const dialog = fixture.componentInstance;
    dialog.setFilter(preview().filters[0], 'low');
    dialog.toggleSection('costs');
    dialog.toggleCover();
    await settle();
    expect(asked.length).toBe(2);
    expect(last()).toEqual({ stock_status: 'low', hide: 'costs', cover: '0' });
    expect(dialog.isLastSection('summary')).toBe(true);
  });

  it('starts a custom period from the days on screen', async () => {
    await open();
    fixture.componentInstance.setPeriod('custom');
    await settle();
    expect(last()).toEqual({ period: 'custom', from: '2026-12-01', to: '2026-12-31' });
  });

  it('keeps the answer to the last choice when an older one arrives late', async () => {
    await open();
    const slow = new Subject<ReportPreview>();
    answer = () => slow;
    fixture.componentInstance.setFilter(preview().filters[0], 'low');
    await settle();
    answer = () => of(preview({ title: 'Second' }));
    fixture.componentInstance.setFilter(preview().filters[0], '');
    await settle();
    slow.next(preview({ title: 'First' }));
    await settle();
    expect(text()).toContain('Second');
  });

  it('shows a filter of the page only when the page uses it', async () => {
    await open();
    expect(text()).not.toContain('Condition');
    answer = () => of(preview({ filters: preview().filters.map((f) => (f.extra ? { ...f, value: 'INSTALLED' } : f)) }));
    await open({ lru_status: 'INSTALLED' });
    expect(text()).toContain('Condition');
  });

  it('shows the sheets of the Excel file, and saves the chosen format', async () => {
    await open({ stock_status: 'low' });
    button('Excel')?.click();
    fixture.detectChanges();
    expect(text()).toContain('In stock');
    expect(text()).toContain('The first 1 rows are shown. The file has all 140.');
    expect(text()).not.toContain('Pages to include');
    button('Save Excel file')?.click();
    await settle();
    expect(saved).toEqual([['warehouse', 'xlsx', {}]]);
  });

  it('says why a report cannot be shown, and tries again', async () => {
    answer = () => throwError(() => new HttpErrorResponse({ status: 403, error: { message: 'You do not have access to this report.' } }));
    await open();
    expect(text()).toContain('You do not have access to this report.');
    expect(button('Save')?.disabled).toBe(true);
    answer = () => of(preview());
    button('Try again')?.click();
    await settle();
    expect(text()).toContain('PAGES');
  });

  it('closes with Escape and when the page changes', async () => {
    await open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(fixture.componentInstance.request).toBeNull();
    await open();
    router$.next(new NavigationStart(1, '/tasks'));
    expect(fixture.componentInstance.request).toBeNull();
  });
});
