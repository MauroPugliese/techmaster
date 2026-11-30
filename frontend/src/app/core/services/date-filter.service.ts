import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { DateRange } from '../models/interfaces';

@Injectable({ providedIn: 'root' })
export class DateFilterService {
  private rangeSubject = new BehaviorSubject<DateRange>({ from: null, to: null });
  private routeEnabled = true;
  range$ = this.rangeSubject.asObservable();

  get currentRange(): DateRange { return this.rangeSubject.value; }

  get effectiveRange(): DateRange {
    return this.routeEnabled ? this.rangeSubject.value : { from: null, to: null };
  }

  setRouteEnabled(enabled: boolean): void {
    this.routeEnabled = enabled;
  }

  setRange(range: DateRange): void {
    this.rangeSubject.next(range);
  }

  private subtractMonthsClamped(base: Date, months: number): Date {
    const totalMonths = base.getFullYear() * 12 + base.getMonth() - months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
    const day = Math.min(base.getDate(), maxDay);
    return new Date(targetYear, targetMonth, day, 0, 0, 0, 0);
  }

  setPreset(preset: 'today' | 'week' | 'month' | 'quarter' | 'year'): void {
    const now = new Date();
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let from: Date;
    switch (preset) {
      case 'today':
        from = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        break;
      case 'week':
        from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 0, 0, 0, 0);
        break;
      case 'month':
        from = this.subtractMonthsClamped(now, 1);
        break;
      case 'quarter':
        from = this.subtractMonthsClamped(now, 3);
        break;
      case 'year':
        from = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        break;
    }
    this.rangeSubject.next({ from, to });
  }

  clearRange(): void { this.rangeSubject.next({ from: null, to: null }); }

  getLabel(): string {
    const { from, to } = this.currentRange;
    if (!from && !to) return 'All time';
    const hasExplicitTime =
      (from && (from.getHours() !== 0 || from.getMinutes() !== 0)) ||
      (to && !((to.getHours() === 23 && to.getMinutes() === 59) || (to.getHours() === 0 && to.getMinutes() === 0)));
    const fmt = (d: Date) => hasExplicitTime
      ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    if (from && to) return `${fmt(from)} – ${fmt(to)}`;
    if (from)       return `From ${fmt(from)}`;
    return `Until ${fmt(to!)}`;
  }
}
