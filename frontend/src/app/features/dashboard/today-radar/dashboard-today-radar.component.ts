import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DashboardPlannedDueItem, DashboardTestShiftItem, DashboardTodaySchedule, MaintenanceRecord } from '../../../core/models/interfaces';
import { SHIFT_USAGE_STATUS_META } from '../../simulators/simulator-helpers';
import {
  formatEnumLabel,
  getMaintenanceStatusBadge,
  getPriorityBadge
} from '../dashboard-helpers';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import { MotionStaggerDirective } from '../../../shared/animations';

export type RadarTab = 'shifts' | 'planned' | 'workorders';

@Component({
  selector: 'app-dashboard-today-radar',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, SlidingTabsDirective, MotionStaggerDirective],
  templateUrl: './dashboard-today-radar.component.html',
  styleUrls: ['./dashboard-today-radar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardTodayRadarComponent {
  @Input() todaySchedule: DashboardTodaySchedule | null = null;
  @Input() loading = false;

  activeTab: RadarTab = 'shifts';

  setTab(tab: RadarTab): void {
    this.activeTab = tab;
  }

  trackByShift(_: number, sh: DashboardTestShiftItem): string | number {
    return `${sh.simulator_id}:${sh.shift_name}:${sh.log_date || ''}`;
  }

  trackByPlanned(_: number, occ: DashboardPlannedDueItem): string | number {
    return `${occ.task}:${occ.operationDateStart || ''}:${occ.reference || ''}`;
  }

  trackByWo(_: number, m: MaintenanceRecord): number {
    return m.id;
  }

  get testShifts(): DashboardTestShiftItem[] {
    return this.todaySchedule?.testShifts || [];
  }

  get plannedItems(): DashboardPlannedDueItem[] {
    return this.todaySchedule?.plannedDue?.items || [];
  }

  get workOrders(): MaintenanceRecord[] {
    return this.todaySchedule?.upcomingWorkOrders || [];
  }

  get plannedTodaySummary(): string {
    const p = this.todaySchedule?.plannedDue;
    if (!p) return '0 due';
    return `${p.todayDone}/${p.todayTotal} done today · ${p.pendingNext7d} pending 7d`;
  }

  isWorkOrderOverdue(record: MaintenanceRecord): boolean {
    if (record.status !== 'SCHEDULED' || !record.scheduled_date) return false;
    return new Date(record.scheduled_date).getTime() < Date.now();
  }

  shiftUsageMeta(status?: string) {
    if (status === 'IN_USE') return SHIFT_USAGE_STATUS_META.IN_USE;
    if (status === 'NA') return SHIFT_USAGE_STATUS_META.NA;
    return SHIFT_USAGE_STATUS_META.READY;
  }

  maintBadge(status: string): string {
    return getMaintenanceStatusBadge(status);
  }

  priorityBadge(priority: string): string {
    return getPriorityBadge(priority);
  }

  label(val?: string | null): string {
    return formatEnumLabel(val);
  }
}
