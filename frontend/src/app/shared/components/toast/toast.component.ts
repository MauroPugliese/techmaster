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

    <span class="toast-aura" aria-hidden="true"></span>

    <!-- Luminous Semantic Orb -->
    <span aria-hidden="true" class="toast-orb">
      {{ icon(t) }}
    </span>

    <!-- Tag + High-Contrast Message -->
    <div class="toast-body">
      <div class="toast-tag-row">
        <span class="toast-tag">
          <span class="toast-tag-dot" aria-hidden="true"></span>
          {{ actionTag(t) }}
        </span>
      </div>
      <div class="toast-msg">{{ t.message }}</div>
    </div>

    <!-- Dark-Glass Dismiss -->
    <button type="button"
            aria-label="Dismiss notification"
            class="toast-close"
            (click)="toast.dismiss(t.id)">
      close
    </button>

    <!-- Glowing Countdown Pill Bar (matches ToastService 4500ms timeout) -->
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
      border: 1px solid rgba(15, 23, 42, 0.12);
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(12px);
      color: #0F172A;
      font-family: var(--font-sans);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.01em;
      box-shadow: var(--shadow-md);
      cursor: pointer;
      transition: transform 0.14s ease, background-color 0.14s ease, border-color 0.14s ease;
    }

    .toast-clear-all:hover {
      background: #FFFFFF;
      border-color: var(--primary, #2563eb);
      color: var(--primary, #2563eb);
      transform: translateY(-1px);
    }

    .toast-clear-ico {
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 14px;
      line-height: 1;
    }

    .toast-card {
      --t-orb-a: #38BDF8;
      --t-orb-b: #2563EB;
      --t-glow: rgba(56, 189, 248, 0.45);
      --t-tag-bg: rgba(56, 189, 248, 0.18);
      --t-tag-fg: #7DD3FC;

      position: relative;
      overflow: hidden;
      pointer-events: all;
      width: min(388px, calc(100vw - 24px));
      max-width: 100%;
      box-sizing: border-box;
      background: linear-gradient(145deg, rgba(15, 30, 58, 0.96) 0%, rgba(9, 19, 38, 0.98) 100%);
      backdrop-filter: blur(20px) saturate(160%);
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 26px;
      padding: 12px 14px 16px 12px;
      display: flex;
      align-items: center;
      gap: 12px;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1),
                  0 22px 48px -12px rgba(5, 12, 28, 0.55),
                  0 8px 20px -6px rgba(5, 12, 28, 0.35);
      font-family: var(--font-sans);
      transition: transform 0.18s var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1)), box-shadow 0.18s ease, border-color 0.18s ease;
    }

    .toast-card:hover {
      transform: translateY(-2px);
      border-color: rgba(148, 163, 184, 0.38);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14),
                  0 26px 52px -12px rgba(5, 12, 28, 0.65),
                  0 10px 24px -6px rgba(5, 12, 28, 0.42);
    }

    .toast-aura {
      position: absolute;
      top: -32px;
      left: -24px;
      width: 130px;
      height: 130px;
      border-radius: 50%;
      background: radial-gradient(circle, var(--t-glow) 0%, transparent 72%);
      opacity: 0.45;
      pointer-events: none;
    }

    .toast-card.toast-success {
      --t-orb-a: #34D399;
      --t-orb-b: #059669;
      --t-glow: rgba(16, 185, 129, 0.45);
      --t-tag-bg: rgba(16, 185, 129, 0.18);
      --t-tag-fg: #6EE7B7;
    }

    .toast-card.toast-error {
      --t-orb-a: #FB7185;
      --t-orb-b: #DC2626;
      --t-glow: rgba(244, 63, 94, 0.48);
      --t-tag-bg: rgba(244, 63, 94, 0.2);
      --t-tag-fg: #FDA4AF;
    }

    .toast-card.toast-warning {
      --t-orb-a: #FBBF24;
      --t-orb-b: #D97706;
      --t-glow: rgba(245, 158, 11, 0.45);
      --t-tag-bg: rgba(245, 158, 11, 0.2);
      --t-tag-fg: #FDE68A;
    }

    .toast-card.toast-info {
      --t-orb-a: #38BDF8;
      --t-orb-b: #2563EB;
      --t-glow: rgba(56, 189, 248, 0.45);
      --t-tag-bg: rgba(56, 189, 248, 0.18);
      --t-tag-fg: #7DD3FC;
    }

    .toast-orb {
      position: relative;
      z-index: 1;
      width: 38px;
      height: 38px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 19px;
      flex-shrink: 0;
      background: linear-gradient(135deg, var(--t-orb-a), var(--t-orb-b));
      color: #FFFFFF;
      box-shadow: 0 0 18px var(--t-glow), inset 0 1px 1px rgba(255, 255, 255, 0.35);
      animation: toastIconPop 0.34s var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1));
    }

    .toast-body {
      position: relative;
      z-index: 1;
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .toast-tag-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .toast-tag {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--t-tag-bg);
      color: var(--t-tag-fg);
      font-size: 0.65rem;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      line-height: 1.3;
    }

    .toast-tag-dot {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }

    .toast-msg {
      font-size: 0.83rem;
      font-weight: 600;
      color: #F8FAFC;
      line-height: 1.38;
    }

    .toast-close {
      position: relative;
      z-index: 1;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.07);
      cursor: pointer;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: rgba(203, 213, 225, 0.8);
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 16px;
      flex-shrink: 0;
      line-height: 1;
      transition: background 0.14s ease, color 0.14s ease, transform 0.14s ease;
    }

    .toast-close:hover {
      background: rgba(255, 255, 255, 0.16);
      color: #FFFFFF;
    }

    .toast-close:active {
      transform: scale(0.92);
    }

    .toast-progress-track {
      position: absolute;
      left: 20px;
      right: 20px;
      bottom: 6px;
      height: 2.5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      overflow: hidden;
      pointer-events: none;
    }

    .toast-progress {
      display: block;
      width: 100%;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--t-orb-a), var(--t-orb-b));
      box-shadow: 0 0 10px var(--t-glow);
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

    @media (max-width: 768px) {
      .toast-stack {
        right: max(18px, env(safe-area-inset-right, 0px));
        bottom: calc(88px + env(safe-area-inset-bottom, 0px));
      }

      .toast-close {
        width: 40px;
        height: 40px;
        font-size: 18px;
      }

      .toast-clear-all {
        min-height: 40px;
        padding: 6px 14px;
        font-size: 0.76rem;
      }
    }

    @media (max-width: 640px) {
      .toast-stack {
        top: calc(var(--header-height) + 16px + env(safe-area-inset-top, 0px));
        bottom: auto;
        left: max(12px, env(safe-area-inset-left, 0px));
        right: max(12px, env(safe-area-inset-right, 0px));
        align-items: stretch;
        max-width: none;
      }

      .toast-clear-all {
        align-self: flex-end;
      }

      .toast-card {
        width: 100%;
        border-radius: 18px;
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

  actionTag(t: Toast): string {
    if (t.type === 'success') {
      if (t.title && t.title.toLowerCase() !== 'success') {
        return t.title;
      }
      const msg = t.message || '';
      if (/\b(delet|remov|arch|clear)/i.test(msg)) return 'Deleted';
      if (/\b(creat|add|register|new)/i.test(msg)) return 'Added';
      if (/\b(updat|sav|edit|renam|assign|chang)/i.test(msg)) return 'Updated';
      return 'Completed';
    }
    return t.title || ({ error: 'Error', warning: 'Warning', info: 'Info' }[t.type]);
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
      return 'check';
    }
    return { error: 'priority_high', info: 'notifications_active', warning: 'warning_amber' }[t.type];
  }
}
