import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateFilterService } from './date-filter.service';
import { ReportRequest, ReportService } from './report.service';

describe('ReportService', () => {
  let service: ReportService;
  let dates: DateFilterService;
  let opened: ReportRequest[];

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ReportService);
    dates = TestBed.inject(DateFilterService);
    opened = [];
    service.requests$.subscribe((request) => opened.push(request));
  });

  it('opens a report with the filters that have a value', () => {
    service.open('tasks', { status: 'OPEN', priority: '', assigned_to: null, search: undefined, simulator_id: 4 });
    expect(opened).toEqual([{ id: 'tasks', query: { status: 'OPEN', simulator_id: '4' } }]);
  });

  it('uses the dates of the header, unless the page has its own', () => {
    dates.setRange({ from: new Date(2026, 11, 1), to: new Date(2026, 11, 28, 23, 59) });
    service.open('tasks');
    service.open('roster', { from: '2026-11-02', to: '2026-11-08' });
    service.open('daily-sheet', { date: '2026-12-24' });
    dates.setRouteEnabled(false);
    service.open('users');
    expect(opened.map((r) => r.query)).toEqual([
      { from: '2026-12-01', to: '2026-12-28' }, { from: '2026-11-02', to: '2026-11-08' }, { date: '2026-12-24' }, {}
    ]);
  });

  it('asks for the preview with the options of the report', () => {
    let pages = 0;
    service.preview({ id: 'warehouse', query: { period: 'month', hide: 'costs' } }).subscribe((preview) => { pages = preview.pages; });
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne((r) => r.url.endsWith('/reports/warehouse/preview'));
    expect(request.request.params.toString()).toBe('period=month&hide=costs');
    request.flush({ data: { pages: 5 } });
    expect(pages).toBe(5);
  });

  it('saves the file with the name and the bytes of the server', async () => {
    let blob: Blob | undefined;
    const names: string[] = [];
    URL.createObjectURL = (file: Blob) => { blob = file; return 'blob:x'; };
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    const saved = service.download({ id: 'assets', query: { status: 'ACTIVE' } }, 'pdf');
    const request = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/reports/assets/file'));
    expect(request.request.params.toString()).toBe('status=ACTIVE&format=pdf');
    request.flush({ data: { name: 'SMaRT_Equipment.pdf', mime: 'application/pdf', content: btoa('%PDF\u00ff') } });
    expect(await saved).toBe('SMaRT_Equipment.pdf');
    expect(names).toEqual(['SMaRT_Equipment.pdf']);
    expect([blob?.type, blob?.size]).toEqual(['application/pdf', 5]);
  });

  it('gives the reason of an error only when the user can act on it', () => {
    const error = (status: number, body: unknown) => new HttpErrorResponse({ status, error: body });
    expect(service.errorMessage(error(404, { message: 'Not found.' }), 'Failed')).toBe('Not found.');
    expect(service.errorMessage(error(500, { message: 'SQL error' }), 'Failed')).toBe('Failed');
    expect(service.errorMessage(error(413, null), 'Failed')).toBe('Failed');
    expect(service.errorMessage(new Error('x'), 'Failed')).toBe('Failed');
  });
});
