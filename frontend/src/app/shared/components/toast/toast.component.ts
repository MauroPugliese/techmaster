// =============================================================================
// shared/components/toast/toast.component.ts
// =============================================================================
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastService, Toast } from '../../../core/services/toast.service';
import { reducedMotionEnabled, watchReducedMotion } from '../../animations/smart-animations';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('toastMotion', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate('220ms cubic-bezier(0.22, 1, 0.36, 1)', style({ opacity: 1, transform: 'none' }))
      ]),
      transition(':leave', [
        animate('160ms cubic-bezier(0.22, 1, 0.36, 1)', style({ opacity: 0, transform: 'translateY(4px)' }))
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

    <!-- Quiet Semantic Icon -->
    <span aria-hidden="true" class="toast-orb">
      {{ icon(t) }}
    </span>

    <!-- Tag + Message -->
    <div class="toast-body">
      <div class="toast-tag-row">
        <span class="toast-tag">
          <span class="toast-tag-dot" aria-hidden="true"></span>
          {{ actionTag(t) }}
        </span>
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

    <!-- Countdown Bar (matches ToastService 4500ms timeout) -->
    <div class="toast-progress-track" aria-hidden="true">
      <span class="toast-progress"></span>
    </div>
  </div>

</div>
  `,
  styles: [`
    .toast-stack {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      pointer-events: none;
      max-width: calc(100vw - 24px);
    }

    .toast-clear-all {
      pointer-events: all;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 0.76rem;
      font-weight: 500;
      box-shadow: var(--shadow-sm);
      cursor: pointer;
      transition: background-color 150ms var(--ease-ui), border-color 150ms var(--ease-ui), color 150ms var(--ease-ui);
    }

    .toast-clear-all:hover {
      background: var(--surface-subtle);
      border-color: var(--primary);
      color: var(--primary);
    }

    .toast-clear-ico {
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 16px;
      line-height: 1;
    }

    .toast-card {
      --t-accent: #2563EB;
      --t-tint: #EFF6FF;

      position: relative;
      overflow: hidden;
      pointer-events: all;
      width: min(380px, calc(100vw - 24px));
      max-width: 100%;
      box-sizing: border-box;
      background: var(--surface);
      border: 1px solid rgba(15, 23, 42, 0.1);
      border-radius: var(--radius-md);
      padding: 12px 12px 16px 12px;
      display: flex;
      align-items: center;
      gap: 12px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.1);
      font-family: var(--font-sans);
      transition: border-color 150ms var(--ease-ui);
    }

    .toast-card:hover {
      border-color: rgba(15, 23, 42, 0.18);
    }

    .toast-card.toast-success {
      --t-accent: #16A34A;
      --t-tint: #ECFDF5;
    }

    .toast-card.toast-error {
      --t-accent: #DC2626;
      --t-tint: #FEF2F2;
    }

    .toast-card.toast-warning {
      --t-accent: #D97706;
      --t-tint: #FFFBEB;
    }

    .toast-card.toast-info {
      --t-accent: #2563EB;
      --t-tint: #EFF6FF;
    }

    .toast-orb {
      width: 32px;
      height: 32px;
      border-radius: var(--radius-sm);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 18px;
      flex-shrink: 0;
      background: var(--t-tint);
      color: var(--t-accent);
    }

    .toast-body {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .toast-tag-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .toast-tag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0;
      background: transparent;
      color: var(--t-accent);
      font-size: 0.76rem;
      font-weight: 600;
      letter-spacing: 0;
      text-transform: none;
      line-height: 1.3;
    }

    .toast-tag-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }

    .toast-msg {
      font-size: 0.85rem;
      font-weight: 400;
      color: var(--text-primary);
      line-height: 1.4;
    }

    .toast-close {
      width: 28px;
      height: 28px;
      border: none;
      border-radius: var(--radius-xs);
      background: transparent;
      cursor: pointer;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 16px;
      flex-shrink: 0;
      line-height: 1;
      transition: background-color 150ms var(--ease-ui), color 150ms var(--ease-ui);
    }

    .toast-close:hover {
      background: var(--surface-alt);
      color: var(--text-primary);
    }

    .toast-close:active {
      transform: scale(0.96);
    }

    .toast-progress-track {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: var(--surface-alt);
      overflow: hidden;
      pointer-events: none;
    }

    .toast-progress {
      display: block;
      width: 100%;
      height: 100%;
      background: var(--t-accent);
      transform-origin: left center;
      animation: toastCountdown 4.5s linear forwards;
    }

    @keyframes toastCountdown {
      from { transform: scaleX(1); }
      to   { transform: scaleX(0); }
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
  reduceMotion = reducedMotionEnabled();
  private unwatchReducedMotion: (() => void) | null = null;

  constructor(public toast: ToastService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.unwatchReducedMotion = watchReducedMotion((reduced) => {
      this.reduceMotion = reduced;
      this.cdr.markForCheck();
    });
    this.toast.toasts$.pipe(takeUntil(this.destroy$)).subscribe(ts => {
      this.toasts = ts;
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void {
    this.unwatchReducedMotion?.();
    this.destroy$.next();
    this.destroy$.complete();
  }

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
