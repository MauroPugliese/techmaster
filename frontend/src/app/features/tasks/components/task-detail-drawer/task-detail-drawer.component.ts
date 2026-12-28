// =============================================================================
// task-detail-drawer.component.ts — 2-Column Task Detail, Subtasks & @Mentions
// =============================================================================
import { Component, Input, Output, EventEmitter, OnChanges, SimpleChanges, OnDestroy,
  ChangeDetectionStrategy, ChangeDetectorRef, ViewChild, ElementRef, HostListener
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { ApiService, AuthService, ConfirmService, ToastService, UiCustomizationService, UiSectionPreferences } from '../../../../core/services/services';
import {
  IntervalType, Priority, Simulator, Task, TaskAssignee, TaskComment, TaskStatus, User
} from '../../../../core/models/interfaces';
import { DateTimePickerComponent } from '../../../../shared/components/datetime-picker/datetime-picker.component';
import { DropdownComponent, DropdownOptionComponent } from '../../../../shared/components/dropdown/dropdown.component';
import { hasBlockingTopOverlay } from '../../../../shared/utils/overlay-stack.util';
import { captureFocus, restoreFocus } from '../../../../shared/utils/focus-restore.util';
import { drawerSlideAnimation, overlayBackdropAnimation } from '../../../../shared/animations/smart-animations';
import {
  CommentSegment,
  HoursProgress,
  PRIVATE_ROLE_TEAMS,
  formatPrivateTeamLabel,
  formatRelativeTime,
  getAvatarColor,
  getDoneSubtasks,
  getHoursProgress,
  getInitials,
  getPriorityBadge,
  getUserDisplayName,
  parseCommentSegments
} from '../../task-helpers';

@Component({
    selector: 'app-task-detail-drawer',
    imports: [
        CommonModule,
        FormsModule,
        A11yModule,
        DateTimePickerComponent,
        DropdownComponent,
        DropdownOptionComponent
    ],
    templateUrl: './task-detail-drawer.component.html',
    styleUrls: ['./task-detail-drawer.component.scss'],
    animations: [overlayBackdropAnimation, drawerSlideAnimation],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class TaskDetailDrawerComponent implements OnChanges, OnDestroy {
  @Input() open = false;
  @Input() task: Task | null = null;
  @Input() defaultStatus: TaskStatus = 'TODO';
  @Input() defaultInterval: IntervalType = 'ONCE';
  @Input() defaultTitle = '';
  @Input() defaultPrivate = false;
  @Input() assignees: TaskAssignee[] = [];
  @Input() simulators: Simulator[] = [];
  @Input() allTasks: Task[] = [];
  @Input() currentUser: User | null = null;
  @Input() uiPrefs: UiSectionPreferences | null = null;
  @Input() saving = false;

  @Output() close        = new EventEmitter<void>();
  @Output() save         = new EventEmitter<{ id: number | null; payload: any }>();
  @Output() archiveTask  = new EventEmitter<Task>();
  @Output() unarchiveTask = new EventEmitter<Task>();
  @Output() deleteTask   = new EventEmitter<Task>();
  @Output() taskMutated  = new EventEmitter<Task>();

  @ViewChild('commentBox') commentBoxRef?: ElementRef<HTMLTextAreaElement>;

  private destroy$ = new Subject<void>();
  private initialFormSnapshot = '';
  private lastFocused: HTMLElement | null = null;

  form: any = this.createEmptyForm();
  privateAudience: 'self' | 'person' | 'team' = 'self';
  customTeams: string[] = [];
  tagsList: string[] = [];
  tagDraft = '';

  subtasksList: Task[] = [];
  newSubtaskTitle = '';
  addingSubtask = false;

  comments: TaskComment[] = [];
  loadingComments = false;
  commentText = '';
  postingComment = false;

  // @mention autocomplete state
  mentionQuery: string | null = null;
  mentionStartIndex = -1;
  mentionCandidates: TaskAssignee[] = [];
  mentionIndex = 0;

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private toast: ToastService,
    private confirm: ConfirmService,
    private uiCustomization: UiCustomizationService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    const openedNow = !!changes['open']?.currentValue && !changes['open']?.previousValue;
    const closedNow = !changes['open']?.currentValue && !!changes['open']?.previousValue;
    const prevTaskId = changes['task']?.previousValue?.id ?? null;
    const nextTaskId = changes['task']?.currentValue?.id ?? null;
    const switchedTask = this.open && !!changes['task'] && prevTaskId !== nextTaskId;

    if (openedNow) {
      this.lastFocused = captureFocus();
    }
    if (closedNow) {
      const prev = this.lastFocused;
      this.lastFocused = null;
      restoreFocus(prev);
      return;
    }

    if (openedNow || switchedTask || (this.open && !this.task && (changes['defaultStatus'] || changes['defaultTitle'] || changes['defaultPrivate']))) {
      this.syncFormFromInput();
    }
  }

  get isDirty(): boolean {
    if (!this.open || !this.initialFormSnapshot) return false;
    return this.buildFormSnapshot() !== this.initialFormSnapshot;
  }

  private buildFormSnapshot(): string {
    return JSON.stringify({
      title: this.form.title || '',
      description: this.form.description || '',
      interval_type: this.form.interval_type,
      repeat_every: this.form.repeat_every,
      recurrence_end_date: this.form.recurrence_end_date ? new Date(this.form.recurrence_end_date).toISOString() : null,
      is_private: Boolean(this.form.is_private),
      private_team: this.form.private_team || null,
      privateAudience: this.privateAudience,
      status: this.form.status,
      priority: this.form.priority,
      simulator_id: this.form.simulator_id,
      assigned_to: this.form.assigned_to,
      estimated_hours: this.form.estimated_hours,
      actual_hours: this.form.actual_hours,
      due_date: this.form.due_date ? new Date(this.form.due_date).toISOString() : null,
      parent_id: this.form.parent_id,
      tags: this.tagsList
    });
  }

  async requestClose(): Promise<void> {
    if (this.isDirty) {
      const discard = await this.confirm.confirm(
        'Discard unsaved task changes?',
        'Unsaved Changes',
        false,
        { confirmLabel: 'Discard', confirmIcon: 'undo' }
      );
      if (!discard) return;
    }
    this.close.emit();
  }

  @HostListener('document:keydown', ['$event'])
  onSaveShortcut(event: KeyboardEvent): void {
    if (!this.open || hasBlockingTopOverlay()) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.submitForm();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEsc(event: Event): void {
    if (!this.open) return;
    if (hasBlockingTopOverlay()) {
      return;
    }
    if (this.mentionCandidates.length) {
      event.stopPropagation();
      this.clearMentions();
      return;
    }
    this.requestClose();
  }

  get parentTaskOptions(): Task[] {
    const currentId = this.task?.id;
    const isPriv = Boolean(this.form.is_private);
    return this.allTasks.filter(t => t.id !== currentId && Boolean(t.is_private) === isPriv);
  }

  get teamOptions(): Array<{ value: string; label: string }> {
    const seen = new Set<string>();
    const items: Array<{ value: string; label: string }> = [];
    const depts = new Set<string>();
    for (const u of this.assignees) {
      const d = String(u.department || '').trim();
      if (d) depts.add(d);
    }
    for (const c of this.customTeams) {
      const d = String(c || '').trim();
      if (d) depts.add(d);
    }
    const cur = String(this.form?.private_team || '').trim();
    if (cur && !cur.toLowerCase().startsWith('role:')) {
      depts.add(cur);
    }
    for (const d of Array.from(depts).sort((a, b) => a.localeCompare(b))) {
      const key = d.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        items.push({ value: d, label: `${d} (Department)` });
      }
    }
    for (const r of PRIVATE_ROLE_TEAMS) {
      items.push(r);
    }
    return items;
  }

  get privateSummaryText(): string {
    if (!this.form.is_private) {
      return 'Shared with team across Task Manager & Dashboard.';
    }
    if (this.privateAudience === 'team') {
      const lbl = formatPrivateTeamLabel(this.form.private_team);
      return lbl
        ? `Visible only to "${lbl}" members and Administrators.`
        : 'Choose a team or department — visible only to that team and Administrators.';
    }
    if (this.privateAudience === 'person') {
      const target = this.assignees.find(u => u.id === Number(this.form.assigned_to));
      return target
        ? `Private for ${getUserDisplayName(target)} and Administrators.`
        : 'Select the teammate who will see this private task alongside Administrators.';
    }
    return 'Visible only to you and Administrators.';
  }

  get repeatUnitLabel(): string {
    switch (this.form.interval_type) {
      case 'DAILY':   return Number(this.form.repeat_every) === 1 ? 'day' : 'days';
      case 'WEEKLY':  return Number(this.form.repeat_every) === 1 ? 'week' : 'weeks';
      case 'MONTHLY': return Number(this.form.repeat_every) === 1 ? 'month' : 'months';
      case 'YEARLY':  return Number(this.form.repeat_every) === 1 ? 'year' : 'years';
      default:        return '';
    }
  }

  get formHoursProgress(): HoursProgress {
    return getHoursProgress({
      estimated_hours: this.form.estimated_hours,
      actual_hours: this.form.actual_hours
    });
  }

  get doneSubtasksCount(): number {
    return this.subtasksList.filter(s => s.status === 'DONE').length;
  }

  private syncFormFromInput(): void {
    this.clearMentions();
    this.tagDraft = '';
    this.newSubtaskTitle = '';
    this.commentText = '';

    if (this.task) {
      const isPriv = Boolean(this.task.is_private);
      const teamVal = this.task.private_team || null;
      const assigneeVal = this.task.assigned_to ?? this.task.assignee?.id ?? null;
      this.form = {
        title:               this.task.title || '',
        description:         this.task.description || '',
        interval_type:       this.task.interval_type || 'ONCE',
        repeat_every:        this.task.repeat_every || 1,
        recurrence_end_date: this.task.recurrence_end_date ? new Date(this.task.recurrence_end_date) : null,
        is_private:          isPriv,
        private_team:        teamVal,
        status:              this.task.status || 'TODO',
        priority:            this.task.priority || 'MEDIUM',
        simulator_id:        this.task.simulator_id ?? this.task.simulator?.id ?? null,
        assigned_to:         assigneeVal,
        estimated_hours:     this.task.estimated_hours ?? null,
        actual_hours:        this.task.actual_hours ?? null,
        due_date:            this.task.due_date ? new Date(this.task.due_date) : null,
        parent_id:           this.task.parent_id ?? null
      };
      if (isPriv) {
        if (teamVal) {
          this.privateAudience = 'team';
        } else if (assigneeVal && Number(assigneeVal) !== Number(this.currentUser?.id)) {
          this.privateAudience = 'person';
        } else {
          this.privateAudience = 'self';
        }
      } else {
        this.privateAudience = 'self';
      }
      this.tagsList     = [...(this.task.tags || [])];
      this.subtasksList = [...(this.task.subtasks || [])];
      this.loadComments(this.task.id);
    } else {
      this.form = this.createEmptyForm();
      this.privateAudience = 'self';
      this.tagsList     = [];
      this.subtasksList = [];
      this.comments     = [];
    }
    this.initialFormSnapshot = this.buildFormSnapshot();
    this.cdr.markForCheck();
  }

  private createEmptyForm(): any {
    const isPriv = Boolean(this.defaultPrivate) && this.auth.isAdmin;
    return {
      title:               this.defaultTitle || '',
      description:         '',
      interval_type:       this.defaultInterval || 'ONCE',
      repeat_every:        1,
      recurrence_end_date: null,
      is_private:          isPriv,
      private_team:        null,
      status:              this.defaultStatus || 'TODO',
      priority:            'MEDIUM' as Priority,
      simulator_id:        null,
      assigned_to:         isPriv ? (this.currentUser?.id ?? null) : null,
      estimated_hours:     null,
      actual_hours:        null,
      due_date:            null,
      parent_id:           null
    };
  }

  togglePrivateMode(isPriv: boolean): void {
    if (!this.auth.isAdmin) return;
    if (!isPriv) {
      this.privateAudience = 'self';
      this.form = {
        ...this.form,
        is_private: false,
        private_team: null,
        parent_id: null
      };
      return;
    }
    const existingAssignee = this.form.assigned_to;
    const isOtherPerson = existingAssignee && Number(existingAssignee) !== Number(this.currentUser?.id);
    this.privateAudience = isOtherPerson ? 'person' : 'self';
    this.form = {
      ...this.form,
      is_private: true,
      private_team: null,
      assigned_to: isOtherPerson ? existingAssignee : (this.currentUser?.id ?? null),
      parent_id: null
    };
  }

  setPrivateAudience(audience: 'self' | 'person' | 'team'): void {
    if (!this.auth.isAdmin) return;
    this.privateAudience = audience;
    if (audience === 'self') {
      this.form = {
        ...this.form,
        private_team: null,
        assigned_to: this.currentUser?.id ?? null
      };
    } else if (audience === 'person') {
      const keepAssignee = this.form.assigned_to && Number(this.form.assigned_to) !== Number(this.currentUser?.id);
      this.form = {
        ...this.form,
        private_team: null,
        assigned_to: keepAssignee ? this.form.assigned_to : null
      };
    } else {
      const defaultTeam = this.form.private_team || this.teamOptions[0]?.value || '';
      this.form = {
        ...this.form,
        private_team: defaultTeam || null,
        assigned_to: null
      };
    }
  }

  quickCreatePrivateTeam(rawName: string): void {
    const clean = rawName.trim().slice(0, 100);
    if (!clean) return;
    if (!this.customTeams.includes(clean)) {
      this.customTeams = [...this.customTeams, clean];
    }
    this.form = { ...this.form, private_team: clean };
    this.cdr.markForCheck();
  }

  assignToMe(): void {
    if (!this.currentUser?.id) return;
    this.form = { ...this.form, assigned_to: this.currentUser.id };
  }

  quickCreateParentTask(rawTitle: string): void {
    const title = rawTitle.trim();
    if (!title) return;
    this.api.post<any>('/tasks', {
      title,
      interval_type: 'ONCE',
      status: 'TODO',
      priority: 'MEDIUM'
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const created: Task = res?.data;
        if (created) {
          this.allTasks = [created, ...this.allTasks];
          this.form = { ...this.form, parent_id: created.id };
          this.toast.success(`Parent task "${created.title}" created.`);
          this.cdr.markForCheck();
        }
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Unable to create parent task.')
    });
  }

  quickCreateSimulator(rawLabel: string): void {
    const label = rawLabel.trim();
    if (!label) return;
    const cleanCode = label.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 16) || `SIM-${Date.now().toString().slice(-4)}`;
    this.api.post<any>('/simulators', {
      code: cleanCode,
      name: label,
      bay_code: cleanCode.slice(0, 12),
      station_kind: 'FFS_BAY',
      status: 'READY'
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const created: Simulator = res?.data;
        if (created) {
          this.simulators = [...this.simulators, created];
          this.form = { ...this.form, simulator_id: created.id };
          this.toast.success(`Simulator "${created.name}" created.`);
          this.cdr.markForCheck();
        }
      },
      error: (e: any) => this.toast.error(e?.error?.message || 'Unable to create simulator bay.')
    });
  }

  onBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('drawer-backdrop')) {
      this.requestClose();
    }
  }

  submitForm(): void {
    if (this.showFormField('title') && !String(this.form.title || '').trim()) return;
    this.commitTagDraft();

    const isPrivAdmin = this.auth.isAdmin && Boolean(this.form.is_private);
    if (isPrivAdmin && this.privateAudience === 'person' && !this.form.assigned_to) {
      this.toast.warning('Select the person for this private task.');
      return;
    }
    if (isPrivAdmin && this.privateAudience === 'team' && !String(this.form.private_team || '').trim()) {
      this.toast.warning('Select a team for this private task.');
      return;
    }

    let resolvedAssignee = this.form.assigned_to || null;
    if (isPrivAdmin && this.privateAudience === 'self') {
      resolvedAssignee = this.currentUser?.id ?? null;
    }

    const repeatEvery = Math.min(365, Math.max(1, Math.trunc(Number(this.form.repeat_every) || 1)));
    const payload: any = {
      title:               String(this.form.title || '').trim(),
      description:         this.form.description ? String(this.form.description).trim() : null,
      interval_type:       this.form.interval_type,
      repeat_every:        this.form.interval_type === 'ONCE' ? 1 : repeatEvery,
      recurrence_end_date: this.form.interval_type === 'ONCE' ? null : (this.form.recurrence_end_date || null),
      status:              this.form.status,
      priority:            this.form.priority,
      simulator_id:        this.form.simulator_id ? Number(this.form.simulator_id) : null,
      assigned_to:         resolvedAssignee,
      estimated_hours:     this.form.estimated_hours === '' ? null : this.form.estimated_hours,
      actual_hours:        this.form.actual_hours === '' ? null : this.form.actual_hours,
      due_date:            this.form.due_date || null,
      parent_id:           this.form.parent_id || null,
      tags:                [...this.tagsList]
    };

    if (this.auth.isAdmin) {
      payload.is_private = isPrivAdmin;
      payload.private_team = (isPrivAdmin && this.privateAudience === 'team')
        ? (String(this.form.private_team || '').trim() || null)
        : null;
    }

    this.initialFormSnapshot = this.buildFormSnapshot();
    this.save.emit({ id: this.task ? this.task.id : null, payload });
  }

  // ── Tags editor ────────────────────────────────────────────────────────────
  onTagKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.commitTagDraft();
    } else if (event.key === 'Backspace' && !this.tagDraft && this.tagsList.length) {
      this.tagsList = this.tagsList.slice(0, -1);
    }
  }

  commitTagDraft(): void {
    const clean = this.tagDraft.replace(/,/g, '').trim().slice(0, 40);
    this.tagDraft = '';
    if (!clean) return;
    if (!this.tagsList.includes(clean) && this.tagsList.length < 20) {
      this.tagsList = [...this.tagsList, clean];
    }
  }

  removeTag(index: number): void {
    this.tagsList = this.tagsList.filter((_, i) => i !== index);
  }

  // ── Interactive subtasks ───────────────────────────────────────────────────
  addSubtask(): void {
    if (!this.task || this.addingSubtask) return;
    const title = this.newSubtaskTitle.trim();
    if (!title) return;

    this.addingSubtask = true;
    this.cdr.markForCheck();

    this.api.post<any>('/tasks', {
      title,
      parent_id:     this.task.id,
      is_private:    Boolean(this.task.is_private),
      interval_type: 'ONCE',
      status:        'TODO',
      priority:      'MEDIUM'
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const created: Task = res.data;
        this.subtasksList = [...this.subtasksList, created];
        this.newSubtaskTitle = '';
        this.addingSubtask = false;
        this.emitMutatedTask();
        this.cdr.markForCheck();
      },
      error: (e: any) => {
        this.addingSubtask = false;
        this.toast.error(e?.error?.message || 'Failed to add subtask.');
        this.cdr.markForCheck();
      }
    });
  }

  toggleSubtask(sub: Task): void {
    if (!this.task) return;
    const prevStatus = sub.status;
    const nextStatus: TaskStatus = sub.status === 'DONE' ? 'TODO' : 'DONE';

    this.subtasksList = this.subtasksList.map(s =>
      s.id === sub.id ? { ...s, status: nextStatus } : s
    );
    this.emitMutatedTask();

    this.api.put<any>(`/tasks/${sub.id}`, { status: nextStatus })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        error: (e: any) => {
          this.subtasksList = this.subtasksList.map(s =>
            s.id === sub.id ? { ...s, status: prevStatus } : s
          );
          this.emitMutatedTask();
          this.toast.error(e?.error?.message || 'Failed to update subtask.');
          this.cdr.markForCheck();
        }
      });
  }

  deleteSubtask(sub: Task): void {
    if (!this.task) return;
    const prev = this.subtasksList;
    this.subtasksList = this.subtasksList.filter(s => s.id !== sub.id);
    this.emitMutatedTask();

    this.api.delete<any>(`/tasks/${sub.id}`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        error: (e: any) => {
          this.subtasksList = prev;
          this.emitMutatedTask();
          this.toast.error(e?.error?.message || 'Failed to delete subtask.');
          this.cdr.markForCheck();
        }
      });
  }

  // ── Comments & @mentions ───────────────────────────────────────────────────
  private loadComments(taskId: number): void {
    this.loadingComments = true;
    this.api.get<any>(`/tasks/${taskId}/comments`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          if (this.task?.id === taskId) {
            this.comments = res.data || [];
            this.loadingComments = false;
            this.cdr.markForCheck();
          }
        },
        error: () => {
          this.loadingComments = false;
          this.cdr.markForCheck();
        }
      });
  }

  onCommentInput(event: Event): void {
    if (this.task?.is_private && !this.task.assigned_to && !this.task.private_team) {
      this.clearMentions();
      return;
    }
    const el = event.target as HTMLTextAreaElement;
    const caret = el.selectionStart ?? this.commentText.length;
    const beforeCaret = this.commentText.slice(0, caret);
    const match = /(?:^|[\s([{"'])@([a-zA-Z0-9_.-]*)$/.exec(beforeCaret);

    if (!match) {
      this.clearMentions();
      return;
    }

    const query = match[1].toLowerCase();
    this.mentionQuery = query;
    this.mentionStartIndex = caret - match[1].length - 1;
    this.mentionCandidates = this.assignees
      .filter(u =>
        u.username.toLowerCase().includes(query) ||
        `${u.first_name} ${u.last_name}`.toLowerCase().includes(query)
      )
      .slice(0, 6);
    this.mentionIndex = 0;
  }

  onCommentKeydown(event: KeyboardEvent): void {
    if (this.mentionCandidates.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        this.mentionIndex = (this.mentionIndex + 1) % this.mentionCandidates.length;
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        this.mentionIndex = (this.mentionIndex - 1 + this.mentionCandidates.length) % this.mentionCandidates.length;
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        this.insertMention(this.mentionCandidates[this.mentionIndex]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.clearMentions();
        return;
      }
    }

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      this.postComment();
    }
  }

  insertMention(user: TaskAssignee): void {
    if (!user) return;
    const el = this.commentBoxRef?.nativeElement;
    const caret = el?.selectionStart ?? this.commentText.length;
    const start = this.mentionStartIndex >= 0 ? this.mentionStartIndex : caret;
    const prefix = this.commentText.slice(0, start);
    const suffix = this.commentText.slice(caret);
    const inserted = `@${user.username} `;

    this.commentText = prefix + inserted + suffix;
    this.clearMentions();
    this.cdr.markForCheck();

    setTimeout(() => {
      if (!el) return;
      const nextPos = prefix.length + inserted.length;
      el.focus();
      el.setSelectionRange(nextPos, nextPos);
    }, 0);
  }

  postComment(): void {
    if (!this.task || this.postingComment) return;
    const content = this.commentText.trim();
    if (!content) return;

    this.postingComment = true;
    this.clearMentions();
    this.cdr.markForCheck();

    this.api.post<any>(`/tasks/${this.task.id}/comments`, { content })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          this.comments = [...this.comments, res.data];
          this.commentText = '';
          this.postingComment = false;
          this.emitMutatedTask();
          this.cdr.markForCheck();
        },
        error: (e: any) => {
          this.postingComment = false;
          this.toast.error(e?.error?.message || 'Failed to post comment.');
          this.cdr.markForCheck();
        }
      });
  }

  canDeleteComment(c: TaskComment): boolean {
    if (!this.currentUser) return false;
    const role = this.currentUser.role?.name;
    return c.user_id === this.currentUser.id || role === 'admin' || role === 'manager';
  }

  removeComment(comment: TaskComment): void {
    if (!this.task) return;
    const prev = this.comments;
    this.comments = this.comments.filter(c => c.id !== comment.id);
    this.emitMutatedTask();

    this.api.delete<any>(`/tasks/${this.task.id}/comments/${comment.id}`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        error: (e: any) => {
          this.comments = prev;
          this.emitMutatedTask();
          this.toast.error(e?.error?.message || 'Failed to delete comment.');
          this.cdr.markForCheck();
        }
      });
  }

  private clearMentions(): void {
    this.mentionQuery = null;
    this.mentionStartIndex = -1;
    this.mentionCandidates = [];
    this.mentionIndex = 0;
  }

  private emitMutatedTask(): void {
    if (!this.task) return;
    this.taskMutated.emit({
      ...this.task,
      subtasks: [...this.subtasksList],
      comments_count: this.comments.length
    });
  }

  commentSegments(text: string): CommentSegment[] {
    return parseCommentSegments(text);
  }

  showFormField(fieldKey: string): boolean {
    return this.uiCustomization.isVisible(this.uiPrefs, 'form', fieldKey, true);
  }

  fieldLabel(scope: 'table' | 'form', fieldKey: string, fallback: string): string {
    return this.uiCustomization.getLabel(this.uiPrefs, scope, fieldKey, fallback);
  }

  readonly initials          = getInitials;
  readonly avatarColor       = getAvatarColor;
  readonly userName          = getUserDisplayName;
  readonly priorityBadge     = getPriorityBadge;
  readonly doneSubtasks      = getDoneSubtasks;
  readonly relativeTime      = formatRelativeTime;
  readonly privateTeamLabel  = formatPrivateTeamLabel;

  trackById = (_: number, item: { id: number }) => item.id;

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
}
