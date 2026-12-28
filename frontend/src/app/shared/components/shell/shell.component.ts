// =============================================================================
// shell.component.ts — App Shell with Sidebar + Contextual Header + Palette
// =============================================================================
import {
  AfterViewInit,
  Component,
  ElementRef,
  NgZone,
  OnInit,
  OnDestroy,
  HostListener,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  ViewChild
} from '@angular/core';
import {
  Router,
  RouterModule,
  RouterOutlet,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart
} from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject, interval } from 'rxjs';
import { takeUntil, debounceTime } from 'rxjs/operators';
import { AuthService, ApiService, DateFilterService, SocketService, SectionAccessService, NavSectionAccess, ToastService } from '../../../core/services/services';
import { User, Notification, ApiResponse } from '../../../core/models/interfaces';
import { ToastComponent } from '../toast/toast.component';
import { ConfirmComponent } from '../confirm/confirm.component';
import { ReportDialogComponent } from '../report-dialog/report-dialog.component';
import { DateTimePickerComponent } from '../datetime-picker/datetime-picker.component';
import { CommandPaletteComponent } from '../command-palette/command-palette.component';
import { hasBlockingTopOverlay, hasOpenDialogOrOverlay } from '../../utils/overlay-stack.util';
import { captureFocus, restoreFocus } from '../../utils/focus-restore.util';
import {
  routeTransitionAnimation,
  overlayBackdropAnimation,
  modalPanelAnimation,
  sheetSlideAnimation,
  popoverAnimation,
  reducedMotionEnabled,
  supportsViewTransitions,
  watchReducedMotion
} from '../../animations/smart-animations';
import { SmoothScrollDirective } from '../../directives/smooth-scroll.directive';
import { SwipeDismissDirective } from '../../directives/swipe-dismiss.directive';
import { SlidingTabsDirective } from '../../directives/sliding-tabs.directive';
import {
  MotionStaggerDirective
} from '../../animations';

interface NavPage {
  path: string;
  group: string;
  title: string;
  subtitle: string;
  showDateFilter?: boolean;
}

const SIDEBAR_STORAGE_KEY = 'smart_sidebar_collapsed';
const DENSITY_STORAGE_KEY = 'smart_ui_density';

const PAGE_MAP: Record<string, NavPage> = {
  '/admin':                 { path: '/admin',                 group: 'Administration',    title: 'Admin Settings',       subtitle: 'Platform configuration and user management',      showDateFilter: false },
  '/dashboard':             { path: '/dashboard',             group: 'Overview',          title: 'Control Room',         subtitle: 'Live Test Devices, shift hours & center health', showDateFilter: true  },
  '/simulators':            { path: '/simulators',            group: 'Test Lab',            title: 'Test Environment',     subtitle: 'Daily Test Places, IOS Consoles & Proc. Devices shifts', showDateFilter: false },
  '/test-devices':          { path: '/test-devices',          group: 'Maintenance & Stock',   title: 'Test Devices',         subtitle: 'Device registry, scheduling modes, subsystems & dossiers',   showDateFilter: false },
  '/operations':            { path: '/operations',            group: 'Test Environment',  title: 'Test Shift Schedule',  subtitle: '24h Test Devices timeline & scheduled vs actual testing hours', showDateFilter: true  },
  '/maintenance/planned':   { path: '/maintenance/planned',   group: 'Engineering',       title: 'Planned Maintenance',  subtitle: 'Recurring preventive calendar',                   showDateFilter: false },
  '/maintenance':           { path: '/maintenance',           group: 'Engineering',       title: 'Maintenance & Records', subtitle: 'Work orders, component replacements & assets',   showDateFilter: true  },
  '/warehouse':             { path: '/warehouse',             group: 'Logistics',         title: 'Warehouse & Spares',   subtitle: 'Spare parts, stock levels & movements',           showDateFilter: true  },
  '/shifts':                { path: '/shifts',                group: 'Workforce',         title: 'Shifts & Roster',      subtitle: 'Technicians, monthly schedule & handover log',    showDateFilter: false },
  '/analytics/operations':  { path: '/analytics/operations',  group: 'Intelligence',      title: 'Test Devices Analytics', subtitle: 'Scheduled vs actual testing hours & device utilization', showDateFilter: true  },
  '/analytics':             { path: '/analytics',             group: 'Intelligence',      title: 'Analytics & Reports',  subtitle: 'Executive reporting and data visualization',      showDateFilter: true  },
  '/tasks':                 { path: '/tasks',                 group: 'Intelligence',      title: 'Task Manager',         subtitle: 'Engineering tasks and recurring checklists',      showDateFilter: true  },
  '/wiki':                  { path: '/wiki',                  group: 'Knowledge',         title: 'Wiki & Docs',          subtitle: 'SOPs, QTG runbooks & LOTO guides',                showDateFilter: false },
  '/profile':               { path: '/profile',               group: 'Account',           title: 'My Profile',           subtitle: 'Personal info, password and active sessions',     showDateFilter: false },
};

