import { TestBed } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, NEVER, Subject, of } from 'rxjs';
import { ApiService, AuthService, SocketService } from '../../core/services/services';
import { OperationsComponent } from './operations.component';

const DEVICES = [
  { id: 1, code: 'TP-01', bay_code: 'TP01', name: 'Falcon', station_kind: 'TEST_PLACE' },
  { id: 2, code: 'TP-02', bay_code: 'TP02', name: 'Osprey', station_kind: 'TEST_PLACE' },
  { id: 3, code: 'IOS-01', bay_code: 'IOS1', name: 'Console', station_kind: 'IOS_CONSOLE' }
];
const block = (id: string, simulator_id: number, usage_status: string, extra = {}) => ({
  id, simulator_id, usage_status, shift_name: 'SHIFT 1', shift_number: 1, station_kind: DEVICES[simulator_id - 1].station_kind, ...extra
});
const BLOCKS = [
  block('ready-2', 2, 'READY'),
  block('ios-3', 3, 'IN_USE', { test_leader_name: 'Nora Lindqvist' }),
  block('used-1', 1, 'IN_USE', { test_program: 'FlgDst' })
];

function open(queryParams: Record<string, any> = {}, timeline: any = of({ data: { blocks: BLOCKS } })) {
  const params = new BehaviorSubject(queryParams);
  const requests: Array<{ url: string; params?: any }> = [];
  const get = (url: string, query?: any) => {
    requests.push({ url, params: query });
    return url.endsWith('/timeline') ? timeline : of({ data: url === '/simulators' ? DEVICES : null });
  };
  const navigations: any[] = [];

  TestBed.configureTestingModule({
    imports: [OperationsComponent],
    providers: [
      { provide: ApiService, useValue: { get, notifyNavBadgesChanged: () => {} } },
      { provide: AuthService, useValue: { canWrite: true } },
      { provide: SocketService, useValue: { domainUpdates$: NEVER } },
      { provide: Router, useValue: { navigate: (_: any, extras: any) => { navigations.push(extras); return Promise.resolve(true); } } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParams }, queryParams: params } }
    ]
  });
  TestBed.overrideComponent(OperationsComponent, { set: { template: '', imports: [], schemas: [NO_ERRORS_SCHEMA] } });
  const page = TestBed.createComponent(OperationsComponent);
  page.detectChanges();
  return { page: page.componentInstance, params, requests, navigations };
}
const ids = (list: Array<{ id: any }>) => list.map(x => x.id);

describe('Test Schedule page', () => {
  it('asks only for data it shows', () => {
    const { requests } = open();
    expect(requests.map(r => r.url).sort()).toEqual([
      '/simulators', '/simulators/crew-suggestions', '/simulators/daily-sheet/timeline'
    ]);
  });

  it('opens the shift found by the global search on its day, in the log', async () => {
    const { page, requests, navigations } = open({ date: '2026-11-02', simulatorId: '1', view: 'log' });
    expect(page.viewMode).toBe('log');
    expect(requests.find(r => r.url.endsWith('/timeline'))?.params).toEqual({ date: '2026-11-02' });
    expect(ids(page.filteredShiftLogBlocks)).toEqual(['used-1']);

    await new Promise(resolve => setTimeout(resolve));
    expect(navigations[0].queryParams).toEqual({ action: null, date: null, view: null });
  });

  it('a new search result replaces the filters left on the page', () => {
    const { page, params, requests } = open();
    page.setDeckKindFilter('IOS_CONSOLE');
    page.onSearchModelChange('nora');
    params.next({ date: '2026-11-03', simulatorId: '2', view: 'log' });
    expect(ids(page.filteredShiftLogBlocks)).toEqual(['ready-2']);
    expect(requests[requests.length - 1]?.params).toEqual({ date: '2026-11-03' });
  });

  it('a "Log Test Shift" link offers the shifts of the day, even when they load last', async () => {
    const timeline = new Subject<any>();
    const { page } = open({ action: 'new', simulatorId: '3' }, timeline);
    const opened: any[] = [];
    page.entryModal = { openQuickShiftModal: (options: any) => opened.push(options) } as any;
    await new Promise(resolve => setTimeout(resolve));
    expect(opened).toEqual([]);

    const shifts = [{ id: 16, shift_number: 1, shift_name: 'SHIFT 1' }];
    timeline.next({ data: { blocks: BLOCKS, shiftsByKind: { IOS_CONSOLE: shifts } } });
    expect(opened.length).toBe(1);
    expect(opened[0].simulator.id).toBe(3);
    expect(opened[0].availableShifts).toEqual(shifts);
  });

  it('ignores a date that is not a day', () => {
    const { page, navigations } = open({ date: 'tomorrow' });
    expect(page.isTimelineToday).toBe(true);
    expect(navigations).toEqual([]);
  });

  it('the search box narrows down both the log and the timeline', () => {
    const { page } = open();
    expect(ids(page.filteredShiftLogBlocks)).toEqual(['used-1', 'ready-2', 'ios-3']);
    expect(page.timelineSimulators.length).toBe(3);

    page.onSearchModelChange('lindqvist');
    expect(ids(page.filteredShiftLogBlocks)).toEqual(['ios-3']);
    expect(ids(page.timelineSimulators)).toEqual([3]);

    page.onSearchModelChange('osprey');
    expect(ids(page.timelineSimulators)).toEqual([2]);

    page.clearSearch();
    expect(page.timelineSimulators.length).toBe(3);
  });
});
