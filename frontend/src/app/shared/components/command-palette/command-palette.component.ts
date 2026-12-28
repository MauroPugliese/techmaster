import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  OnInit,
  OnDestroy,
  SimpleChanges,
  ViewChild,
  ElementRef,
  HostListener,
  ChangeDetectionStrategy,
  ChangeDetectorRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, of } from 'rxjs';
import { debounceTime, distinctUntilChanged, switchMap, catchError, takeUntil } from 'rxjs/operators';
import { ApiService, DateFilterService, SectionAccessService, NavSectionAccess } from '../../../core/services/services';
import { AuthService } from '../../../core/services/auth.service';
import { modalPanelAnimation, overlayBackdropAnimation, reducedMotionEnabled } from '../../animations/smart-animations';
import { MotionActiveIndicatorDirective, MotionStaggerDirective } from '../../animations';
import { captureFocus, restoreFocus } from '../../utils/focus-restore.util';
import { HairlineFigureComponent } from '../hairline-figure/hairline-figure.component';

export interface PaletteItem {
  key: string;
  title: string;
  subtitle?: string;
  icon: string;
  badge?: string;
  badgeTone?: 'info' | 'warning' | 'success' | 'danger' | 'neutral';
  route?: string;
  queryParams?: Record<string, any>;
  actionId?: 'toggle-density' | 'open-shortcuts' | 'clear-date';
  sectionKey?: string;
  roles?: string[];
  groupLabel: string;
}

const CP_RECENTS_KEY = 'smart_cp_recents_v1';
const MAX_RECENTS = 5;

const STATIC_ACTIONS: PaletteItem[] = [
  { key: 'act-sim', title: 'Add Test Device', subtitle: 'Register a new Test Place, IOS Console or Proc. Device', icon: 'devices', route: '/test-devices', queryParams: { action: 'new' }, sectionKey: 'simulators', roles: ['admin', 'manager'], groupLabel: 'Quick Actions' },
  { key: 'act-op', title: 'Log Test Shift', subtitle: 'Record a testing shift entry on the 24h Test Schedule', icon: 'add_circle_outline', route: '/operations', queryParams: { action: 'new' }, sectionKey: 'operations', roles: ['admin', 'manager', 'tech'], groupLabel: 'Quick Actions' },
  { key: 'act-wo', title: 'Log Work Order', subtitle: 'Create a maintenance intervention or fault report', icon: 'build', route: '/maintenance', queryParams: { action: 'new' }, sectionKey: 'maintenance', roles: ['admin', 'manager', 'tech'], groupLabel: 'Quick Actions' },
  { key: 'act-sku', title: 'Add Inventory Item', subtitle: 'Register spare part or replacement component', icon: 'add_box', route: '/warehouse', queryParams: { action: 'new' }, sectionKey: 'warehouse', roles: ['admin', 'manager', 'tech'], groupLabel: 'Quick Actions' },
  { key: 'act-task', title: 'New Task', subtitle: 'Assign or schedule a recurring engineering task', icon: 'add_task', route: '/tasks', queryParams: { action: 'new' }, sectionKey: 'tasks', roles: ['admin', 'manager', 'tech'], groupLabel: 'Quick Actions' },
  { key: 'act-wiki', title: 'New Wiki Article', subtitle: 'Author SOP or technical documentation', icon: 'note_add', route: '/wiki', queryParams: { action: 'new' }, sectionKey: 'wiki', roles: ['admin', 'manager', 'tech'], groupLabel: 'Quick Actions' }
];

const STATIC_UTILITIES: PaletteItem[] = [
  { key: 'util-density', title: 'Toggle Compact Density', subtitle: 'Switch between comfortable and compact workspace spacing', icon: 'density_small', actionId: 'toggle-density', groupLabel: 'Preferences & Tools' },
  { key: 'util-shortcuts', title: 'Open Keyboard Shortcuts', subtitle: 'View global chords and 24h timeline hotkeys', icon: 'keyboard', actionId: 'open-shortcuts', groupLabel: 'Preferences & Tools' },
  { key: 'util-clear-date', title: 'Clear Global Date Filter', subtitle: 'Reset workspace period back to All time', icon: 'event_busy', actionId: 'clear-date', groupLabel: 'Preferences & Tools' }
];

