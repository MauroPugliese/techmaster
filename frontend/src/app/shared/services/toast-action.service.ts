// =============================================================================
// shared/services/toast-action.service.ts — Actionable & Pausable Toasts (Undo)
// Supplements protected core ToastService without modifying core/
// =============================================================================
import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface ActionToast {
  id: number;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs: number;
  paused: boolean;
}

interface TimerState {
  timerId: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

@Injectable({ providedIn: 'root' })
export class ToastActionService {
  private counter = 100000;
  private readonly _toasts = new BehaviorSubject<ActionToast[]>([]);
  readonly toasts$ = this._toasts.asObservable();
  private readonly timers = new Map<number, TimerState>();

  showUndo(
    message: string,
    onUndo: () => void,
    options?: {
      type?: ActionToast['type'];
      title?: string;
      actionLabel?: string;
      durationMs?: number;
    }
  ): number {
    const id = ++this.counter;
    const durationMs = options?.durationMs ?? 5500;
    const item: ActionToast = {
      id,
      type: options?.type ?? 'success',
      title: options?.title ?? 'Updated',
      message,
      actionLabel: options?.actionLabel ?? 'Undo',
      onAction: onUndo,
      durationMs,
      paused: false
    };
    this._toasts.next([...this._toasts.value, item]);
    this.startTimer(id, durationMs);
    return id;
  }

  pause(id: number): void {
    const st = this.timers.get(id);
    if (!st || st.timerId === null) return;
    clearTimeout(st.timerId);
    const elapsed = Date.now() - st.startedAt;
    st.remainingMs = Math.max(800, st.remainingMs - elapsed);
    st.timerId = null;
    this._toasts.next(
      this._toasts.value.map(t => (t.id === id ? { ...t, paused: true } : t))
    );
  }

  resume(id: number): void {
    const st = this.timers.get(id);
    if (!st || st.timerId !== null) return;
    this._toasts.next(
      this._toasts.value.map(t => (t.id === id ? { ...t, paused: false } : t))
    );
    this.startTimer(id, st.remainingMs);
  }

  triggerAction(id: number): void {
    const found = this._toasts.value.find(t => t.id === id);
    this.dismiss(id);
    found?.onAction?.();
  }

  dismiss(id: number): void {
    const st = this.timers.get(id);
    if (st?.timerId) clearTimeout(st.timerId);
    this.timers.delete(id);
    this._toasts.next(this._toasts.value.filter(t => t.id !== id));
  }

  private startTimer(id: number, durationMs: number): void {
    const timerId = setTimeout(() => this.dismiss(id), durationMs);
    this.timers.set(id, {
      timerId,
      remainingMs: durationMs,
      startedAt: Date.now()
    });
  }
}
