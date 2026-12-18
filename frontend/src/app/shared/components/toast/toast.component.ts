// =============================================================================
// shared/components/toast/toast.component.ts
// =============================================================================
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastService, Toast } from '../../../core/services/toast.service';
import { reducedMotionEnabled } from '../../animations/smart-animations';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('toastMotion', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateX(28px) translateY(8px) scale(0.96)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' }))
      ]),
      transition(':leave', [
        animate('200ms cubic-bezier(0.4, 0, 1, 1)', style({ opacity: 0, transform: 'translateX(24px) scale(0.95)' }))
      ])
    ])
  ],
  template: `
<div role="region"
     aria-live="polite"
     aria-label="Notifications"
     class="toast-stack"
     [@.disabled]="reduceMotion">

  <button *ngIf="toasts.length >= 2"
          type="button"
          class="toast-clear-all"
          (click)="dismissAll()">
    <span class="toast-clear-ico" aria-hidden="true">done_all</span>
    <span>Clear all ({{ toasts.length }})</span>
  </button>

  <div *ngFor="let t of toasts; trackBy: trackById"
       @toastMotion
       [attr.role]="t.type === 'error' ? 'alert' : 'status'"
       class="toast-card"
       [ngClass]="'toast-' + t.type">

    <span class="toast-glow" aria-hidden="true"></span>

    <!-- Icon Medallion -->
    <span aria-hidden="true" class="toast-icon-wrap">
      {{ icon(t) }}
    </span>

    <!-- Text -->
    <div class="toast-body">
      <div class="toast-head-row">
        <div class="toast-title">{{ t.title }}</div>
      </div>
      <div class="toast-msg">{{ t.message }}</div>
    </div>

    <!-- Dismiss -->
    <button type="button"
            aria-label="Dismiss notification"
            class="toast-close"
            (click)="toast.dismiss(t.id)">
      close
    </button>

    <!-- Inset Countdown Pill Bar (matches ToastService 4500ms timeout) -->
    <div class="toast-progress-track" aria-hidden="true">
      <span class="toast-progress"></span>
    </div>
  </div>

</div>
  `,
  styles: [`
    .toast-stack {
      position: fixed;
      bottom: 22px;
      right: 22px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 10px;
      pointer-events: none;
      max-width: calc(100vw - 24px);
    }

    .toast-clear-all {
      pointer-events: all;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: #0B1931;
      color: #FFFFFF;
      font-family: var(--font-sans);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.01em;
      box-shadow: var(--shadow-md);
      cursor: pointer;
      transition: transform 0.14s ease, background-color 0.14s ease;
    }

    .toast-clear-all:hover {
      background: var(--primary, #2563eb);
      transform: translateY(-1px);
    }

    .toast-clear-ico {
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 14px;
      line-height: 1;
    }

    .toast-card {
      --t-accent: #2563eb;
      --t-accent-end: #0ea5e9;
      --t-bg: #eff6ff;
      --t-ring: rgba(37, 99, 235, 0.12);
      --t-border: rgba(37, 99, 235, 0.22);

      position: relative;
      overflow: hidden;
      pointer-events: all;
      width: min(376px, calc(100vw - 24px));
      max-width: 100%;
      box-sizing: border-box;
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(18px) saturate(140%);
      border: 1px solid rgba(15, 23, 42, 0.08);
      border-radius: 20px;
      padding: 14px 14px 18px 14px;
      display: flex;
      align-items: flex-start;
      gap: 12px;
      box-shadow: 0 18px 40px -10px rgba(11, 23, 42, 0.18), 0 4px 12px -2px rgba(11, 23, 42, 0.06);
      font-family: var(--font-sans);
      transition: transform 0.18s var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1)), box-shadow 0.18s ease, border-color 0.18s ease;
    }

    .toast-card:hover {
      transform: translateY(-2px);
      border-color: var(--t-border);
      box-shadow: 0 22px 46px -10px rgba(11, 23, 42, 0.22), 0 6px 16px -2px rgba(11, 23, 42, 0.08);
    }

    .toast-glow {
      position: absolute;
      top: -26px;
      left: -26px;
      width: 112px;
      height: 112px;
      border-radius: 50%;
      background: radial-gradient(circle, var(--t-ring) 0%, transparent 72%);
      pointer-events: none;
    }

    .toast-card.toast-success {
      --t-accent: #10b981;
      --t-accent-end: #059669;
      --t-bg: #ecfdf5;
      --t-ring: rgba(16, 185, 129, 0.14);
      --t-border: rgba(16, 185, 129, 0.26);
    }

    .toast-card.toast-error {
      --t-accent: #ef4444;
      --t-accent-end: #dc2626;
      --t-bg: #fef2f2;
      --t-ring: rgba(239, 68, 68, 0.15);
      --t-border: rgba(239, 68, 68, 0.26);
    }

    .toast-card.toast-warning {
      --t-accent: #f59e0b;
      --t-accent-end: #d97706;
      --t-bg: #fffbeb;
      --t-ring: rgba(245, 158, 11, 0.16);
      --t-border: rgba(245, 158, 11, 0.28);
    }

    .toast-card.toast-info {
      --t-accent: #2563eb;
      --t-accent-end: #0ea5e9;
      --t-bg: #eff6ff;
      --t-ring: rgba(37, 99, 235, 0.13);
      --t-border: rgba(37, 99, 235, 0.24);
    }

    .toast-icon-wrap {
      position: relative;
      z-index: 1;
      width: 36px;
      height: 36px;
      border-radius: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 20px;
      flex-shrink: 0;
      background: var(--t-bg);
      color: var(--t-accent);
      box-shadow: 0 0 0 4px var(--t-ring);
      animation: toastIconPop 0.34s var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1));
    }

    .toast-body {
      position: relative;
      z-index: 1;
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
      padding-top: 1px;
    }

    .toast-head-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 2px;
    }

    .toast-title {
      font-weight: 800;
      font-size: 0.86rem;
      letter-spacing: -0.01em;
      color: var(--text-primary, #0f172a);
      line-height: 1.25;
    }

    .toast-msg {
      font-size: 0.8rem;
      color: var(--text-secondary, #334155);
      line-height: 1.42;
    }

    .toast-close {
      position: relative;
      z-index: 1;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 50%;
      background: transparent;
      cursor: pointer;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-subtle, #7c8798);
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 16px;
      flex-shrink: 0;
      line-height: 1;
      transition: background 0.14s ease, color 0.14s ease, transform 0.14s ease;
    }

    .toast-close:hover {
      background: var(--surface-alt, #f1f5f9);
      color: var(--text-primary, #0f172a);
    }

    .toast-close:active {
      transform: scale(0.92);
    }

    .toast-progress-track {
      position: absolute;
      left: 14px;
      right: 14px;
      bottom: 7px;
      height: 3px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.07);
      overflow: hidden;
      pointer-events: none;
    }

    .toast-progress {
      display: block;
      width: 100%;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--t-accent), var(--t-accent-end));
      transform-origin: left center;
      animation: toastCountdown 4.5s linear forwards;
    }

    @keyframes toastCountdown {
      from { transform: scaleX(1); }
      to   { transform: scaleX(0); }
    }

    @keyframes toastIconPop {
      0%   { transform: scale(0.7); opacity: 0.4; }
      70%  { transform: scale(1.06); opacity: 1; }
      100% { transform: scale(1); opacity: 1; }
    }

    @media (max-width: 640px) {
      .toast-stack {
        left: 12px;
        right: 12px;
        bottom: 14px;
        align-items: stretch;
        max-width: none;
      }

      .toast-clear-all {
        align-self: flex-end;
      }

      .toast-card {
        width: 100%;
      }
    }
  `]
})
export class ToastComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  toasts: Toast[] = [];
  readonly reduceMotion = reducedMotionEnabled();

  constructor(public toast: ToastService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.toast.toasts$.pipe(takeUntil(this.destroy$)).subscribe(ts => {
      this.toasts = ts;
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  trackById(_: number, t: Toast): number { return t.id; }

  dismissAll(): void {
    for (const t of [...this.toasts]) {
      this.toast.dismiss(t.id);
    }
  }

  bgColor(type: Toast['type']): string {
    return { success: '#F0FDF4', error: '#FEF2F2', info: '#EFF6FF', warning: '#FFFBEB' }[type];
  }

  accentColor(type: Toast['type']): string {
    return { success: '#16A34A', error: '#DC2626', info: '#2563EB', warning: '#D97706' }[type];
  }

  icon(t: Toast): string {
    if (t.type === 'success') {
      const msg = `${t.title || ''} ${t.message || ''}`;
      if (/\b(delet|remov|arch|clear)/i.test(msg)) return 'delete_outline';
      if (/\b(creat|add|register|new)/i.test(msg)) return 'add_task';
      if (/\b(updat|sav|edit|renam|assign|chang)/i.test(msg)) return 'task_alt';
      return 'check_circle';
    }
    return { error: 'error_outline', info: 'info_outline', warning: 'warning_amber' }[t.type];
  }
}