const STATIC_ROUTES: PaletteItem[] = [
  { key: 'nav-dash', title: 'Control Room', subtitle: 'Operational overview & Test Devices telemetry', icon: 'dashboard', route: '/dashboard', sectionKey: 'dashboard', groupLabel: 'Navigate' },
  { key: 'nav-sims', title: 'Test Environment', subtitle: 'Daily Test Places, IOS Consoles & Proc. Devices shifts', icon: 'devices', route: '/simulators', sectionKey: 'simulators', groupLabel: 'Navigate' },
  { key: 'nav-devices', title: 'Test Devices', subtitle: 'Registered Test Places, IOS Consoles & Proc. Devices', icon: 'devices', route: '/test-devices', sectionKey: 'simulators', groupLabel: 'Navigate' },
  { key: 'nav-ops', title: 'Test Shift Schedule', subtitle: '24h Test Devices timeline & testing hours', icon: 'calendar_month', route: '/operations', sectionKey: 'operations', groupLabel: 'Navigate' },
  { key: 'nav-maint', title: 'Maintenance & Faults', subtitle: 'Work orders, replacements & assets', icon: 'build_circle', route: '/maintenance', sectionKey: 'maintenance', groupLabel: 'Navigate' },
  { key: 'nav-pm', title: 'Planned Maintenance', subtitle: 'Recurring preventive calendar', icon: 'event_repeat', route: '/maintenance/planned', sectionKey: 'maintenance', groupLabel: 'Navigate' },
  { key: 'nav-wh', title: 'Warehouse & Inventory', subtitle: 'Stock levels, components & reorder', icon: 'inventory_2', route: '/warehouse', sectionKey: 'warehouse', groupLabel: 'Navigate' },
  { key: 'nav-sh', title: 'Shifts & Roster', subtitle: 'Technicians, monthly schedule & handovers', icon: 'schedule', route: '/shifts', sectionKey: 'shifts', groupLabel: 'Navigate' },
  { key: 'nav-an', title: 'Analytics & Reports', subtitle: 'Cross-platform insights & exports', icon: 'insights', route: '/analytics', sectionKey: 'analytics', groupLabel: 'Navigate' },
  { key: 'nav-tasks', title: 'Task Manager', subtitle: 'Kanban, table & recurring checklists', icon: 'task_alt', route: '/tasks', sectionKey: 'tasks', groupLabel: 'Navigate' },
  { key: 'nav-wiki', title: 'Wiki & Docs', subtitle: 'Internal knowledge base and SOPs', icon: 'menu_book', route: '/wiki', sectionKey: 'wiki', groupLabel: 'Navigate' },
  { key: 'nav-admin', title: 'Admin Settings', subtitle: 'Users, permissions, audit & health', icon: 'admin_panel_settings', route: '/admin', sectionKey: 'admin', groupLabel: 'Navigate' },
  { key: 'nav-profile', title: 'My Profile & Security', subtitle: 'Personal info, password & active sessions', icon: 'manage_accounts', route: '/profile', groupLabel: 'Navigate' }
];

const KIND_ICONS: Record<string, string> = {
  simulator: 'flight_takeoff',
  'test-shift': 'calendar_month',
  maintenance: 'build_circle',
  asset: 'precision_manufacturing',
  inventory: 'inventory_2',
  task: 'task_alt',
  wiki: 'article'
};

function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 1;
  const direct = t.indexOf(q);
  if (direct >= 0) return 100 - direct;
  let ti = 0;
  let qi = 0;
  let score = 0;
  let streak = 0;
  while (ti < t.length && qi < q.length) {
    if (t[ti] === q[qi]) {
      qi++;
      streak++;
      score += 2 + streak;
    } else {
      streak = 0;
    }
    ti++;
  }
  return qi === q.length ? score : 0;
}