@Component({
    selector: 'app-shell',
    imports: [
        CommonModule,
        RouterModule,
        FormsModule,
        A11yModule,
        DateTimePickerComponent,
        ToastComponent,
        ConfirmComponent,
        ReportDialogComponent,
        CommandPaletteComponent,
        SmoothScrollDirective,
        SwipeDismissDirective,
        SlidingTabsDirective,
        MotionStaggerDirective
    ],
    templateUrl: './shell.component.html',
    styleUrls: ['./shell.component.scss'],
    animations: [
        routeTransitionAnimation,
        overlayBackdropAnimation,
        modalPanelAnimation,
        sheetSlideAnimation,
        popoverAnimation
    ],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('pageContent') pageContentRef?: ElementRef<HTMLElement>;
  @ViewChild(SmoothScrollDirective) smoothScroll?: SmoothScrollDirective;

  private destroy$ = new Subject<void>();

  sidebarCollapsed = false;
  mobileSidebarOpen = false;
  mobileLauncherOpen = false;
  isLauncherRouteActive = false;
  showDatePicker = false;
  showNotifications = false;
  commandPaletteOpen = false;
  showShortcutsModal = false;
  compactMode = false;
  hoveredNavTooltip: { label: string; top: number } | null = null;
  notifFilter: 'all' | 'unread' = 'all';

  routeAnimKey = '';
  routeLoading = false;
  isPageScrolled = false;
  showBackToTop = false;
  reduceMotion = reducedMotionEnabled();
  readonly useViewTransitions = supportsViewTransitions();
  private unwatchReducedMotion: (() => void) | null = null;
  private boundOnPageScroll = () => this.handlePageScroll();

  currentUser: User | null = null;
  pageGroup = 'Overview';
  pageTitle = 'Dashboard';
  pageSubtitle = '';
  showGlobalDateFilter = true;
  dateLabel = 'All time';
  hasDateFilter = false;
  activePreset: string | null = null;
  pickerFrom: Date | null = null;
  pickerTo: Date | null = null;

  dashboardAlertCount = 0;
  simulatorsAlertCount = 0;
  testEnvActiveCount = 0;
  activeOpsCount = 0;
  todayShiftsCount = 0;
  pendingMaintCount = 0;
  pendingPlannedMaintCount = 0;
  lowStockCount = 0;
  openTasksCount = 0;
  wikiPendingCount = 0;
  localClock = '';
  notifications: Notification[] = [];
  unreadNotifications = 0;
  navSections: NavSectionAccess[] = [];

  readonly isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '');
  private lastUserInitKey = '';
  private modalReturnFocus: HTMLElement | null = null;
  gChordPending = false;
  private gChordTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private auth: AuthService,
    private api: ApiService,
    private socketService: SocketService,
    private dateFilter: DateFilterService,
    private sectionAccess: SectionAccessService,
    private toast: ToastService,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    const el = this.pageContentRef?.nativeElement;
    if (!el) return;
    this.zone.runOutsideAngular(() => {
      el.addEventListener('scroll', this.boundOnPageScroll, { passive: true });
    });
  }

  ngOnInit(): void {
    try {
      this.sidebarCollapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
      this.compactMode = localStorage.getItem(DENSITY_STORAGE_KEY) === 'compact';
    } catch {
      this.sidebarCollapsed = false;
      this.compactMode = false;
    }
    this.applyDensityClass();
    this.unwatchReducedMotion = watchReducedMotion((reduced) => {
      this.reduceMotion = reduced;
      this.cdr.markForCheck();
    });

    this.routeAnimKey = this.cleanRouteKey(this.router.url);
    this.resolvePageFromUrl(this.router.url);

    this.sectionAccess.sections$.pipe(takeUntil(this.destroy$)).subscribe(sections => {
      this.navSections = sections;
      this.cdr.markForCheck();
    });

    this.auth.currentUser$.pipe(takeUntil(this.destroy$)).subscribe(user => {
      if (!user) {
        this.lastUserInitKey = '';
        return;
      }

      this.currentUser = user;
      const userKey = `${user.id}:${user.role?.name || user.role?.id || ''}`;
      if (userKey !== this.lastUserInitKey) {
        this.lastUserInitKey = userKey;
        this.loadNotifications();
        this.loadNavBadges();
        this.sectionAccess.load(true).pipe(takeUntil(this.destroy$)).subscribe();

        const token = this.auth.getAccessToken();
        if (token) {
          this.socketService.connect(token);
        }
      }

      this.cdr.markForCheck();
    });

    this.socketService.notifications$.pipe(takeUntil(this.destroy$)).subscribe((notif) => {
      if (notif?.id && this.notifications.some(n => n.id === notif.id)) {
        return;
      }
      this.notifications = [{ ...notif, is_read: false }, ...this.notifications].slice(0, 50);
      this.unreadNotifications = Math.max(this.unreadNotifications + 1, this.notifications.filter(n => !n.is_read).length);
      const alertType = String((notif as any)?.type || '').toUpperCase();
      if (alertType === 'SIMULATOR_AOG' || alertType === 'STATION_NA' || alertType === 'SORTIE_INTERRUPTED') {
        const msg = notif?.title || notif?.body || 'Critical simulator alert';
        if (alertType === 'SIMULATOR_AOG' || alertType === 'STATION_NA') {
          this.toast.error(msg);
        } else {
          this.toast.warning(msg);
        }
      }
      this.loadNavBadges();
      this.cdr.markForCheck();
    });

    this.socketService.domainUpdates$
      .pipe(debounceTime(500), takeUntil(this.destroy$))
      .subscribe(() => {
        if (this.currentUser) {
          this.loadNavBadges();
        }
      });

    this.updateAviationClocks();
    interval(15_000).pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.updateAviationClocks();
    });

    interval(60_000).pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this.currentUser) {
        this.loadNavBadges();
      }
    });

    this.api.navBadgesRefresh$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      if (this.currentUser) {
        this.loadNavBadges();
      }
    });

    this.router.events.pipe(
      takeUntil(this.destroy$)
    ).subscribe((e: any) => {
      if (e instanceof NavigationStart) {
        this.routeLoading = true;
        this.cdr.markForCheck();
        return;
      }
      if (e instanceof NavigationCancel || e instanceof NavigationError) {
        this.routeLoading = false;
        this.cdr.markForCheck();
        return;
      }
      if (e instanceof NavigationEnd) {
        this.routeLoading = false;
        const rawUrl = e.urlAfterRedirects || e.url || '';
        this.resolvePageFromUrl(rawUrl);
        const nextKey = this.cleanRouteKey(rawUrl);
        if (nextKey !== this.routeAnimKey) {
          this.routeAnimKey = nextKey;
          if (!this.useViewTransitions) {
            this.scrollPageToTop();
          } else {
            this.isPageScrolled = false;
            this.showBackToTop = false;
            requestAnimationFrame(() => this.smoothScroll?.publishScrollVars());
          }
          if (this.currentUser) {
            this.loadNavBadges();
          }
        }
        this.mobileSidebarOpen = false;
        this.mobileLauncherOpen = false;
        this.showNotifications = false;
        this.hoveredNavTooltip = null;
        this.cdr.markForCheck();
      }
    });

    this.dateFilter.range$.pipe(takeUntil(this.destroy$)).subscribe(range => {
      this.hasDateFilter = !!(range.from || range.to);
      this.dateLabel = this.dateFilter.getLabel();
      this.cdr.markForCheck();
    });
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKeyDown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.showNotifications = false;
      this.mobileSidebarOpen = false;
      this.mobileLauncherOpen = false;
      this.showShortcutsModal = false;
      this.commandPaletteOpen = !this.commandPaletteOpen;
      this.cdr.markForCheck();
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '?' && !this.isEditableTarget(event.target)) {
      if (this.showShortcutsModal) {
        event.preventDefault();
        this.showShortcutsModal = false;
        restoreFocus(this.modalReturnFocus);
        this.modalReturnFocus = null;
        this.cdr.markForCheck();
        return;
      }
      if (!hasOpenDialogOrOverlay()) {
        event.preventDefault();
        this.modalReturnFocus = captureFocus();
        this.showNotifications = false;
        this.mobileSidebarOpen = false;
        this.mobileLauncherOpen = false;
        this.showShortcutsModal = true;
        this.cdr.markForCheck();
        return;
      }
    }

    // Two-key G navigation chords (G D, G O, G T, G S, G W, G A, G M)
    if (!event.ctrlKey && !event.metaKey && !event.altKey && !this.isEditableTarget(event.target) && !hasOpenDialogOrOverlay()) {
      const k = event.key.toLowerCase();
      if (this.gChordPending) {
        this.clearGChord();
        const chordMap: Record<string, { route: string; section: string }> = {
          d: { route: '/dashboard', section: 'dashboard' },
          o: { route: '/operations', section: 'operations' },
          t: { route: '/tasks', section: 'tasks' },
          s: { route: '/simulators', section: 'simulators' },
          w: { route: '/wiki', section: 'wiki' },
          a: { route: '/analytics', section: 'analytics' },
          m: { route: '/maintenance', section: 'maintenance' }
        };
        const target = chordMap[k];
        if (target && this.showNavSection(target.section)) {
          event.preventDefault();
          this.router.navigateByUrl(target.route);
          return;
        }
      } else if (k === 'g') {
        this.gChordPending = true;
        this.gChordTimer = setTimeout(() => {
          this.clearGChord();
          this.cdr.markForCheck();
        }, 900);
        this.cdr.markForCheck();
        return;
      }
    }

    if (event.key === 'Escape') {
      if (hasBlockingTopOverlay()) return;
      let changed = false;
      if (this.showShortcutsModal) {
        this.showShortcutsModal = false;
        restoreFocus(this.modalReturnFocus);
        this.modalReturnFocus = null;
        changed = true;
      }
      if (this.showDatePicker) {
        this.showDatePicker = false;
        restoreFocus(this.modalReturnFocus);
        this.modalReturnFocus = null;
        changed = true;
      }
      if (this.showNotifications) {
        this.showNotifications = false;
        changed = true;
      }
      if (this.mobileSidebarOpen) {
        this.mobileSidebarOpen = false;
        changed = true;
      }
      if (this.mobileLauncherOpen) {
        this.mobileLauncherOpen = false;
        changed = true;
      }
      if (changed) this.cdr.markForCheck();
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (typeof window === 'undefined') return;
    let changed = false;
    if (window.innerWidth > 768 && this.mobileLauncherOpen) {
      this.mobileLauncherOpen = false;
      changed = true;
    }
    if (window.innerWidth > 1024 && this.mobileSidebarOpen) {
      this.mobileSidebarOpen = false;
      changed = true;
    }
    if (changed) this.cdr.markForCheck();
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.showNotifications) return;
    const target = event.target as HTMLElement | null;
    if (!target || !target.closest('.notif-anchor')) {
      this.showNotifications = false;
      this.cdr.markForCheck();
    }
  }

  get fullName(): string {
    const firstName = this.currentUser?.first_name || '';
    const lastName = this.currentUser?.last_name || '';
    return `${firstName} ${lastName}`.trim();
  }

  get initials(): string {
    if (!this.currentUser) return '?';
    const first = this.currentUser.first_name?.[0] || this.currentUser.username?.[0] || '?';
    const last = this.currentUser.last_name?.[0] || '';
    return `${first}${last}`.toUpperCase();
  }

  get filteredNotifications(): Notification[] {
    if (this.notifFilter === 'unread') {
      return this.notifications.filter(n => !n.is_read);
    }
    return this.notifications;
  }

  get hasLauncherBadgeAlert(): boolean {
    return this.pendingPlannedMaintCount > 0 || this.lowStockCount > 0 || this.pendingMaintCount > 0;
  }

  openCommandPalette(): void {
    this.showNotifications = false;
    this.mobileSidebarOpen = false;
    this.mobileLauncherOpen = false;
    this.commandPaletteOpen = true;
  }

  closeCommandPalette(): void {
    this.commandPaletteOpen = false;
  }

  toggleSidebar(): void {
    this.hoveredNavTooltip = null;
    this.mobileLauncherOpen = false;
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
      this.mobileSidebarOpen = !this.mobileSidebarOpen;
      this.cdr.markForCheck();
      return;
    }
    this.sidebarCollapsed = !this.sidebarCollapsed;
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, this.sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore storage failure
    }
    this.cdr.markForCheck();
  }

  onPaletteUtilityAction(action: 'toggle-density' | 'open-shortcuts' | 'clear-date'): void {
    if (action === 'toggle-density') {
      this.toggleDensity();
      this.toast.info(`Switched to ${this.compactMode ? 'Compact' : 'Comfortable'} density.`);
    } else if (action === 'open-shortcuts') {
      this.modalReturnFocus = captureFocus();
      this.showShortcutsModal = true;
      this.cdr.markForCheck();
    } else if (action === 'clear-date') {
      this.activePreset = null;
      this.toast.info('Global date filter cleared.');
    }
  }

  private clearGChord(): void {
    this.gChordPending = false;
    if (this.gChordTimer) {
      clearTimeout(this.gChordTimer);
      this.gChordTimer = null;
    }
    this.cdr.markForCheck();
  }

  toggleDensity(): void {
    this.compactMode = !this.compactMode;
    try {
      localStorage.setItem(DENSITY_STORAGE_KEY, this.compactMode ? 'compact' : 'comfortable');
    } catch {
      // ignore storage failure
    }
    this.applyDensityClass();
    this.cdr.markForCheck();
  }

  setDensity(compact: boolean): void {
    if (this.compactMode === compact) return;
    this.toggleDensity();
  }

  private applyDensityClass(): void {
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('density-compact', this.compactMode);
    }
  }

  showCollapsedTooltip(event: Event, label: string): void {
    if (!this.sidebarCollapsed || (typeof window !== 'undefined' && window.innerWidth <= 1024)) {
      return;
    }
    const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    if (!rect) return;
    this.hoveredNavTooltip = {
      label,
      top: Math.round(rect.top + rect.height / 2)
    };
  }

  hideCollapsedTooltip(): void {
    if (this.hoveredNavTooltip !== null) {
      this.hoveredNavTooltip = null;
    }
  }

  openShortcutsModal(): void {
    this.showNotifications = false;
    this.mobileSidebarOpen = false;
    this.mobileLauncherOpen = false;
    this.showShortcutsModal = true;
    this.cdr.markForCheck();
  }

  closeShortcutsModal(event?: MouseEvent): void {
    if (!event || (event.target as HTMLElement).classList.contains('modal-overlay')) {
      this.showShortcutsModal = false;
      restoreFocus(this.modalReturnFocus);
      this.modalReturnFocus = null;
    }
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.tagName !== 'string') return false;
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
      return true;
    }
    return !!el.closest?.('[contenteditable="true"], .ProseMirror');
  }

  closeMobileSidebar(): void {
    this.mobileSidebarOpen = false;
    this.cdr.markForCheck();
  }

  openMobileLauncher(): void {
    this.showNotifications = false;
    this.mobileSidebarOpen = false;
    this.mobileLauncherOpen = true;
    this.cdr.markForCheck();
  }

  closeMobileLauncher(): void {
    if (!this.mobileLauncherOpen) return;
    this.mobileLauncherOpen = false;
    this.cdr.markForCheck();
  }

  toggleMobileLauncher(): void {
    this.showNotifications = false;
    this.mobileSidebarOpen = false;
    this.mobileLauncherOpen = !this.mobileLauncherOpen;
    this.cdr.markForCheck();
  }

  showNavSection(sectionKey: string): boolean {
    const section = this.navSections.find(item => item.section_key === sectionKey);
    if (!section && sectionKey === 'dashboard') return true;
    return this.sectionAccess.isVisible(section);
  }

  showAnyNavSection(sectionKeys: string[]): boolean {
    return sectionKeys.some(sectionKey => this.showNavSection(sectionKey));
  }

  setPreset(preset: 'today' | 'week' | 'month' | 'quarter' | 'year'): void {
    this.activePreset = preset;
    this.dateFilter.setPreset(preset);
  }

  selectQuickPreset(preset: 'today' | 'week' | 'month' | 'quarter' | 'year'): void {
    this.setPreset(preset);
    this.showDatePicker = false;
  }

  openDatePicker(): void {
    this.modalReturnFocus = captureFocus();
    const r = this.dateFilter.currentRange;
    this.pickerFrom = r.from || null;
    this.pickerTo = r.to || null;
    this.mobileLauncherOpen = false;
    this.showDatePicker = true;
  }

  closeDatePicker(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('modal-overlay')) {
      this.showDatePicker = false;
      restoreFocus(this.modalReturnFocus);
      this.modalReturnFocus = null;
    }
  }

  applyDatePicker(): void {
    let from = this.pickerFrom;
    let to = this.pickerTo;
    if (from && to && from.getTime() > to.getTime()) {
      const swap = from;
      from = to;
      to = swap;
      this.pickerFrom = from;
      this.pickerTo = to;
    }
    this.dateFilter.setRange({ from, to });
    this.activePreset = null;
    this.showDatePicker = false;
  }

  clearDate(): void {
    this.dateFilter.clearRange();
    this.activePreset = null;
    this.showDatePicker = false;
  }

  toggleNotifications(event?: MouseEvent): void {
    event?.stopPropagation();
    this.mobileLauncherOpen = false;
    this.showNotifications = !this.showNotifications;
    if (this.showNotifications && this.currentUser) {
      this.loadNotifications();
    }
  }

  setNotifFilter(mode: 'all' | 'unread'): void {
    this.notifFilter = mode;
  }

  markAsRead(notification: Notification, event?: MouseEvent): void {
    event?.stopPropagation();
    if (notification.is_read) return;

    this.api.put<ApiResponse<Notification>>(`/notifications/${notification.id}/read`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.notifications = this.notifications.map(n =>
            n.id === notification.id ? { ...n, is_read: true } : n
          );
          this.unreadNotifications = Math.max(0, this.unreadNotifications - 1);
          this.cdr.markForCheck();
        },
        error: () => {
          this.loadNotifications();
        }
      });
  }

  markAllAsRead(event?: MouseEvent): void {
    event?.stopPropagation();
    if (!this.unreadNotifications) return;

    this.api.put<ApiResponse<unknown>>('/notifications/read-all', {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.notifications = this.notifications.map(n => ({ ...n, is_read: true }));
          this.unreadNotifications = 0;
          this.cdr.markForCheck();
        },
        error: () => {
          this.loadNotifications();
        }
      });
  }

  openNotification(notification: Notification, event?: MouseEvent): void {
    event?.stopPropagation();
    this.markAsRead(notification);
    this.showNotifications = false;

    if (notification.link) {
      this.router.navigateByUrl(notification.link);
    }
  }

  trackByNotificationId(_: number, item: Notification): number {
    return item.id;
  }

  prepareRoute(outlet: RouterOutlet): string {
    if (this.useViewTransitions) return 'vt';
    if (!outlet || !outlet.isActivated) return '';
    const snap = outlet.activatedRoute.snapshot;
    const data = snap.data || {};
    const section = data['sectionKey'] || '';
    const mode = data['pageMode'] || '';
    const path = snap.routeConfig?.path ?? '';
    return `${section}:${mode}:${path}`;
  }

  private handlePageScroll(): void {
    const scrollTop = this.pageContentRef?.nativeElement?.scrollTop ?? 0;
    const scrolled = scrollTop > 12;
    const backTop = scrollTop > 360;
    if (scrolled !== this.isPageScrolled || backTop !== this.showBackToTop) {
      this.zone.run(() => {
        this.isPageScrolled = scrolled;
        this.showBackToTop = backTop;
        this.cdr.markForCheck();
      });
    }
  }

  scrollToTop(): void {
    this.scrollPageToTop();
  }

  private cleanRouteKey(rawUrl: string): string {
    return (rawUrl || '/dashboard').split('?')[0].split('#')[0];
  }

  private scrollPageToTop(): void {
    if (this.smoothScroll) {
      this.smoothScroll.scrollToTop(!this.reduceMotion);
    } else {
      const el = this.pageContentRef?.nativeElement;
      el?.scrollTo({ top: 0, behavior: this.reduceMotion ? 'auto' : 'smooth' });
    }
    this.isPageScrolled = false;
    this.showBackToTop = false;
  }

  private resolvePageFromUrl(rawUrl: string): void {
    const cleanPath = (rawUrl || '/dashboard').split('?')[0].split('#')[0];
    const parts = cleanPath.split('/').filter(Boolean);
    const twoSeg = parts.length >= 2 ? `/${parts[0]}/${parts[1]}` : '';
    const oneSeg = parts.length >= 1 ? `/${parts[0]}` : '/dashboard';
    const DOCK_ROOTS = ['/dashboard', '/operations', '/test-devices', '/tasks'];
    this.isLauncherRouteActive = !DOCK_ROOTS.includes(oneSeg);
    const page = PAGE_MAP[twoSeg] || PAGE_MAP[oneSeg];
    if (page) {
      this.pageGroup = page.group;
      this.pageTitle = page.title;
      this.pageSubtitle = page.subtitle;
      this.showGlobalDateFilter = page.showDateFilter !== false;
      this.dateFilter.setRouteEnabled(this.showGlobalDateFilter);
    }
  }

  private loadNotifications(): void {
    this.api.get<ApiResponse<Notification[]>>('/notifications').pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.notifications = res.data || [];
        const localUnread = this.notifications.filter(n => !n.is_read).length;
        // Preserve authoritative DB count when there are more than 50 notifications
        this.unreadNotifications = this.notifications.length >= 50
          ? Math.max(this.unreadNotifications, localUnread)
          : localUnread;
        this.cdr.markForCheck();
      },
      error: () => {
        this.notifications = [];
        this.cdr.markForCheck();
      }
    });
  }

  private updateAviationClocks(): void {
    const now = new Date();
    this.localClock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    this.cdr.markForCheck();
  }

  private localTodayIso(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  private loadNavBadges(): void {
    this.api.get<any>('/search/nav-badges', { date: this.localTodayIso() }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        const d = res?.data;
        if (!d) return;
        this.dashboardAlertCount = Number(d.dashboard) || 0;
        this.simulatorsAlertCount = Number(d.simulators) || 0;
        this.testEnvActiveCount = Number(d.testEnvironment) || 0;
        this.activeOpsCount = Number(d.operations) || 0;
        this.todayShiftsCount = Number(d.shifts) || 0;
        this.pendingMaintCount = Number(d.maintenance) || 0;
        this.pendingPlannedMaintCount = Number(d.plannedMaintenance) || 0;
        this.lowStockCount = Number(d.warehouse) || 0;
        this.openTasksCount = Number(d.tasks) || 0;
        this.wikiPendingCount = Number(d.wiki) || 0;
        if (d.notifications !== undefined) {
          this.unreadNotifications = Number(d.notifications) || 0;
        }
        this.cdr.markForCheck();
      },
      error: () => {
        // Keep previous counts on transient network errors
      }
    });
  }

  logout(): void {
    this.auth.logout();
  }

  ngOnDestroy(): void {
    this.clearGChord();
    this.unwatchReducedMotion?.();
    this.pageContentRef?.nativeElement?.removeEventListener('scroll', this.boundOnPageScroll);
    if (typeof document !== 'undefined') {
      document.body.classList.remove('density-compact');
    }
    this.socketService.disconnect();
    this.destroy$.next();
    this.destroy$.complete();
  }
}
