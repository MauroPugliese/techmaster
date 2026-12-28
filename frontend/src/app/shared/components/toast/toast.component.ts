// =============================================================================
// shared/components/toast/toast.component.ts — Hover-Pause & Undo Action Toasts
// =============================================================================
import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { Subject, combineLatest } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastService, Toast } from '../../../core/services/toast.service';
import { ToastActionService, ActionToast } from '../../services/toast-action.service';
import { reducedMotionEnabled, watchReducedMotion } from '../../animations/smart-animations';

interface DisplayToast {
  id: number;
  type: Toast['type'];
  title: string;
  message: string;
  actionLabel?: string;
  durationMs: number;
  isActionToast: boolean;
  paused: boolean;
}

@Component({
    selector: 'app-toast',
    imports: [CommonModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    animations: [
        trigger('toastMotion', [
            transition(':enter', [
                style({ opacity: 0, transform: 'translate3d(24px, 0, 0) scale(0.95)' }),
                animate('260ms cubic-bezier(0.22, 1.16, 0.36, 1)', style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
            ]),
            transition(':leave', [
                animate('160ms cubic-bezier(0.4, 0, 1, 1)', style({ opacity: 0, transform: 'translate3d(28px, 0, 0) scale(0.95)' }))
            ])
        ])
    ],
    template: `
<div role="region"
  aria-live="polite"
  aria-label="Notifications"
  class="toast-stack"
  [@.disabled]="reduceMotion">

  @if (toasts.length >= 2) {
    <button
      type="button"
      class="toast-clear-all"
      (click)="dismissAll()">
      <span class="toast-clear-ico" aria-hidden="true">done_all</span>
      <span>Clear all ({{ toasts.length }})</span>
    </button>
  }

  @for (t of toasts; track trackById($index, t)) {
    <div
      @toastMotion
      [attr.role]="t.type === 'error' ? 'alert' : 'status'"
      class="toast-card"
      [class.is-paused]="t.paused"
      [ngClass]="'toast-' + t.type"
      (mouseenter)="onPause(t)"
      (mouseleave)="onResume(t)"
      (focusin)="onPause(t)"
      (focusout)="onResume(t)">
      <span aria-hidden="true" class="toast-orb">
        {{ icon(t) }}
      </span>
      <div class="toast-body">
        <div class="toast-tag-row">
          <span class="toast-tag">
            <span class="toast-tag-dot" aria-hidden="true"></span>
            {{ actionTag(t) }}
          </span>
        </div>
        <div class="toast-msg">{{ t.message }}</div>
      </div>
      @if (t.actionLabel) {
        <button
          type="button"
          class="toast-action-btn"
          (click)="runAction(t)">
          {{ t.actionLabel }}
        </button>
      }
      <button type="button"
        aria-label="Dismiss notification"
        class="toast-close"
        (click)="dismiss(t)">
        close
      </button>
      <div class="toast-progress-track" aria-hidden="true">
        <span class="toast-progress" [style.animation-duration.ms]="t.durationMs"></span>
      </div>
    </div>
  }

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
      padding: 5px 14px;
      border-radius: var(--radius-pill);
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
      font-family: var(--font-icon);
      font-style: normal;
      font-size: 16px;
      line-height: 1;
    }

    .toast-card {
      --t-accent: var(--primary);
      --t-tint: var(--primary-soft);

      position: relative;
      overflow: hidden;
      pointer-events: all;
      width: min(392px, calc(100vw - 24px));
      max-width: 100%;
      box-sizing: border-box;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 20px;
      padding: 12px 14px 16px 14px;
      display: flex;
      align-items: center;
      gap: 10px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.1);
      font-family: var(--font-sans);
      transition: border-color 150ms var(--ease-ui);
    }

    .toast-card:hover {
      border-color: var(--text-subtle);
    }

    .toast-card.is-paused .toast-progress {
      animation-play-state: paused;
    }

    .toast-card.toast-success {
      --t-accent: var(--success);
      --t-tint: var(--success-bg);
      box-shadow: 0 10px 26px -6px var(--motion-success-glow), 0 2px 6px rgba(15, 23, 42, 0.06);
    }

    .toast-card.toast-error {
      --t-accent: var(--danger);
      --t-tint: var(--danger-bg);
      box-shadow: 0 10px 26px -6px var(--motion-danger-glow), 0 2px 6px rgba(15, 23, 42, 0.06);
    }

    .toast-card.toast-warning {
      --t-accent: var(--warning);
      --t-tint: var(--warning-bg);
      box-shadow: 0 10px 26px -6px var(--motion-warning-glow), 0 2px 6px rgba(15, 23, 42, 0.06);
    }

    .toast-card.toast-info {
      --t-accent: var(--primary);
      --t-tint: var(--primary-soft);
      box-shadow: 0 10px 26px -6px var(--motion-glow-strong), 0 2px 6px rgba(15, 23, 42, 0.06);
    }

    .toast-orb {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: var(--font-icon);
      font-style: normal;
      font-size: 18px;
      flex-shrink: 0;
      background: var(--t-tint);
      color: var(--t-accent);
      animation: mc2ToastOrbPop 340ms var(--ease-spring-soft) both;
    }

    @keyframes mc2ToastOrbPop {
      0%   { transform: scale(0.72); opacity: 0.4; }
      65%  { transform: scale(1.1); opacity: 1; }
      100% { transform: scale(1); opacity: 1; }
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

    .toast-action-btn {
      flex-shrink: 0;
      height: 28px;
      padding: 0 12px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-strong);
      background: var(--surface-subtle);
      color: var(--primary);
      font-family: var(--font-sans);
      font-size: 0.76rem;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 140ms var(--ease-ui), border-color 140ms var(--ease-ui), color 140ms var(--ease-ui);
    }

    .toast-action-btn:hover {
      background: var(--primary);
      border-color: var(--primary);
      color: var(--text-on-primary);
    }

    .toast-close {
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
      color: var(--text-muted);
      font-family: var(--font-icon);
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

      .toast-action-btn {
        min-height: 36px;
        padding: 0 12px;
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
  private hoveredStandardIds = new Set<number>();
  private pinnedStandardMap = new Map<number, Toast>();
  private latestCoreToasts: Toast[] = [];
  private latestActionToasts: ActionToast[] = [];
  private releaseTimers = new Map<number, ReturnType<typeof setTimeout>>();

  toasts: DisplayToast[] = [];
  reduceMotion = reducedMotionEnabled();
  private unwatchReducedMotion: (() => void) | null = null;

  constructor(
    public toast: ToastService,
    private toastAction: ToastActionService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.unwatchReducedMotion = watchReducedMotion((reduced) => {
      this.reduceMotion = reduced;
      this.cdr.markForCheck();
    });

    combineLatest([this.toast.toasts$, this.toastAction.toasts$])
      .pipe(takeUntil(this.destroy$))
      .subscribe(([coreToasts, actionToasts]) => {
        const coreIds = new Set(coreToasts.map(t => t.id));
        // If a hovered core toast expired in ToastService, keep it pinned locally until pointer leaves
        for (const prev of this.latestCoreToasts) {
          if (!coreIds.has(prev.id) && this.hoveredStandardIds.has(prev.id)) {
            this.pinnedStandardMap.set(prev.id, prev);
          }
        }
        this.latestCoreToasts = coreToasts;
        this.latestActionToasts = actionToasts;
        this.rebuildDisplay();
      });
  }

  private rebuildDisplay(): void {
    const coreIds = new Set(this.latestCoreToasts.map(t => t.id));
    const pinnedExtras: Toast[] = [];
    for (const [id, item] of this.pinnedStandardMap.entries()) {
      if (!coreIds.has(id)) pinnedExtras.push(item);
      else this.pinnedStandardMap.delete(id);
    }

    const coreDisplay: DisplayToast[] = [...this.latestCoreToasts, ...pinnedExtras].map(t => ({
      id: t.id,
      type: t.type,
      title: t.title,
      message: t.message,
      durationMs: 4500,
      isActionToast: false,
      paused: this.hoveredStandardIds.has(t.id)
    }));

    const actionDisplay: DisplayToast[] = this.latestActionToasts.map(a => ({
      id: a.id,
      type: a.type,
      title: a.title,
      message: a.message,
      actionLabel: a.actionLabel,
      durationMs: a.durationMs,
      isActionToast: true,
      paused: a.paused
    }));

    this.toasts = [...coreDisplay, ...actionDisplay];
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    this.unwatchReducedMotion?.();
    for (const timer of this.releaseTimers.values()) clearTimeout(timer);
    this.releaseTimers.clear();
    this.destroy$.next();
    this.destroy$.complete();
  }

  trackById(_: number, t: DisplayToast): number { return t.id; }

  onPause(t: DisplayToast): void {
    if (t.isActionToast) {
      this.toastAction.pause(t.id);
      return;
    }
    const pendingRelease = this.releaseTimers.get(t.id);
    if (pendingRelease) {
      clearTimeout(pendingRelease);
      this.releaseTimers.delete(t.id);
    }
    this.hoveredStandardIds.add(t.id);
    this.rebuildDisplay();
  }

  onResume(t: DisplayToast): void {
    if (t.isActionToast) {
      this.toastAction.resume(t.id);
      return;
    }
    this.hoveredStandardIds.delete(t.id);
    if (this.pinnedStandardMap.has(t.id)) {
      const timer = setTimeout(() => {
        this.releaseTimers.delete(t.id);
        this.pinnedStandardMap.delete(t.id);
        this.rebuildDisplay();
      }, 1200);
      this.releaseTimers.set(t.id, timer);
    }
    this.rebuildDisplay();
  }

  runAction(t: DisplayToast): void {
    if (t.isActionToast) {
      this.toastAction.triggerAction(t.id);
    }
  }

  dismiss(t: DisplayToast): void {
    if (t.isActionToast) {
      this.toastAction.dismiss(t.id);
      return;
    }
    this.hoveredStandardIds.delete(t.id);
    this.pinnedStandardMap.delete(t.id);
    const timer = this.releaseTimers.get(t.id);
    if (timer) {
      clearTimeout(timer);
      this.releaseTimers.delete(t.id);
    }
    this.toast.dismiss(t.id);
    this.rebuildDisplay();
  }

  dismissAll(): void {
    for (const t of [...this.toasts]) {
      this.dismiss(t);
    }
  }

  actionTag(t: DisplayToast): string {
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

  icon(t: DisplayToast): string {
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
