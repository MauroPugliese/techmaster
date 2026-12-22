import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DashboardTestShiftItem, MaintenanceRecord, StockMovement, Task } from '../../../core/models/interfaces';
import {
  formatEnumLabel,
  formatRelativeTime,
  getMaintenanceStatusBadge,
  getMovementBadge,
  getMovementIcon,
  getTaskStatusBadge
} from '../dashboard-helpers';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import { MotionStaggerDirective } from '../../../shared/animations';

export type ActivityTab = 'ALL' | 'SHIFTS' | 'MAINT' | 'TASKS' | 'STOCK';

export interface ActivityFeedRow {
  title: string;
  subtitle: string;
  icon: string;
  color: string;
  timestamp: string | Date;
  relativeTime: string;
  statusText: string;
  badgeClass: string;
  routerLink: string[];
  queryParams: Record<string, any>;
}

@Component({
  selector: 'app-dashboard-activity-panel',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, SlidingTabsDirective, MotionStaggerDirective],
  templateUrl: './dashboard-activity-panel.component.html',
  styleUrls: ['./dashboard-activity-panel.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardActivityPanelComponent {
  @Input() recentTestShifts: DashboardTestShiftItem[] = [];
  @Input() recentMaintenance: MaintenanceRecord[] = [];
  @Input() recentTasks: Task[] = [];
  @Input() recentMovements: StockMovement[] = [];
  @Input() loading = false;

  activeTab: ActivityTab = 'ALL';

  setTab(tab: ActivityTab): void {
    this.activeTab = tab;
  }

  trackByFeed(_: number, item: ActivityFeedRow): string {
    return `${item.title}:${item.timestamp}:${item.statusText}`;
  }

  get feedItems(): ActivityFeedRow[] {
    const items: ActivityFeedRow[] = [];
    const now = new Date();

    if (this.activeTab === 'ALL' || this.activeTab === 'SHIFTS') {
      for (const sh of this.recentTestShifts) {
        const ts = sh.updated_at || (sh.log_date ? `${sh.log_date}T12:00:00Z` : now.toISOString());
        const timeInfo = sh.usage_status === 'IN_USE'
          ? `${sh.start_time}–${sh.end_time} (${sh.actual_hours}h)`
          : (sh.usage_status === 'NA' ? 'Not Available' : 'Ready');
        items.push({
          title: `${sh.bay_code || sh.simulator_code} · ${sh.shift_name}`,
          subtitle: `${timeInfo}${sh.mission_name ? ' · ' + sh.mission_name : ''}`,
          icon: 'schedule',
          color: sh.usage_status === 'IN_USE' ? '#0288D1' : (sh.usage_status === 'NA' ? '#DC2626' : '#16A34A'),
          timestamp: ts,
          relativeTime: formatRelativeTime(ts, now),
          statusText: sh.usage_status === 'IN_USE' ? 'IN USE' : sh.usage_status,
          badgeClass: sh.usage_status === 'IN_USE' ? 'badge-in-progress' : (sh.usage_status === 'NA' ? 'badge-cancelled' : 'badge-completed'),
          routerLink: ['/operations'],
          queryParams: { simulatorId: sh.simulator_id }
        });
      }
    }

    if (this.activeTab === 'ALL' || this.activeTab === 'MAINT') {
      for (const m of this.recentMaintenance) {
        items.push({
          title: m.title,
          subtitle: `${m.asset?.name || 'Equipment'} · ${formatEnumLabel(m.type)}`,
          icon: 'build_circle',
          color: '#D97706',
          timestamp: m.created_at || m.scheduled_date,
          relativeTime: formatRelativeTime(m.created_at || m.scheduled_date, now),
          statusText: formatEnumLabel(m.status),
          badgeClass: getMaintenanceStatusBadge(m.status),
          routerLink: ['/maintenance'],
          queryParams: { search: m.title }
        });
      }
    }

    if (this.activeTab === 'ALL' || this.activeTab === 'TASKS') {
      for (const t of this.recentTasks) {
        const assigneeName = t.assignee
          ? `${t.assignee.first_name || ''} ${t.assignee.last_name || ''}`.trim()
          : 'Unassigned';
        items.push({
          title: t.title,
          subtitle: `${assigneeName} · ${formatEnumLabel(t.interval_type)}`,
          icon: 'task_alt',
          color: '#2563EB',
          timestamp: t.created_at,
          relativeTime: formatRelativeTime(t.created_at, now),
          statusText: formatEnumLabel(t.status),
          badgeClass: getTaskStatusBadge(t.status),
          routerLink: ['/tasks'],
          queryParams: { id: t.id }
        });
      }
    }

    if (this.activeTab === 'ALL' || this.activeTab === 'STOCK') {
      for (const mv of this.recentMovements) {
        const sign = mv.type === 'IN' || mv.type === 'RETURN' ? '+' : (mv.type === 'ADJUSTMENT' ? '' : '-');
        const actor = mv.user?.first_name || 'Staff';
        items.push({
          title: `${mv.item?.name || 'Inventory item'} (${sign}${mv.quantity} ${mv.item?.unit || 'pcs'})`,
          subtitle: `${mv.reason || 'Warehouse move'} · by ${actor}`,
          icon: getMovementIcon(mv.type),
          color: '#059669',
          timestamp: mv.movement_date,
          relativeTime: formatRelativeTime(mv.movement_date, now),
          statusText: mv.type,
          badgeClass: getMovementBadge(mv.type),
          routerLink: ['/warehouse'],
          queryParams: { tab: 'movements', search: mv.item?.sku || '' }
        });
      }
    }

    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 12);
  }
}