@Component({
  selector: 'app-command-palette',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, HairlineFigureComponent, MotionStaggerDirective, MotionActiveIndicatorDirective],
  templateUrl: './command-palette.component.html',
  styleUrls: ['./command-palette.component.scss'],
  animations: [overlayBackdropAnimation, modalPanelAnimation],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CommandPaletteComponent implements OnInit, OnChanges, OnDestroy {
  @Input() open = false;
  @Output() closed = new EventEmitter<void>();
  @Output() utilityAction = new EventEmitter<'toggle-density' | 'open-shortcuts' | 'clear-date'>();

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;

  query = '';
  loading = false;
  activeIndex = 0;
  readonly skeletonRows = [1, 2, 3];
  reduceMotion = reducedMotionEnabled();

  private destroy$ = new Subject<void>();
  private searchTerms$ = new Subject<string>();
  private sections: NavSectionAccess[] = [];
  private apiGroups: Array<{ label: string; items: PaletteItem[] }> = [];
  private recents: PaletteItem[] = [];
  private lastFocused: HTMLElement | null = null;
  private focusTimer: ReturnType<typeof setTimeout> | null = null;

  visibleGroups: Array<{ label: string; items: PaletteItem[] }> = [];
  flatItems: PaletteItem[] = [];

  constructor(
    private api: ApiService,
    private router: Router,
    private dateFilter: DateFilterService,
    private sectionAccess: SectionAccessService,
    private auth: AuthService,
    private cdr: ChangeDetectorRef
  ) {
    this.recents = this.loadRecents();
  }

  ngOnInit(): void {
    this.sectionAccess.sections$.pipe(takeUntil(this.destroy$)).subscribe((sections) => {
      this.sections = sections || [];
      this.rebuildVisibleList();
      this.cdr.markForCheck();
    });

    this.searchTerms$.pipe(
      debounceTime(200),
      distinctUntilChanged(),
      switchMap((term) => {
        const trimmed = term.trim();
        if (trimmed.length < 2) {
          this.loading = false;
          this.apiGroups = [];
          this.rebuildVisibleList();
          this.cdr.markForCheck();
          return of(null);
        }

        this.loading = true;
        this.cdr.markForCheck();
        return this.api.get<any>('/search', { q: trimmed }).pipe(
          catchError(() => of({ data: { groups: [] } }))
        );
      }),
      takeUntil(this.destroy$)
    ).subscribe((res) => {
      if (res === null) return;
      this.loading = false;
      const rawGroups: any[] = res?.data?.groups || [];
      this.apiGroups = rawGroups
        .filter((g) => !g.sectionKey || this.isSectionVisible(g.sectionKey))
        .map((g) => ({
          label: g.label,
          items: (g.items || []).map((it: any) => ({
            key: `${g.key}-${it.id}`,
            title: it.title,
            subtitle: it.subtitle,
            icon: KIND_ICONS[it.kind] || 'search',
            badge: it.badge,
            badgeTone: it.badgeTone || 'neutral',
            route: it.route,
            queryParams: it.queryParams,
            sectionKey: g.sectionKey,
            groupLabel: g.label
          }))
        }))
        .filter((g) => g.items.length > 0);

      this.rebuildVisibleList();
      this.cdr.markForCheck();
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open']) {
      if (this.open) {
        this.lastFocused = captureFocus();
        this.query = '';
        this.apiGroups = [];
        this.loading = false;
        this.activeIndex = 0;
        this.recents = this.loadRecents();
        this.rebuildVisibleList();
        if (this.focusTimer) clearTimeout(this.focusTimer);
        this.focusTimer = setTimeout(() => {
          this.focusTimer = null;
          this.searchInput?.nativeElement?.focus();
        }, 10);
      } else if (changes['open'].previousValue) {
        const prev = this.lastFocused;
        this.lastFocused = null;
        restoreFocus(prev);
      }
    }
  }

  onQueryChange(val: string): void {
    this.query = val;
    this.activeIndex = 0;
    this.rebuildVisibleList();
    this.searchTerms$.next(val);
  }

  clearQuery(): void {
    this.onQueryChange('');
    this.searchInput?.nativeElement?.focus();
  }

  @HostListener('document:keydown.escape', ['$event'])
  onDocumentEscape(event: KeyboardEvent): void {
    if (!this.open) return;
    event.preventDefault();
    event.stopPropagation();
    this.close();
  }

  close(): void {
    this.closed.emit();
  }

  onBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('cp-overlay')) {
      this.close();
    }
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }

    if (!this.flatItems.length) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeIndex = (this.activeIndex + 1) % this.flatItems.length;
      this.scrollActiveIntoView();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex = (this.activeIndex - 1 + this.flatItems.length) % this.flatItems.length;
      this.scrollActiveIntoView();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = this.flatItems[this.activeIndex];
      if (target) this.selectItem(target);
    }
  }

  selectItem(item: PaletteItem): void {
    this.recordRecent(item);
    this.close();
    if (item.actionId) {
      if (item.actionId === 'clear-date') {
        this.dateFilter.clearRange();
      }
      this.utilityAction.emit(item.actionId);
      return;
    }
    if (item.route) {
      this.router.navigate([item.route], {
        queryParams: item.queryParams || undefined
      });
    }
  }

  getItemFlatIndex(item: PaletteItem): number {
    return this.flatItems.findIndex((x) => x.key === item.key && x.groupLabel === item.groupLabel);
  }

  trackByKey(_: number, item: PaletteItem): string {
    return `${item.groupLabel}:${item.key}`;
  }

  trackByGroup(_: number, grp: { label: string }): string {
    return grp.label;
  }

  private scrollActiveIntoView(): void {
    setTimeout(() => {
      const el = document.querySelector('.cp-item.active');
      el?.scrollIntoView({ block: 'nearest' });
    }, 0);
  }

  private isSectionVisible(sectionKey?: string): boolean {
    if (!sectionKey) return true;
    const found = this.sections.find((s) => s.section_key === sectionKey);
    if (!found && sectionKey === 'dashboard') return true;
    return this.sectionAccess.isVisible(found);
  }

  private filterAndRank(items: PaletteItem[], q: string): PaletteItem[] {
    if (!q) return items;
    return items
      .map(item => ({
        item,
        score: Math.max(fuzzyScore(item.title, q), fuzzyScore(item.subtitle || '', q) - 10)
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(entry => entry.item);
  }

  private rebuildVisibleList(): void {
    const q = this.query.trim().toLowerCase();

    const matchingActions = this.filterAndRank(
      STATIC_ACTIONS.filter((a) =>
        this.isSectionVisible(a.sectionKey) &&
        (!a.roles || this.auth.hasRole(...a.roles))
      ),
      q
    );

    const matchingRoutes = this.filterAndRank(
      STATIC_ROUTES.filter((r) => this.isSectionVisible(r.sectionKey)),
      q
    );

    const matchingUtilities = this.filterAndRank(STATIC_UTILITIES, q);

    const groups: Array<{ label: string; items: PaletteItem[] }> = [];

    if (!q && this.recents.length > 0) {
      const validRecents = this.recents
        .filter(r => this.isSectionVisible(r.sectionKey))
        .map(r => ({ ...r, groupLabel: 'Recent' }));
      if (validRecents.length > 0) {
        groups.push({ label: 'Recent', items: validRecents });
      }
    }

    for (const g of this.apiGroups) {
      groups.push(g);
    }
    if (matchingActions.length) {
      groups.push({ label: 'Quick Actions', items: matchingActions });
    }
    if (matchingUtilities.length) {
      groups.push({ label: 'Preferences & Tools', items: matchingUtilities });
    }
    if (matchingRoutes.length) {
      groups.push({ label: 'Navigate', items: matchingRoutes });
    }

    this.visibleGroups = groups;
    this.flatItems = groups.flatMap((g) => g.items);
    if (this.activeIndex >= this.flatItems.length) {
      this.activeIndex = 0;
    }
  }

  private loadRecents(): PaletteItem[] {
    try {
      const raw = localStorage.getItem(CP_RECENTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENTS) : [];
    } catch {
      return [];
    }
  }

  private recordRecent(item: PaletteItem): void {
    const clean: PaletteItem = {
      key: item.key,
      title: item.title,
      subtitle: item.subtitle,
      icon: item.icon,
      badge: item.badge,
      badgeTone: item.badgeTone,
      route: item.route,
      queryParams: item.queryParams,
      actionId: item.actionId,
      sectionKey: item.sectionKey,
      groupLabel: 'Recent'
    };
    const next = [clean, ...this.recents.filter(r => r.key !== clean.key)].slice(0, MAX_RECENTS);
    this.recents = next;
    try {
      localStorage.setItem(CP_RECENTS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota failure
    }
  }

  ngOnDestroy(): void {
    if (this.focusTimer) {
      clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
    this.destroy$.next();
    this.destroy$.complete();
  }
}
