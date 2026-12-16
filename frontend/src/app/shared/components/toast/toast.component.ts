// =============================================================================
// shared/components/toast/toast.component.ts
// =============================================================================
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastService, Toast } from '../../../core/services/toast.service';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div role="region"
     aria-live="polite"
     aria-label="Notifications"
     class="toast-stack">

  <div *ngFor="let t of toasts; trackBy: trackById"
       [attr.role]="t.type === 'error' ? 'alert' : 'status'"
       class="toast-card"
       [ngClass]="'toast-' + t.type">

    <!-- Icon -->
    <span aria-hidden="true" class="toast-icon-wrap">
      {{icon(t.type)}}
    </span>

    <!-- Text -->
    <div class="toast-body">
      <div class="toast-title">{{t.title}}</div>
      <div class="toast-msg">{{t.message}}</div>
    </div>

    <!-- Dismiss -->
    <button type="button"
            aria-label="Dismiss notification"
            class="toast-close"
            (click)="toast.dismiss(t.id)">
      close
    </button>
  </div>

</div>
  `,
  styles: [`
    .toast-stack {
      position: fixed;
      bottom: 16px;
      right: 16px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 10px;
      pointer-events: none;
      max-width: calc(100vw - 24px);
    }

    .toast-card {
      pointer-events: all;
      width: min(368px, calc(100vw - 24px));
      max-width: 100%;
      box-sizing: border-box;
      background: var(--surface, #ffffff);
      border: 1px solid var(--border, #e4e8f0);
      border-left: 3px solid var(--primary, #2563eb);
      border-radius: var(--radius-md, 12px);
      padding: 13px 14px;
      display: flex;
      align-items: flex-start;
      gap: 11px;
      box-shadow: var(--shadow-lg, 0 12px 28px -6px rgba(15, 23, 42, 0.14));
      font-family: var(--font-sans);
      animation: slideInRight 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    .toast-icon-wrap {
      width: 30px;
      height: 30px;
      border-radius: var(--radius-sm, 8px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 18px;
      flex-shrink: 0;
      margin-top: 1px;
      background: var(--primary-soft, #eff6ff);
      color: var(--primary, #2563eb);
    }

    .toast-card.toast-success { border-left-color: var(--success, #15803d); }
    .toast-card.toast-success .toast-icon-wrap { background: var(--success-bg, #ecfdf5); color: var(--success, #15803d); }

    .toast-card.toast-error { border-left-color: var(--danger, #b91c1c); }
    .toast-card.toast-error .toast-icon-wrap { background: var(--danger-bg, #fef2f2); color: var(--danger, #b91c1c); }

    .toast-card.toast-info { border-left-color: var(--info, #0369a1); }
    .toast-card.toast-info .toast-icon-wrap { background: var(--info-bg, #f0f9ff); color: var(--info, #0369a1); }

    .toast-card.toast-warning { border-left-color: var(--warning, #b45309); }
    .toast-card.toast-warning .toast-icon-wrap { background: var(--warning-bg, #fffbeb); color: var(--warning, #b45309); }

    .toast-body {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .toast-title {
      font-weight: 700;
      font-size: 0.875rem;
      color: var(--text-primary, #0f172a);
      margin-bottom: 2px;
      line-height: 1.3;
    }

    .toast-msg {
      font-size: 0.8rem;
      color: var(--text-secondary, #334155);
      line-height: 1.42;
    }

    .toast-close {
      width: 24px;
      height: 24px;
      border: none;
      border-radius: var(--radius-xs, 6px);
      background: transparent;
      cursor: pointer;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-subtle, #7c8798);
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 17px;
      flex-shrink: 0;
      line-height: 1;
      transition: background 0.12s ease, color 0.12s ease;
    }

    .toast-close:hover {
      background: var(--surface-alt, #f1f5f9);
      color: var(--text-primary, #0f172a);
    }

    @keyframes slideInRight {
      from { transform: translateX(110%); opacity: 0; }
      to   { transform: translateX(0);    opacity: 1; }
    }
  `]
})
export class ToastComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  toasts: Toast[] = [];

  constructor(public toast: ToastService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.toast.toasts$.pipe(takeUntil(this.destroy$)).subscribe(ts => {
      this.toasts = ts;
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  trackById(_: number, t: Toast): number { return t.id; }

  bgColor(type: Toast['type']): string {
    return { success: '#F0FDF4', error: '#FEF2F2', info: '#EFF6FF', warning: '#FFFBEB' }[type];
  }

  accentColor(type: Toast['type']): string {
    return { success: '#16A34A', error: '#DC2626', info: '#2563EB', warning: '#D97706' }[type];
  }

  icon(type: Toast['type']): string {
    return { success: 'check_circle', error: 'error', info: 'info', warning: 'warning' }[type];
  }
}
