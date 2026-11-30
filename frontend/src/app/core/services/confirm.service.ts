// =============================================================================
// core/services/confirm.service.ts
// =============================================================================
import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

export interface ConfirmOptions {
  confirmLabel?: string;
  confirmIcon?:  string;
  cancelLabel?:  string;
}

export interface ConfirmRequest {
  message:       string;
  title?:        string;
  danger?:       boolean;
  confirmLabel?: string;
  confirmIcon?:  string;
  cancelLabel?:  string;
  resolve:       (value: boolean) => void;
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly request$ = new Subject<ConfirmRequest>();

  confirm(
    message: string,
    title = 'Are you sure?',
    danger = true,
    options?: ConfirmOptions
  ): Promise<boolean> {
    return new Promise(resolve => {
      this.request$.next({
        message,
        title,
        danger,
        ...(options || {}),
        resolve,
      });
    });
  }
}
