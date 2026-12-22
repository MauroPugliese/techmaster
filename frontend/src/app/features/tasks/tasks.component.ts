// =============================================================================
// tasks.component.ts — Full-Width Recursive Task Manager (Block 1 + Block 2)
//   • Proportional fluid full-width Kanban (zero empty right-hand gap)
//   • Multi-view switcher: Kanban | Full-Width List | Swimlanes
//   • Interactive KPI cards, My Tasks / Assignee / Priority / Status / Search
//   • Inline column Quick-Add + 2-column Slide-Over Detail Drawer + ?id= link
// =============================================================================
import {
  Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef,
  HostListener, ViewChild, ViewChildren, QueryList, ElementRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, takeUntil, switchMap } from 'rxjs/operators';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';

import {
  ApiService, AuthService, ConfirmService, DateFilterService, SocketService,
  ToastService, UiCustomizationService, UiSectionPreferences
} from '../../core/services/services';
import {
  IntervalType, Priority, Simulator, Task, TaskAssignee, TaskStatus, User
} from '../../core/models/interfaces';
import { ExportMenuComponent } from '../../shared/components/export-menu/export-menu.component';
import { ToastActionService } from '../../shared/services/toast-action.service';
import { SlidingTabsDirective } from '../../shared/directives/sliding-tabs.directive';
import {
  MotionEnterDirective,
  MotionMagneticDirective,
  chipPop,
  expandCollapse
} from '../../shared/animations';
import { HairlineFigureComponent } from '../../shared/components/hairline-figure/hairline-figure.component';
import { DropdownComponent, DropdownOptionComponent } from '../../shared/components/dropdown/dropdown.component';
import {
  BulkTaskCommand, TaskListViewComponent
} from './components/task-list-view/task-list-view.component';
import { sortByDeviceClass } from '../simulators/simulator-helpers';
import { TaskDetailDrawerComponent } from './components/task-detail-drawer/task-detail-drawer.component';
import {
  DEFAULT_COL_WEIGHTS,
  Density,
  KANBAN_COLUMNS,
  SortKey,
  StatFilterKey,
  SwimlaneBy,
  SwimlaneGroup,
  TASK_INTERVAL_TABS,
  TaskColumn,
  TaskFilterState,
  TaskScopeFilter,
  TaskViewMode,
  buildSwimlanes,
  daysUntilDue,
  filterAndSortTasks,
  formatDueLabel,
  formatPrivateBadgeLabel,
  formatPrivateTooltip,
  formatRecurrenceBadge,
  getAvatarColor,
  getDoneSubtasks,
  getHoursProgress,
  getInitials,
  getPriorityColor,
  getUserDisplayName,
  isTaskOverdue,
  rebalanceWeights,
  resolveDisplayColumn,
  sumEstimatedHours
} from './task-helpers';

const LS_WEIGHTS  = 'tasks.columnWeights.v2';
const LS_DENSITY  = 'tasks.density.v1';
const LS_SORT     = 'tasks.sort.v1';
const LS_VIEW     = 'tasks.viewMode.v1';
const LS_SWIMLANE = 'tasks.swimlaneBy.v1';

