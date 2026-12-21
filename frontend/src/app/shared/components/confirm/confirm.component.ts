// =============================================================================
// shared/components/confirm/confirm.component.ts
// =============================================================================
import { Component, OnInit, OnDestroy, HostListener, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ConfirmService, ConfirmRequest } from '../../../core/services/confirm.service';
import { modalPanelAnimation, overlayBackdropAnimation } from '../../animations/smart-animations';

@Component({
  selector: 'app-confirm',
  standalone: true,
  imports: [CommonModule],
  animations: [overlayBackdropAnimation, modalPanelAnimation],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="modal-overlay confirm-overlay" *ngIf="current" [@overlayBackdrop] (click)="answer(false)">
  <div class="modal confirm-modal" [@modalPanel] role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" (click)="$event.stopPropagation()">

    <div class="modal-header">
      <div class="confirm-head-left">
        <span class="confirm-icon-wrap" [class.is-danger]="current.danger" aria-hidden="true">
          {{current.danger ? 'warning' : 'help_outline'}}
        </span>
        <h3 id="confirm-dialog-title" class="confirm-title">{{current.title}}</h3>
      </div>
      <button type="button" class="btn btn-ghost btn-icon-only" aria-label="Close confirmation dialog" (click)="answer(false)">
        <span class="btn-icon">close</span>
      </button>
    </div>

    <div class="modal-body">
      <p class="confirm-message">{{current.message}}</p>
    </div>

    <div class="modal-footer confirm-footer">
      <button type="button" class="btn btn-ghost" (click)="answer(false)">{{current.cancelLabel || 'Cancel'}}</button>
      <button type="button"
              class="btn btn-primary"
              [class.confirm-btn-danger]="current.danger"
              (click)="answer(true)">
        <span class="confirm-btn-icon" aria-hidden="true">
          {{current.confirmIcon || (current.danger ? 'delete' : 'check')}}
        </span>
        {{current.confirmLabel || (current.danger ? 'Yes, delete' : 'Confirm')}}
      </button>
    </div>

  </div>
</div>
  `,
  styles: [`
    .confirm-overlay {
      z-index: 3500;
    }

    .confirm-modal {
      max-width: 420px;
    }

    .confirm-head-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .confirm-icon-wrap {
      width: 38px;
      height: 38px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 20px;
      flex-shrink: 0;
      background: var(--primary-soft, #eff6ff);
      color: var(--primary, #2563eb);

      &.is-danger {
        background: var(--danger-bg, #fef2f2);
        color: var(--danger, #b91c1c);
      }
    }

    .confirm-title {
      margin: 0;
      overflow-wrap: anywhere;
    }

    .confirm-message {
      margin: 0;
      color: var(--text-secondary, #334155);
      line-height: 1.6;
      font-size: 0.9rem;
    }

    .confirm-btn-danger {
      background: #DC2626;
      border-color: #DC2626;
      color: #FFFFFF;

      &:hover:not(:disabled) {
        background: #B91C1C;
        border-color: #B91C1C;
      }
    }

    .confirm-btn-icon {
      font-family: 'Material Icons Round';
      font-style: normal;
      font-size: 17px;
      line-height: 1;
    }

    @media (max-width: 640px) {
      .confirm-modal {
        max-width: 100%;
      }

      .confirm-footer {
        flex-direction: column-reverse;
        gap: 8px;

        .btn {
          width: 100%;
          min-height: 44px;
          justify-content: center;
        }
      }
    }
  `]
})
export class ConfirmComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  current: ConfirmRequest | null = null;

  constructor(private confirmSvc: ConfirmService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.confirmSvc.request$.pipe(takeUntil(this.destroy$)).subscribe(req => {
      if (this.current) {
        this.current.resolve(false);
      }
      this.current = req;
      this.cdr.markForCheck();
    });
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event: KeyboardEvent): void {
    if (this.current) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      this.answer(false);
    }
  }

  ngOnDestroy(): void {
    if (this.current) {
      this.current.resolve(false);
      this.current = null;
    }
    this.destroy$.next();
    this.destroy$.complete();
  }

  answer(value: boolean): void {
    const active = this.current;
    this.current = null;
    active?.resolve(value);
    this.cdr.markForCheck();
  }
}
