import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DashboardAlertCounts, DashboardUrgentAlerts } from '../../../core/models/interfaces';
import { getPriorityBadge } from '../dashboard-helpers';
import { HairlineFigureComponent } from '../../../shared/components/hairline-figure/hairline-figure.component';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import { MotionStaggerDirective } from '../../../shared/animations';

export type UrgentFilterTab = 'ALL' | 'MAINT' | 'TASKS' | 'STOCK';

export interface UrgentQueueRow {
  domain: 'MAINT' | 'TASKS' | 'STOCK';
  title: string;
  subtitle: string;
  sku?: string;
  badgeText: string;
  badgeClass: string;
  accentColor: string;
  ctaLabel: string;
  routerLink: string[];
  queryParams: Record<string, any>;
}

@Component({
  selector: 'app-dashboard-urgent-center',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, HairlineFigureComponent, SlidingTabsDirective, MotionStaggerDirective],
  templateUrl: './dashboard-urgent-center.component.html',
  styleUrls: ['./dashboard-urgent-center.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardUrgentCenterComponent {
  @Input() alerts: DashboardUrgentAlerts | null = null;
  @Input() alertCounts: DashboardAlertCounts | null = null;
  @Input() loading = false;

  activeTab: UrgentFilterTab = 'ALL';
  private readonly datePipe = new DatePipe('en-US');

  setTab(tab: UrgentFilterTab): void {
    this.activeTab = tab;
  }

  trackByRow(_: number, row: UrgentQueueRow): string {
    return `${row.domain}:${row.title}:${row.sku || ''}`;
  }

  get maintCount(): number {
    return this.alertCounts?.criticalMaintenance ?? (this.alerts?.criticalMaintenance?.length || 0);
  }

  get tasksCount(): number {
    return this.alertCounts?.overdueTasks ?? (this.alerts?.overdueTasks?.length || 0);
  }

  get stockCount(): number {
    return this.alertCounts?.outOfStock ?? (this.alerts?.outOfStock?.length || 0);
  }

  get totalCount(): number {
    return this.maintCount + this.tasksCount + this.stockCount;
  }

  get visibleRows(): UrgentQueueRow[] {
    const nowMs = Date.now();
    const maintRows: UrgentQueueRow[] = [];
    const taskRows: UrgentQueueRow[] = [];
    const stockRows: UrgentQueueRow[] = [];

    if (this.activeTab === 'ALL' || this.activeTab === 'MAINT') {
      for (const m of this.alerts?.criticalMaintenance || []) {
        const isOverdue = m.status === 'SCHEDULED' && m.scheduled_date && new Date(m.scheduled_date).getTime() < nowMs;
        const schedTxt = m.scheduled_date ? (this.datePipe.transform(m.scheduled_date, 'MMM d') || '') : '';
        const equipLabel = m.simulator
          ? [m.simulator.bay_code || m.simulator.code, m.simulator.name].filter(Boolean).join(' · ')
          : (m.asset?.name || 'Equipment');

        let badgeText: string = m.priority || 'HIGH';
        let badgeClass = getPriorityBadge(m.priority);
        if (m.severity === 'AOG') {
          badgeText = 'CRITICAL';
          badgeClass = 'badge-cancelled';
        } else if (m.status === 'FAILED') {
          badgeText = 'FAILED';
          badgeClass = 'badge-cancelled';
        } else if (isOverdue) {
          badgeText = 'OVERDUE';
          badgeClass = 'badge-cancelled';
        }

        maintRows.push({
          domain: 'MAINT',
          title: m.title,
          subtitle: `Work Order · ${equipLabel}${schedTxt ? ' · ' + schedTxt : ''}`,
          badgeText,
          badgeClass,
          accentColor: '#D97706',
          ctaLabel: 'Inspect',
          routerLink: ['/maintenance'],
          queryParams: { tab: 'work-orders', recordId: m.id }
        });
      }
    }

    if (this.activeTab === 'ALL' || this.activeTab === 'TASKS') {
      for (const t of this.alerts?.overdueTasks || []) {
        const dueTxt = t.due_date ? (this.datePipe.transform(t.due_date, 'MMM d') || 'No date') : 'No date';
        const isOverdue = Boolean(t.due_date && new Date(t.due_date).getTime() < nowMs);
        const assigneeName = t.assignee ? `${t.assignee.first_name || ''} ${t.assignee.last_name || ''}`.trim() : 'Unassigned';
        taskRows.push({
          domain: 'TASKS',
          title: t.title,
          subtitle: `Task · ${assigneeName} · Due ${dueTxt}`,
          badgeText: isOverdue ? 'OVERDUE' : (t.priority || 'CRITICAL'),
          badgeClass: isOverdue ? 'badge-cancelled' : getPriorityBadge(t.priority),
          accentColor: '#2563EB',
          ctaLabel: 'Inspect',
          routerLink: ['/tasks'],
          queryParams: { id: t.id }
        });
      }
    }

    if (this.activeTab === 'ALL' || this.activeTab === 'STOCK') {
      for (const item of this.alerts?.outOfStock || []) {
        stockRows.push({
          domain: 'STOCK',
          title: item.name,
          subtitle: `Depleted · Reorder point ${item.reorder_point} ${item.unit || 'pcs'}`,
          sku: item.sku,
          badgeText: 'DEPLETED',
          badgeClass: 'badge-cancelled',
          accentColor: '#DC2626',
          ctaLabel: 'Restock',
          routerLink: ['/warehouse'],
          queryParams: { tab: 'reorder', search: item.sku }
        });
      }
    }

    if (this.activeTab !== 'ALL') {
      return [...maintRows, ...taskRows, ...stockRows].slice(0, 8);
    }

    // Interleave domains round-robin so Tasks and Stock are never starved by Maintenance alerts
    const mixed: UrgentQueueRow[] = [];
    const maxLen = Math.max(maintRows.length, taskRows.length, stockRows.length);
    for (let i = 0; i < maxLen && mixed.length < 9; i += 1) {
      if (i < maintRows.length && mixed.length < 9) mixed.push(maintRows[i]);
      if (i < taskRows.length && mixed.length < 9) mixed.push(taskRows[i]);
      if (i < stockRows.length && mixed.length < 9) mixed.push(stockRows[i]);
    }
    return mixed;
  }
}