@Component({
  selector: 'app-tasks',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DragDropModule,
    SlidingTabsDirective,
    HairlineFigureComponent,
    ExportMenuComponent,
    DropdownComponent,
    DropdownOptionComponent,
    TaskListViewComponent,
    TaskDetailDrawerComponent,
    MotionEnterDirective,
    MotionMagneticDirective
  ],
  templateUrl: './tasks.component.html',
  styleUrls:   ['./tasks.component.scss'],
  animations:  [expandCollapse, chipPop],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TasksComponent implements OnInit, OnDestroy {
  @ViewChild('kanbanBoardEl') kanbanBoardRef?: ElementRef<HTMLDivElement>;
  @ViewChild('searchInput')   searchInputRef?: ElementRef<HTMLInputElement>;
  @ViewChildren('quickAddInput') quickAddInputs?: QueryList<ElementRef<HTMLInputElement>>;

  private destroy$ = new Subject<void>();

  tasks:      Task[] = [];
  allTasks:   Task[] = [];
  simulators: Simulator[] = [];
  assignees:  TaskAssignee[] = [];
  loading  = true;
  saving   = false;
  busyBulk = false;

  // ── View & filter state ────────────────────────────────────────────────────
  viewMode:       TaskViewMode = 'kanban';
  swimlaneBy:     SwimlaneBy   = 'assignee';
  taskScope:      TaskScopeFilter = 'all';
  activeInterval: IntervalType | '' = '';
  statusFilter   = '';
  priorityFilter: Priority | '' = '';
  assigneeFilter: number | 'unassigned' | '' = '';
  simulatorFilter: number | '' = '';
  statFilter:     StatFilterKey = 'all';
  searchTerm     = '';
  sortKey: SortKey = 'due';
  sortAsc        = true;
  density: Density = 'comfortable';
  privateTasksCount = 0;
  teamTasksCount    = 0;
  archivedCount     = 0;

  // ── Proportional Kanban weights (sum remains constant = 100% width) ────────
  colWeights: number[] = [...DEFAULT_COL_WEIGHTS];
  readonly MIN_COL_WEIGHT = 0.55;
  readonly MIN_COL_PX     = 250;

  // ── Inline quick-add per column ────────────────────────────────────────────
  quickAddStatus: TaskStatus | null = null;
  quickAddTitle  = '';
  savingQuickAdd = false;

  // ── Swimlane collapsed state ───────────────────────────────────────────────
  collapsedLanes = new Set<string>();

  // ── Detail drawer state ────────────────────────────────────────────────────
  drawerOpen          = false;
  editingTask: Task | null = null;
  drawerStatus: TaskStatus = 'TODO';
  drawerPreTitle      = '';
  drawerDefaultPrivate = false;

  uiPrefs: UiSectionPreferences | null = null;

  readonly intervals = TASK_INTERVAL_TABS;
  readonly columns: TaskColumn[] = KANBAN_COLUMNS;
  mobileKanbanStatus: TaskStatus = 'TODO';

  setMobileKanbanStatus(status: TaskStatus): void {
    if (this.mobileKanbanStatus === status) return;
    this.mobileKanbanStatus = status;
    this.cdr.markForCheck();
  }
  readonly dropListIds: string[] = KANBAN_COLUMNS.map(c => 'col-' + c.status);
  private readonly emptyTasks: Task[] = [];
  private loadSeq = 0;

  // Cached derived views (recomputed explicitly to avoid CD-cycle storms)
  baseFilteredTasks: Task[] = [];
  filteredTasks: Task[] = [];
  swimlanes: SwimlaneGroup[] = [];
  taskStats: Array<{
    key: StatFilterKey; label: string; count: number; icon: string; color: string; sub: string;
  }> = [];
  columnTasksMap: Record<string, Task[]> = {};
  columnEstHoursMap: Record<string, number> = {};
  laneColumnTasksMap: Record<string, Record<string, Task[]>> = {};
  laneEstHoursMap: Record<string, number> = {};
  exportParams: Record<string, any> = {};
  activeFilterCount = 0;
  advancedFilterCount = 0;
  showAdvancedFilters = false;

  readonly sortOptions: Array<{ k: SortKey; l: string }> = [
    { k: 'due',      l: 'Due' },
    { k: 'priority', l: 'Priority' },
    { k: 'title',    l: 'Title' },
    { k: 'created',  l: 'Created' }
  ];

  constructor(
    private api: ApiService,
    public auth: AuthService,
    private dateFilter: DateFilterService,
    private socketService: SocketService,
    private uiCustomization: UiCustomizationService,
    private cdr: ChangeDetectorRef,
    private toast: ToastService,
    private toastAction: ToastActionService,
    private confirm: ConfirmService,
    private route: ActivatedRoute,
    private router: Router
  ) {
    this.restorePrefs();
    this.recomputeDerivedState();
  }

  get currentUser(): User | null { return this.auth.currentUser; }
  get isMyTasksActive(): boolean {
    return !!this.currentUser?.id && this.assigneeFilter === this.currentUser.id;
  }
  get hasCustomWeights(): boolean {
    return this.colWeights.some(w => Math.abs(w - 1) > 0.03);
  }

  private get filterState(): TaskFilterState {
    return {
      scope:       (this.auth.isAdmin || this.privateTasksCount > 0) ? this.taskScope : 'all',
      priority:    this.priorityFilter,
      assigneeId:  this.assigneeFilter,
      simulatorId: this.simulatorFilter,
      statFilter:  this.statFilter,
      searchTerm:  this.searchTerm,
      sortKey:     this.sortKey,
      sortAsc:     this.sortAsc
    };
  }

  recomputeDerivedState(): void {
    this.privateTasksCount = this.tasks.filter(t => Boolean(t.is_private)).length;
    this.teamTasksCount    = this.tasks.filter(t => !t.is_private).length;
    const state = this.filterState;
    this.baseFilteredTasks = filterAndSortTasks(this.tasks, state, false);
    this.filteredTasks = filterAndSortTasks(this.tasks, state, true);
    this.swimlanes = buildSwimlanes(this.filteredTasks, this.swimlaneBy);

    const colMap: Record<string, Task[]> = {};
    const hoursMap: Record<string, number> = {};
    for (const col of this.columns) {
      colMap[col.status] = [];
    }
    for (const task of this.filteredTasks) {
      const colStatus = resolveDisplayColumn(task);
      if (!colMap[colStatus]) colMap[colStatus] = [];
      colMap[colStatus].push(task);
    }
    for (const col of this.columns) {
      hoursMap[col.status] = sumEstimatedHours(colMap[col.status] || []);
    }
    this.columnTasksMap = colMap;
    this.columnEstHoursMap = hoursMap;

    const laneColMap: Record<string, Record<string, Task[]>> = {};
    const laneHours: Record<string, number> = {};
    for (const lane of this.swimlanes) {
      const bucket: Record<string, Task[]> = {};
      for (const col of this.columns) bucket[col.status] = [];
      for (const t of lane.tasks) {
        const colStatus = resolveDisplayColumn(t);
        if (!bucket[colStatus]) bucket[colStatus] = [];
        bucket[colStatus].push(t);
      }
      laneColMap[lane.key] = bucket;
      laneHours[lane.key] = sumEstimatedHours(lane.tasks);
    }
    this.laneColumnTasksMap = laneColMap;
    this.laneEstHoursMap = laneHours;

    const scope    = this.baseFilteredTasks;
    const total    = scope.length;
    const progress = scope.filter(t => t.status === 'IN_PROGRESS').length;
    const overdue  = scope.filter(t => isTaskOverdue(t)).length;
    const done     = scope.filter(t => t.status === 'DONE').length;
    const rate     = total ? Math.round((done / total) * 100) : 0;
    this.taskStats = [
      { key: 'all',         label: 'Total',       count: total,    icon: 'task_alt',     color: '#1565C0', sub: 'Visible scope' },
      { key: 'in_progress', label: 'In Progress', count: progress, icon: 'pending',      color: '#0288D1', sub: 'Active work' },
      { key: 'overdue',     label: 'Overdue',     count: overdue,  icon: 'warning',      color: '#EF4444', sub: 'Past due date' },
      { key: 'done',        label: 'Completed',   count: done,     icon: 'check_circle', color: '#10B981', sub: `${rate}% completion` }
    ];

    let n = 0;
    if ((this.auth.isAdmin || this.privateTasksCount > 0) && this.taskScope !== 'all') n++;
    if (this.activeInterval) n++;
    if (this.statusFilter && this.viewMode !== 'archive') n++;
    if (this.priorityFilter) n++;
    if (this.assigneeFilter !== '') n++;
    if (this.simulatorFilter !== '') n++;
    if (this.statFilter !== 'all') n++;
    if (this.searchTerm.trim()) n++;
    this.activeFilterCount = n;

    let adv = 0;
    if (this.priorityFilter) adv++;
    if (this.statusFilter && this.viewMode !== 'archive') adv++;
    if (this.activeInterval) adv++;
    if (this.assigneeFilter !== '' && !this.isMyTasksActive) adv++;
    if (this.simulatorFilter !== '') adv++;
    this.advancedFilterCount = adv;

    this.exportParams = {
      scope:         (this.auth.isAdmin || this.privateTasksCount > 0) ? this.taskScope : 'all',
      archived:      this.viewMode === 'archive' ? 'true' : 'false',
      status:        this.viewMode === 'archive' ? '' : this.statusFilter,
      priority:      this.priorityFilter,
      interval_type: this.activeInterval,
      assigned_to:   this.assigneeFilter,
      simulator_id:  this.simulatorFilter,
      search:        this.searchTerm
    };
  }

  setTaskScope(scope: TaskScopeFilter): void {
    if ((!this.auth.isAdmin && this.privateTasksCount === 0 && scope === 'private') || this.taskScope === scope) return;
    this.taskScope = scope;
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  onClientFilterChange(): void {
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  ngOnInit(): void {
    this.uiCustomization.load('tasks').pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.uiPrefs = p;
      this.cdr.markForCheck();
    });

    this.api.get<any>('/tasks/assignees').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.assignees = res.data || [];
        this.cdr.markForCheck();
      },
      error: () => { /* optional metadata fallback */ }
    });

    this.api.get<any>('/simulators').pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const nonFfs = (res?.data || []).filter((s: Simulator) => (s.station_kind || 'TEST_PLACE') !== 'FFS_BAY');
        this.simulators = sortByDeviceClass(nonFfs);
        this.cdr.markForCheck();
      },
      error: () => { /* ignore if simulators inaccessible */ }
    });

    this.socketService.domainUpdates$
      .pipe(debounceTime(450), takeUntil(this.destroy$))
      .subscribe(evt => {
        if (!evt?.domain || evt.domain === 'tasks') {
          this.loadTasks();
        }
      });

    this.dateFilter.range$.pipe(
      takeUntil(this.destroy$),
      switchMap(() => {
        const seq = ++this.loadSeq;
        this.loading = true;
        this.cdr.markForCheck();
        return this.fetchTasksObservable().pipe(
          catchError(() => {
            if (seq === this.loadSeq) {
              this.toast.error('Failed to load tasks.');
            }
            return of(null);
          })
        );
      })
    ).subscribe({
      next: res => {
        if (res?.data) {
          this.tasks = res.data.items || [];
          if (res.data.archived_count !== undefined) {
            this.archivedCount = Number(res.data.archived_count) || 0;
          }
          this.recomputeDerivedState();
        }
        this.loading = false;
        this.cdr.markForCheck();
      }
    });

    this.loadAllParentCandidates();

    // Handle /tasks?id=123 and /tasks?action=new deep-links
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(params => {
      const id = Number(params.get('id'));
      if (id > 0) this.openTaskById(id);

      if (params.get('action') === 'new') {
        setTimeout(() => {
          this.openDrawerForCreate();
          this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { action: null },
            queryParamsHandling: 'merge',
            replaceUrl: true
          });
          this.cdr.markForCheck();
        }, 0);
      }
    });
  }

  private fetchTasksObservable() {
    const isArch = this.viewMode === 'archive';
    return this.api.get<any>('/tasks', {
      archived:      isArch ? 'true' : 'false',
      interval_type: this.activeInterval,
      status:        isArch ? '' : this.statusFilter,
      limit:         150
    });
  }

  loadTasks(): void {
    const seq = ++this.loadSeq;
    this.loading = true;
    this.cdr.markForCheck();
    this.fetchTasksObservable().pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        if (seq !== this.loadSeq) return;
        this.tasks = res?.data?.items || [];
        if (res?.data?.archived_count !== undefined) {
          this.archivedCount = Number(res.data.archived_count) || 0;
        }
        this.recomputeDerivedState();
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.loadSeq) return;
        this.loading = false;
        this.toast.error('Failed to load tasks.');
        this.cdr.markForCheck();
      }
    });
  }

  private loadAllParentCandidates(): void {
    this.api.get<any>('/tasks', { archived: 'false', limit: 200 }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.allTasks = res.data.items || [];
        this.cdr.markForCheck();
      }
    });
  }

  private openTaskById(id: number): void {
    const existing = this.tasks.find(t => t.id === id);
    if (existing) {
      this.openDrawerForEdit(existing);
      return;
    }
    this.api.get<any>(`/tasks/${id}`).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        if (res.data) this.openDrawerForEdit(res.data);
      },
      error: () => this.toast.error('Requested task was not found.')
    });
  }

  // ── View & filter actions ──────────────────────────────────────────────────
  setViewMode(mode: TaskViewMode): void {
    const wasArch = this.viewMode === 'archive';
    const nextArch = mode === 'archive';
    this.viewMode = mode;
    this.cancelQuickAdd();
    if (mode !== 'archive') {
      try { localStorage.setItem(LS_VIEW, mode); } catch { /* noop */ }
    }
    if (nextArch) {
      this.statusFilter = '';
      this.statFilter = 'all';
    }
    this.recomputeDerivedState();
    if (wasArch !== nextArch) {
      this.loadTasks();
    } else {
      this.cdr.markForCheck();
    }
  }

  setSwimlaneBy(by: SwimlaneBy): void {
    this.swimlaneBy = by;
    this.collapsedLanes = new Set<string>();
    try { localStorage.setItem(LS_SWIMLANE, by); } catch { /* noop */ }
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  toggleLaneCollapse(key: string): void {
    const next = new Set(this.collapsedLanes);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.collapsedLanes = next;
  }

  setInterval(v: IntervalType | ''): void {
    this.activeInterval = v;
    this.recomputeDerivedState();
    this.loadTasks();
  }

  onStatusFilterChange(status: string): void {
    this.statusFilter = status;
    this.recomputeDerivedState();
    this.loadTasks();
  }

  toggleMyTasks(): void {
    if (!this.currentUser?.id) return;
    this.assigneeFilter = this.isMyTasksActive ? '' : this.currentUser.id;
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  toggleStatFilter(key: StatFilterKey): void {
    this.statFilter = (key === 'all' || this.statFilter === key) ? 'all' : key;
    if (this.statFilter === 'in_progress') {
      this.mobileKanbanStatus = 'IN_PROGRESS';
    } else if (this.statFilter === 'done') {
      this.mobileKanbanStatus = 'DONE';
    }
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  clearFilters(): void {
    const serverChanged = this.activeInterval !== '' || this.statusFilter !== '';
    this.taskScope       = 'all';
    this.activeInterval  = '';
    this.statusFilter    = '';
    this.priorityFilter  = '';
    this.assigneeFilter  = '';
    this.simulatorFilter = '';
    this.statFilter      = 'all';
    this.searchTerm      = '';
    this.recomputeDerivedState();
    if (serverChanged) this.loadTasks();
    else this.cdr.markForCheck();
  }

  setDensity(d: Density): void {
    this.density = d;
    try { localStorage.setItem(LS_DENSITY, d); } catch { /* noop */ }
  }

  setSort(key: SortKey): void {
    if (this.sortKey === key) this.sortAsc = !this.sortAsc;
    else { this.sortKey = key; this.sortAsc = true; }
    try { localStorage.setItem(LS_SORT, JSON.stringify({ key: this.sortKey, asc: this.sortAsc })); } catch { /* noop */ }
    this.recomputeDerivedState();
    this.cdr.markForCheck();
  }

  // ── Column / swimlane selectors (O(1) cached lookups) ──────────────────────
  getColumnTasks(colStatus: TaskStatus): Task[] {
    return this.columnTasksMap[colStatus] || this.emptyTasks;
  }

  getLaneColumnTasks(lane: SwimlaneGroup, colStatus: TaskStatus): Task[] {
    return this.laneColumnTasksMap[lane.key]?.[colStatus] || this.emptyTasks;
  }

  colEstHours(colStatus: TaskStatus): number {
    return this.columnEstHoursMap[colStatus] || 0;
  }

  laneEstHours(lane: SwimlaneGroup): number {
    return this.laneEstHoursMap[lane.key] || 0;
  }

  // ── Drag & drop (immutable optimistic updates) ─────────────────────────────
  onTaskDrop(event: CdkDragDrop<Task[]>, targetStatus: TaskStatus): void {
    if (event.previousContainer === event.container) return;
    const task: Task = event.item.data;
    if (!task || task.status === targetStatus) return;

    this.applyTaskPatchOptimistic(task, { status: targetStatus }, `Moved to ${this.columnLabel(targetStatus)}`);
  }

  onSwimlaneDrop(event: CdkDragDrop<Task[]>, targetStatus: TaskStatus, lane: SwimlaneGroup): void {
    const task: Task = event.item.data;
    if (!task) return;

    const patch: Partial<Task> = {};
    if (task.status !== targetStatus) patch.status = targetStatus;

    if (this.swimlaneBy === 'priority') {
      const targetPrio = lane.key.replace('priority-', '') as Priority;
      if (targetPrio && task.priority !== targetPrio) patch.priority = targetPrio;
    } else if (this.swimlaneBy === 'assignee') {
      const nextAssigneeId = lane.key === 'unassigned' ? null : Number(lane.key.replace('user-', ''));
      const currentAssigneeId = task.assigned_to ?? task.assignee?.id ?? null;
      if (currentAssigneeId !== nextAssigneeId) patch.assigned_to = nextAssigneeId;
    }

    if (!Object.keys(patch).length) return;
    this.applyTaskPatchOptimistic(task, patch, 'Task updated.');
  }

  onListInlineUpdate(ev: { task: Task; patch: Partial<Task> }): void {
    this.applyTaskPatchOptimistic(ev.task, ev.patch, 'Task updated.');
  }

  private applyTaskPatchOptimistic(task: Task, patch: Partial<Task>, successMsg: string): void {
    const prevTasks = this.tasks;
    const matchedAssignee = Object.prototype.hasOwnProperty.call(patch, 'assigned_to')
      ? (patch.assigned_to ? (this.assignees.find(u => u.id === patch.assigned_to) || task.assignee) : null)
      : task.assignee;

    this.tasks = this.tasks.map(t =>
      t.id === task.id ? { ...t, ...patch, assignee: matchedAssignee } : t
    );
    this.recomputeDerivedState();
    this.cdr.markForCheck();

    this.api.put<any>(`/tasks/${task.id}`, patch).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const updated: Task = res.data;
        const nextOcc: Task | undefined = res.next_occurrence;
        if (updated) {
          this.tasks = this.tasks.map(t => t.id === updated.id ? updated : t);
        }
        if (nextOcc) {
          this.tasks = [nextOcc, ...this.tasks.filter(t => t.id !== nextOcc.id)];
          this.allTasks = [nextOcc, ...this.allTasks.filter(t => t.id !== nextOcc.id)];
        }
        if (updated || nextOcc) {
          this.recomputeDerivedState();
        }
        this.api.notifyNavBadgesChanged();
        if (nextOcc) {
          const nextLabel = nextOcc.due_date ? formatDueLabel(nextOcc) : 'next cycle';
          this.toast.success(`Completed — next recurring task scheduled (${nextLabel}).`);
        } else {
          this.toast.success(successMsg);
        }
        this.cdr.markForCheck();
      },
      error: (e: any) => {
        this.tasks = prevTasks;
        this.recomputeDerivedState();
        this.toast.error(e?.error?.message || 'Failed to update task.');
        this.cdr.markForCheck();
      }
    });
  }

  quickStatusChange(task: Task, event: MouseEvent): void {
    event.stopPropagation();
    const nextStatus: Record<TaskStatus, TaskStatus> = {
      TODO:        'IN_PROGRESS',
      IN_PROGRESS: 'REVIEW',
      REVIEW:      'DONE',
      DONE:        'TODO',
      CANCELLED:   'TODO',
      OVERDUE:     'IN_PROGRESS'
    };
    const target = nextStatus[task.status];
    this.applyTaskPatchOptimistic(task, { status: target }, `Moved to ${this.columnLabel(target)}.`);
  }

  // ── Inline quick-add ───────────────────────────────────────────────────────
  openQuickAdd(status: TaskStatus): void {
    this.quickAddStatus = status;
    this.quickAddTitle  = '';
    this.cdr.markForCheck();
    setTimeout(() => this.quickAddInputs?.first?.nativeElement.focus(), 0);
  }

  cancelQuickAdd(): void {
    this.quickAddStatus = null;
    this.quickAddTitle  = '';
    this.savingQuickAdd = false;
  }

  submitQuickAdd(status: TaskStatus): void {
    const title = this.quickAddTitle.trim();
    if (!title || this.savingQuickAdd) return;

    this.savingQuickAdd = true;
    const payload: any = {
      title,
      status,
      interval_type: this.activeInterval || 'ONCE',
      priority:      this.priorityFilter || 'MEDIUM'
    };
    if (this.auth.isAdmin && this.taskScope === 'private') {
      payload.is_private = true;
      if (this.currentUser?.id) payload.assigned_to = this.currentUser.id;
    } else if (typeof this.assigneeFilter === 'number') {
      payload.assigned_to = this.assigneeFilter;
    }

    this.api.post<any>('/tasks', payload).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const created: Task = res.data;
        if (created) {
          this.tasks = [created, ...this.tasks];
          this.allTasks = [created, ...this.allTasks];
          this.recomputeDerivedState();
        }
        this.quickAddTitle = '';
        this.savingQuickAdd = false;
        this.api.notifyNavBadgesChanged();
        this.toast.success('Task added.');
        this.cdr.markForCheck();
        setTimeout(() => this.quickAddInputs?.first?.nativeElement.focus(), 0);
      },
      error: (e: any) => {
        this.savingQuickAdd = false;
        this.toast.error(e?.error?.message || 'Failed to add task.');
        this.cdr.markForCheck();
      }
    });
  }

  expandQuickAddToDrawer(status: TaskStatus): void {
    const prefillTitle = this.quickAddTitle.trim();
    this.cancelQuickAdd();
    this.drawerStatus         = status;
    this.drawerDefaultPrivate = this.auth.isAdmin && this.taskScope === 'private';
    this.editingTask          = null;
    this.drawerPreTitle       = prefillTitle;
    this.drawerOpen           = true;
  }

  // ── Proportional fluid column resizing ─────────────────────────────────────
  private resizeState: { index: number; startX: number; boardW: number; startWeights: number[] } | null = null;

  startResize(event: MouseEvent, index: number): void {
    event.preventDefault();
    const boardW = this.kanbanBoardRef?.nativeElement?.clientWidth || 1200;
    this.resizeState = {
      index,
      startX:       event.clientX,
      boardW,
      startWeights: [...this.colWeights]
    };
    document.body.classList.add('tasks-resizing');
    window.addEventListener('mousemove', this.onResizeMove);
    window.addEventListener('mouseup',   this.onResizeEnd);
  }

  private onResizeMove = (e: MouseEvent) => {
    if (!this.resizeState) return;
    const { index, startX, boardW, startWeights } = this.resizeState;
    const totalWeight = startWeights.reduce((acc, w) => acc + w, 0);
    const deltaWeight = ((e.clientX - startX) / Math.max(400, boardW)) * totalWeight;
    this.colWeights = rebalanceWeights(startWeights, index, deltaWeight, this.MIN_COL_WEIGHT);
    this.cdr.markForCheck();
  };

  private onResizeEnd = () => {
    document.body.classList.remove('tasks-resizing');
    window.removeEventListener('mousemove', this.onResizeMove);
    window.removeEventListener('mouseup',   this.onResizeEnd);
    this.resizeState = null;
    try { localStorage.setItem(LS_WEIGHTS, JSON.stringify(this.colWeights)); } catch { /* noop */ }
  };

  resetColumnWidths(): void {
    this.colWeights = [...DEFAULT_COL_WEIGHTS];
    try { localStorage.removeItem(LS_WEIGHTS); } catch { /* noop */ }
    this.cdr.markForCheck();
    this.toast.info('Column widths reset to balanced.');
  }

  // ── Detail drawer & CRUD ───────────────────────────────────────────────────
  openDrawerForCreate(defaultStatus: TaskStatus = 'TODO', isPrivate = false): void {
    this.editingTask          = null;
    this.drawerStatus         = defaultStatus;
    this.drawerPreTitle       = '';
    this.drawerDefaultPrivate = Boolean(isPrivate) && this.auth.isAdmin;
    this.drawerOpen           = true;
  }

  openDrawerForEdit(task: Task): void {
    this.editingTask          = task;
    this.drawerStatus         = task.status;
    this.drawerPreTitle       = '';
    this.drawerDefaultPrivate = Boolean(task.is_private);
    this.drawerOpen           = true;
    this.cdr.markForCheck();
  }

  closeDrawer(): void {
    this.drawerOpen           = false;
    this.editingTask          = null;
    this.drawerDefaultPrivate = false;
    if (this.route.snapshot.queryParamMap.has('id')) {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { id: null },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    }
  }

  onDrawerSave(ev: { id: number | null; payload: any }): void {
    this.saving = true;
    const isEdit = ev.id !== null;
    const req$ = isEdit
      ? this.api.put<any>(`/tasks/${ev.id}`, ev.payload)
      : this.api.post<any>('/tasks', ev.payload);

    req$.pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const saved: Task = res.data;
        const nextOcc: Task | undefined = res.next_occurrence;
        if (isEdit && saved) {
          this.tasks    = this.tasks.map(t => t.id === saved.id ? saved : t);
          this.allTasks = this.allTasks.map(t => t.id === saved.id ? saved : t);
        } else if (saved) {
          this.tasks    = [saved, ...this.tasks];
          this.allTasks = [saved, ...this.allTasks];
        }
        if (nextOcc) {
          this.tasks    = [nextOcc, ...this.tasks.filter(t => t.id !== nextOcc.id)];
          this.allTasks = [nextOcc, ...this.allTasks.filter(t => t.id !== nextOcc.id)];
        }
        this.recomputeDerivedState();
        this.saving = false;
        this.closeDrawer();
        this.api.notifyNavBadgesChanged();
        if (nextOcc) {
          const nextLabel = nextOcc.due_date ? formatDueLabel(nextOcc) : 'next cycle';
          this.toast.success(`Task completed — next occurrence scheduled (${nextLabel}).`);
        } else {
          this.toast.success(isEdit ? 'Task updated.' : 'Task created.');
        }
        this.cdr.markForCheck();
      },
      error: (e: any) => {
        this.saving = false;
        this.toast.error(e?.error?.message || 'Failed to save task.');
        this.cdr.markForCheck();
      }
    });
  }

  onTaskMutatedFromDrawer(updated: Task): void {
    this.tasks       = this.tasks.map(t => t.id === updated.id ? { ...t, ...updated } : t);
    this.editingTask = this.editingTask?.id === updated.id ? updated : this.editingTask;
    this.recomputeDerivedState();
    this.api.notifyNavBadgesChanged();
    this.cdr.markForCheck();
  }

  async deleteTask(task: Task, event?: MouseEvent): Promise<void> {
    event?.stopPropagation();
    const ok = await this.confirm.confirm(`Delete "${task.title}"? This cannot be undone.`, 'Delete Task');
    if (!ok) return;

    this.api.delete<any>(`/tasks/${task.id}`).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.tasks    = this.tasks.filter(t => t.id !== task.id);
        this.allTasks = this.allTasks.filter(t => t.id !== task.id);
        this.recomputeDerivedState();
        if (this.editingTask?.id === task.id) this.closeDrawer();
        this.api.notifyNavBadgesChanged();
        this.toast.success('Task deleted.');
        this.cdr.markForCheck();
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Failed to delete.')
    });
  }

  duplicateTask(task: Task, event?: MouseEvent): void {
    event?.stopPropagation();
    const keepPriv = Boolean(task.is_private) && this.auth.isAdmin;
    const payload: any = {
      title:               `${task.title} (copy)`,
      description:         task.description,
      interval_type:       task.interval_type,
      repeat_every:        task.repeat_every ?? 1,
      recurrence_end_date: task.recurrence_end_date || null,
      is_private:          keepPriv,
      private_team:        keepPriv ? (task.private_team || null) : null,
      simulator_id:        task.simulator_id ?? null,
      status:              'TODO',
      priority:            task.priority,
      assigned_to:         task.assigned_to ?? task.assignee?.id ?? null,
      due_date:            task.due_date || null,
      estimated_hours:     task.estimated_hours ?? null,
      tags:                task.tags || []
    };

    this.api.post<any>('/tasks', payload).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        if (res.data && this.viewMode !== 'archive') {
          this.tasks    = [res.data, ...this.tasks];
          this.allTasks = [res.data, ...this.allTasks];
          this.recomputeDerivedState();
        }
        this.api.notifyNavBadgesChanged();
        this.toast.success('Task duplicated.');
        this.cdr.markForCheck();
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Failed to duplicate.')
    });
  }

  archiveTask(task: Task, event?: MouseEvent): void {
    event?.stopPropagation();
    this.api.put<any>(`/tasks/${task.id}`, { is_archived: true }).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.tasks    = this.tasks.filter(t => t.id !== task.id);
        this.allTasks = this.allTasks.filter(t => t.id !== task.id);
        this.archivedCount += 1;
        this.recomputeDerivedState();
        if (this.editingTask?.id === task.id) this.closeDrawer();
        this.api.notifyNavBadgesChanged();
        this.toastAction.showUndo(
          `"${task.title}" moved to Archive.`,
          () => this.unarchiveTask(task),
          { type: 'info', title: 'Archived' }
        );
        this.cdr.markForCheck();
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Failed to archive task.')
    });
  }

  unarchiveTask(task: Task, event?: MouseEvent): void {
    event?.stopPropagation();
    this.api.put<any>(`/tasks/${task.id}`, { is_archived: false }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const restored: Task = res?.data;
        if (this.viewMode === 'archive') {
          this.tasks = this.tasks.filter(t => t.id !== task.id);
        }
        if (restored) {
          this.allTasks = [restored, ...this.allTasks.filter(t => t.id !== restored.id)];
        }
        this.archivedCount = Math.max(0, this.archivedCount - 1);
        this.recomputeDerivedState();
        if (this.editingTask?.id === task.id) this.closeDrawer();
        this.api.notifyNavBadgesChanged();
        this.toast.success('Task restored to active board.');
        this.cdr.markForCheck();
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Failed to restore task.')
    });
  }

  async archiveAllDone(): Promise<void> {
    const doneTasks = this.getColumnTasks('DONE');
    if (!doneTasks.length) return;
    const ok = await this.confirm.confirm(
      `Archive all ${doneTasks.length} completed task(s) in the Done column? You can restore them anytime from the Archive tab.`,
      'Archive Done Tasks'
    );
    if (!ok) return;

    this.api.post<any>('/tasks/archive-done', { scope: this.taskScope }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const count = Number(res?.data?.archived || 0);
        this.api.notifyNavBadgesChanged();
        this.toast.success(`Archived ${count} completed task(s).`);
        this.loadTasks();
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Failed to archive completed tasks.')
    });
  }

  async onBulkAction(cmd: BulkTaskCommand): Promise<void> {
    if (cmd.action === 'delete') {
      const ok = await this.confirm.confirm(
        `Delete ${cmd.ids.length} selected task(s)? This cannot be undone.`,
        'Bulk Delete Tasks'
      );
      if (!ok) return;
    }

    this.busyBulk = true;
    this.cdr.markForCheck();

    this.api.patch<any>('/tasks/bulk', cmd).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.busyBulk = false;
        this.api.notifyNavBadgesChanged();
        const verb = cmd.action === 'archive' ? 'Archived' : cmd.action === 'unarchive' ? 'Restored' : 'Updated';
        this.toast.success(`${verb} ${cmd.ids.length} task(s).`);
        this.loadTasks();
      },
      error: (e: any) => {
        this.busyBulk = false;
        this.toast.error(e?.error?.message || 'Bulk action failed.');
        this.cdr.markForCheck();
      }
    });
  }

  // ── Keyboard shortcuts (outside inputs / closed drawer) ────────────────────
  @HostListener('document:keydown', ['$event'])
  onGlobalKeydown(event: KeyboardEvent): void {
    if (this.drawerOpen || this.quickAddStatus || event.ctrlKey || event.metaKey || event.altKey) return;
    const activeEl = document.activeElement as HTMLElement | null;
    const tag = (activeEl?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || activeEl?.isContentEditable) return;

    if (event.key === '/') {
      event.preventDefault();
      this.searchInputRef?.nativeElement.focus();
    } else if ((event.key === 'n' || event.key === 'N') && this.auth.canWrite) {
      event.preventDefault();
      this.openDrawerForCreate();
    }
  }

  // ── Prefs persistence & view helpers ───────────────────────────────────────
  private restorePrefs(): void {
    try {
      const wRaw = localStorage.getItem(LS_WEIGHTS);
      if (wRaw) {
        const arr = JSON.parse(wRaw);
        if (Array.isArray(arr) && arr.length === DEFAULT_COL_WEIGHTS.length) {
          this.colWeights = arr.map((n: any) => Math.max(this.MIN_COL_WEIGHT, Number(n) || 1));
        }
      }
      const d = localStorage.getItem(LS_DENSITY) as Density | null;
      if (d === 'compact' || d === 'comfortable') this.density = d;

      const v = localStorage.getItem(LS_VIEW) as TaskViewMode | null;
      if (v === 'kanban' || v === 'list' || v === 'swimlanes') this.viewMode = v;

      const sw = localStorage.getItem(LS_SWIMLANE) as SwimlaneBy | null;
      if (sw === 'assignee' || sw === 'priority') this.swimlaneBy = sw;

      const s = localStorage.getItem(LS_SORT);
      if (s) {
        const parsed = JSON.parse(s);
        if (parsed?.key) { this.sortKey = parsed.key; this.sortAsc = !!parsed.asc; }
      }
    } catch { /* ignore */ }
  }

  columnLabel(status: TaskStatus): string {
    return this.columns.find(c => c.status === status)?.label ?? status;
  }

  trackById  = (_: number, t: Task) => t.id;
  trackByKey = (_: number, g: SwimlaneGroup) => g.key;

  readonly isOverdue        = isTaskOverdue;
  readonly daysUntilDue     = daysUntilDue;
  readonly dueLabel         = formatDueLabel;
  readonly privateBadgeLabel = formatPrivateBadgeLabel;
  readonly privateTooltip   = formatPrivateTooltip;
  readonly recurrenceBadge  = formatRecurrenceBadge;
  readonly getDoneSubtasks = getDoneSubtasks;
  readonly hoursProgress   = getHoursProgress;
  readonly priorityColor   = getPriorityColor;
  readonly getInitials     = getInitials;
  readonly getAvatarColor  = getAvatarColor;
  readonly userName        = getUserDisplayName;

  ngOnDestroy(): void {
    document.body.classList.remove('tasks-resizing');
    window.removeEventListener('mousemove', this.onResizeMove);
    window.removeEventListener('mouseup',   this.onResizeEnd);
    this.resizeState = null;
    this.destroy$.next();
    this.destroy$.complete();
  }
}
