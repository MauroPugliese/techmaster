import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  OnDestroy,
  Output
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ApiService, AuthService, ToastService } from '../../../core/services/services';
import { SimulatorMntRecord, SimulatorMntRecordsResponse, SimulatorSubsystemCode } from '../../../core/models/interfaces';
import { DEVICE_SUBSYSTEM_OPTIONS } from '../simulator-helpers';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import { DateTimePickerComponent } from '../../../shared/components/datetime-picker/datetime-picker.component';
import { ExportMenuComponent } from '../../../shared/components/export-menu/export-menu.component';
import { hasBlockingTopOverlay } from '../../../shared/utils/overlay-stack.util';
import { modalPanel, overlayBackdrop } from '../../../shared/animations';

@Component({
    selector: 'app-station-mnt-records-modal',
    imports: [CommonModule, FormsModule, DatePipe, RouterLink, DropdownComponent, DropdownOptionComponent, DateTimePickerComponent, ExportMenuComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    animations: [overlayBackdrop, modalPanel],
    template: `
    @if (visible) {
      <div class="modal-overlay" [@overlayBackdrop] (click)="onBackdropClick($event)">
        <div class="modal mnt-records-modal" [@modalPanel] role="dialog" aria-modal="true" aria-label="Station MNT Records" (click)="$event.stopPropagation()">
          <div class="modal-header">
            <div>
              <h3>{{ stationTitle }} · Maintenance records</h3>
              <p class="mr-sub">Rapid Preventive (Gray) &amp; Corrective / Fault (Red) Maintenance History</p>
            </div>
            <div class="mr-head-right">
              @if (simulatorId) {
                <app-export-menu
                  [endpoint]="'simulators/' + simulatorId"
                  [filename]="exportFilename"
                  [params]="exportParams"
                  [includeDateRange]="false"
                  label="Export">
                </app-export-menu>
              }
              @if (simulatorId) {
                <a
                  class="btn btn-secondary btn-sm"
                  [routerLink]="['/test-devices']"
                  [queryParams]="{ id: simulatorId, tab: 'overview' }"
                  (click)="close()">
                  <span class="btn-icon">devices</span> Open Device
                </a>
              }
              @if (simulatorId) {
                <a
                  class="btn btn-secondary btn-sm"
                  [routerLink]="['/maintenance']"
                  [queryParams]="{ simulatorId: simulatorId }"
                  (click)="close()">
                  <span class="btn-icon">open_in_new</span> Full Maintenance
                </a>
              }
              <button type="button" class="btn btn-ghost btn-icon-only" (click)="close()" title="Close">
                <span class="btn-icon">close</span>
              </button>
            </div>
          </div>
          <div class="modal-body">
            <!-- Rapid Device Hours & Replaced Components Overview -->
            @if (data && !loading) {
              <div class="mr-overview-box">
                @if (data.hours_summary; as hs) {
                  <div class="mr-hours-strip mr-num">
                    <div class="mr-hours-cell">
                      <span class="mr-hours-lbl">Power-On ({{ hs.power_schedule_label || '24/5' }})</span>
                      <strong class="mr-hours-val">{{ hs.effective_power_on_hours | number:'1.0-1' }}h</strong>
                    </div>
                    <div class="mr-hours-cell">
                      <span class="mr-hours-lbl">Actual Testing</span>
                      <strong class="mr-hours-val is-test">{{ hs.testing_hours | number:'1.0-1' }}h</strong>
                    </div>
                    <div class="mr-hours-cell">
                      <span class="mr-hours-lbl">Standby</span>
                      <strong class="mr-hours-val">{{ hs.standby_hours | number:'1.0-1' }}h</strong>
                    </div>
                    <div class="mr-hours-cell">
                      <span class="mr-hours-lbl">Offline (NA)</span>
                      <strong class="mr-hours-val is-off">{{ hs.offline_hours | number:'1.0-1' }}h</strong>
                    </div>
                  </div>
                }
                @if (data.replaced_components; as comps) {
                  <div class="mr-repl-strip">
                    @if (comps.length > 0) {
                      <button type="button"
                        class="mr-repl-toggle-bar"
                        [attr.aria-expanded]="showReplacedParts"
                        (click)="showReplacedParts = !showReplacedParts">
                        <div class="mr-repl-bar-left">
                          <span class="mr-repl-title">Replaced Components ({{ comps.length }})</span>
                          @if (!showReplacedParts) {
                            <span class="mr-repl-preview">
                              {{ comps[0].name }}@if (comps[1]) {
                              , {{ comps[1].name }}
                              }@if (comps.length > 2) {
                              (+{{ comps.length - 2 }} more)
                            }
                          </span>
                        }
                      </div>
                      <span class="mr-repl-action">
                        {{ showReplacedParts ? 'Hide' : 'Show' }}
                        <span class="mat-i">{{ showReplacedParts ? 'expand_less' : 'expand_more' }}</span>
                      </span>
                    </button>
                    @if (showReplacedParts) {
                      <div class="mr-repl-table-wrap">
                        <table class="mr-repl-table mr-num">
                          <thead>
                            <tr>
                              <th>Component</th>
                              <th>Installed</th>
                              <th>Hours Since Swap</th>
                              <th>Serial (S/N)</th>
                            </tr>
                          </thead>
                          <tbody>
                            @for (c of comps; track c) {
                              <tr>
                                <td>
                                  <strong>{{ c.name }}</strong>
                                  @if (c.is_recent) {
                                    <span class="mr-badge-new">NEW</span>
                                  }
                                  @if ((c.replacement_count || 1) > 1) {
                                    <span class="mr-badge-cnt">×{{ c.replacement_count }}</span>
                                  }
                                </td>
                                <td>
                                  <span>{{ c.installed_at ? (c.installed_at | date:'dd MMM yyyy') : '—' }}</span>
                                  @if (c.installed_at) {
                                    <span class="mr-muted-sub"> · {{ formatElapsedSince(c) }}</span>
                                  }
                                </td>
                                <td>
                                  <span>Power-on: <strong>{{ (c.component_hours?.effective_power_on_hours || 0) | number:'1.0-0' }}h</strong></span>
                                  <span class="mr-muted-sub"> · Testing: {{ (c.component_hours?.testing_hours || 0) | number:'1.0-1' }}h</span>
                                </td>
                                <td [title]="(c.previous_serial_number || '—') + ' -> ' + (c.serial_number || '—')">
                                  {{ c.serial_number || c.previous_serial_number || '—' }}
                                </td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      </div>
                    }
                  } @else {
                    <div class="mr-repl-empty">All components remain original since delivery.</div>
                  }
                </div>
              }
            </div>
          }
          <!-- Controls & Year Filter + Summary Pills -->
          <div class="mr-toolbar">
            <div class="mr-year-chips">
              <button type="button"
                class="mr-year-btn"
                [class.active]="selectedYear === 'ALL'"
                (click)="changeYear('ALL')">
                All Years
              </button>
              @for (yr of availableYears; track yr) {
                <button
                  type="button"
                  class="mr-year-btn mr-num"
                  [class.active]="selectedYear === yr"
                  (click)="changeYear(yr)">
                  {{ yr }}
                </button>
              }
            </div>
            <div class="mr-actions">
              @if (data) {
                <div class="mr-summary-pills mr-num">
                  <span class="mr-pill is-prev">Preventive: {{ data.counts.preventive }}</span>
                  <span class="mr-pill is-corr">Corrective / Fault: {{ data.counts.corrective }}</span>
                  <span class="mr-pill is-tot">Downtime: {{ data.counts.total_downtime_hours }}h</span>
                </div>
              }
              @if (auth.canWrite) {
                <button type="button" class="btn btn-primary btn-sm" (click)="showQuickForm = !showQuickForm">
                  <span class="btn-icon">{{ showQuickForm ? 'expand_less' : 'add' }}</span>
                  {{ showQuickForm ? 'Hide Form' : 'Quick Log MNT' }}
                </button>
              }
            </div>
          </div>
          <!-- Inline Quick MNT Form -->
          @if (auth.canWrite && showQuickForm) {
            <div class="mr-quick-form">
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Record Classification</label>
                  <app-dropdown class="form-control" [(ngModel)]="quickForm.type" ariaLabel="Record Classification">
                    <app-dropdown-option value="PREVENTIVE">Preventive (Routine / Lubrication / Check)</app-dropdown-option>
                    <app-dropdown-option value="CORRECTIVE">Corrective (Fault / Repair / Power Issue)</app-dropdown-option>
                  </app-dropdown>
                </div>
                <div class="form-group">
                  <label class="form-label">Summary Title *</label>
                  <input class="form-control" [(ngModel)]="quickForm.title" placeholder="e.g. Lubrication of pedals or New PSU installed" />
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Scheduled / Event Date &amp; Time</label>
                  <app-datetime-picker
                    class="form-control"
                    mode="datetime"
                    [clearable]="false"
                    ariaLabel="Event Date and Time"
                    [(ngModel)]="quickForm.scheduledDate">
                  </app-datetime-picker>
                </div>
                <div class="form-group">
                  <label class="form-label">Downtime Hours</label>
                  <input type="number" step="0.25" min="0" class="form-control mr-num" [(ngModel)]="quickForm.downtime_hours" />
                </div>
              </div>
              <div class="form-group" style="margin-bottom:10px">
                <label class="form-label">Notes / Resolution</label>
                <textarea class="form-control" rows="2" [(ngModel)]="quickForm.description" placeholder="Action performed, replaced LRU, or corrective findings..."></textarea>
              </div>
              <label class="mr-repl-toggle">
                <input type="checkbox" [(ngModel)]="quickForm.component_replaced" />
                <span>Component replaced (auto-updates Subsystems &amp; Fleet tracker + resets component hours)</span>
              </label>
              @if (quickForm.component_replaced) {
                <div class="mr-repl-fields">
                  <div class="form-row">
                    <div class="form-group">
                      <label class="form-label">Replaced Component Name *</label>
                      <app-dropdown class="form-control"
                        [(ngModel)]="quickForm.component_name"
                        [searchable]="true"
                        [creatable]="true"
                        searchPlaceholder="Search or type component (e.g. Camera PSU (PoE))…"
                        createLabel="Add component name"
                        createPlaceholder="e.g. Camera PSU (PoE)"
                        (createOption)="onCreateQuickComponentName($event)"
                        placeholder="— Select or type component —">
                        @for (name of (data?.known_component_names || []); track name) {
                          <app-dropdown-option
                            [ngValue]="name"
                            [searchText]="name">
                            {{ name }}
                          </app-dropdown-option>
                        }
                      </app-dropdown>
                    </div>
                    <div class="form-group">
                      <label class="form-label">Subsystem Category</label>
                      <app-dropdown class="form-control" [(ngModel)]="quickForm.subsystem_code" ariaLabel="Subsystem Category">
                        @for (opt of deviceSubsystemOptions; track opt) {
                          <app-dropdown-option [ngValue]="opt.code">
                            {{ opt.label }}
                          </app-dropdown-option>
                        }
                      </app-dropdown>
                    </div>
                  </div>
                  <div class="mr-sn-row">
                    <div class="form-group">
                      <label class="form-label">Part Number (P/N)</label>
                      <input class="form-control mr-num" [(ngModel)]="quickForm.part_number" placeholder="Optional P/N" />
                    </div>
                    <div class="form-group">
                      <label class="form-label">Removed S/N (Old)</label>
                      <input class="form-control mr-num" [(ngModel)]="quickForm.broken_serial_number" placeholder="Failed unit S/N" />
                    </div>
                    <div class="form-group">
                      <label class="form-label">Installed S/N (New)</label>
                      <input class="form-control mr-num" [(ngModel)]="quickForm.new_serial_number" placeholder="New unit S/N" />
                    </div>
                  </div>
                </div>
              }
              <div class="mr-quick-actions">
                <button type="button" class="btn btn-ghost btn-sm" (click)="showQuickForm = false">Cancel</button>
                <button type="button" class="btn btn-primary btn-sm" [disabled]="savingQuick || !quickForm.title.trim() || (quickForm.component_replaced && !quickForm.component_name.trim())" (click)="submitQuickMnt()">
                  {{ savingQuick ? 'Saving…' : 'Save Maintenance Entry' }}
                </button>
              </div>
            </div>
          }
          <!-- Loading / Empty -->
          @if (loading) {
            <div class="mr-state">Loading station maintenance records...</div>
          }
          @if (!loading && records.length === 0) {
            <div class="mr-state">
              No maintenance records found for {{ stationTitle }} in {{ selectedYear === 'ALL' ? 'any year' : selectedYear }}.
            </div>
          }
          <!-- Records Timeline List (Gray Preventive vs Red Corrective) -->
          @if (!loading && records.length > 0) {
            <div class="mr-list">
              @for (rec of records; track trackById($index, rec)) {
                <article
                  class="mr-row"
                  [class.is-corrective]="rec.is_corrective"
                  [class.is-preventive]="!rec.is_corrective">
                  <div class="mr-row-head">
                    <div class="mr-row-badges">
                      <span class="mr-kind-badge" [class.corr]="rec.is_corrective" [class.prev]="!rec.is_corrective">
                        {{ rec.is_corrective ? 'CORRECTIVE / FAULT' : 'PREVENTIVE' }}
                      </span>
                      <span class="mr-date-pill mr-num">
                        {{ rec.scheduled_date | date:'dd MMM yyyy' }}
                        @if (rec.time_window) {
                          · {{ rec.time_window }}
                        }
                      </span>
                      @if (rec.downtime_hours && rec.downtime_hours > 0) {
                        <span class="mr-dt-pill mr-num">
                          {{ rec.downtime_hours }}h down
                        </span>
                      }
                      @if ($any(rec).component_name) {
                        <span class="mr-comp-pill">
                          Replaced: {{ $any(rec).component_name }}
                        </span>
                      }
                      <span class="mr-status-tag">{{ rec.status }}</span>
                    </div>
                    <a class="mr-full-link"
                      [routerLink]="['/maintenance']"
                      [queryParams]="{ simulatorId: simulatorId, search: rec.title }"
                      (click)="close()"
                      title="Open full Work Order in Maintenance module">
                      Full Report <span class="mat-i" style="font-size:14px">arrow_outward</span>
                    </a>
                  </div>
                  <div class="mr-row-title">{{ rec.title }}</div>
                  @if ($any(rec).part_number || $any(rec).broken_serial_number || $any(rec).new_serial_number) {
                    <div class="mr-row-findings mr-num">
                      @if ($any(rec).part_number) {
                        <strong>P/N:</strong> {{ $any(rec).part_number }}
                      }
                      @if ($any(rec).part_number && ($any(rec).broken_serial_number || $any(rec).new_serial_number)) {
                        ·
                      }
                      @if ($any(rec).broken_serial_number || $any(rec).new_serial_number) {
                        <strong>S/N:</strong> {{ $any(rec).broken_serial_number || '—' }} &rarr; {{ $any(rec).new_serial_number || '—' }}
                      }
                    </div>
                  }
                  @if (rec.description) {
                    <div class="mr-row-desc">{{ rec.description }}</div>
                  }
                  @if (rec.findings) {
                    <div class="mr-row-findings">
                      <strong>Resolution:</strong> {{ rec.findings }}
                    </div>
                  }
                </article>
              }
            </div>
          }
        </div>
      </div>
    </div>
    }
    `,
    styles: [`
    .mnt-records-modal {
      max-width: 860px;
      width: 95vw;
      font-family: var(--font-sans);
      overflow: visible;
    }
    .mnt-records-modal .modal-header {
      overflow: visible;
      position: relative;
      z-index: 4;
    }
    .mnt-records-modal .modal-body {
      max-height: calc(88vh - 88px);
      overflow-y: auto;
    }
    .mr-num { font-variant-numeric: tabular-nums; }
    .mr-sub { margin: 2px 0 0; font-size: 0.8rem; color: var(--text-muted); }
    .mr-head-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .mr-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 10px 12px;
      border-radius: var(--radius-md);
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      margin-bottom: 14px;
    }
    .mr-year-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .mr-year-btn {
      padding: 4px 10px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-secondary);
      font-family: var(--font-sans);
      font-size: 0.76rem;
      font-weight: 700;
      cursor: pointer;
      &.active { background: var(--primary); border-color: var(--primary); color: #fff; }
    }
    .mr-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .mr-summary-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .mr-pill {
      padding: 3px 8px;
      border-radius: var(--radius-pill);
      font-size: 0.72rem;
      font-weight: 700;
      &.is-prev { background: var(--surface-alt); color: var(--text-secondary); border: 1px solid var(--border-strong); }
      &.is-corr { background: var(--danger-bg); color: var(--danger); border: 1px solid var(--danger-border); }
      &.is-tot  { background: var(--primary-soft); color: var(--text-secondary); border: 1px solid var(--primary-border); }
    }
    .mr-quick-form {
      padding: 12px 14px;
      border-radius: var(--radius-md);
      background: var(--primary-soft);
      border: 1px solid var(--primary-border);
      margin-bottom: 14px;
    }
    .mr-quick-actions { display: flex; justify-content: flex-end; gap: 8px; }
    .mr-overview-box {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-bottom: 12px;
      padding: 10px 12px;
      border-radius: var(--radius-md);
      background: var(--surface-subtle);
      border: 1px solid var(--border);
    }
    .mr-hours-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    .mr-hours-cell {
      padding: 6px 8px;
      border-radius: var(--radius-xs);
      background: var(--surface);
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .mr-hours-lbl { font-size: 0.67rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.03em; }
    .mr-hours-val { font-size: 0.92rem; font-weight: 800; color: var(--text-primary); }
    .mr-hours-val.is-test { color: #059669; }
    .mr-hours-val.is-off { color: #B91C1C; }
    .mr-repl-strip { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; border-top: 1px dashed var(--border); }
    .mr-repl-toggle-bar {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 6px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      cursor: pointer;
      font-family: var(--font-sans);
      text-align: left;
      &:hover { border-color: var(--primary); background: var(--surface-hover); }
    }
    .mr-repl-bar-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
    .mr-repl-title { font-size: 0.72rem; font-weight: 800; color: var(--text-secondary); letter-spacing: 0.02em; text-transform: uppercase; white-space: nowrap; }
    .mr-repl-preview { font-size: 0.74rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 420px; }
    .mr-repl-action { display: inline-flex; align-items: center; gap: 3px; font-size: 0.72rem; font-weight: 700; color: var(--primary); white-space: nowrap; .mat-i { font-family: var(--font-icon); font-style: normal; font-size: 16px; } }
    .mr-repl-table-wrap { max-height: 175px; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-xs); background: var(--surface); }
    .mr-repl-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.75rem;
      th, td { padding: 6px 8px; border-bottom: 1px solid var(--border-subtle); text-align: left; vertical-align: middle; }
      th { position: sticky; top: 0; background: var(--surface-subtle); font-size: 0.67rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
      tbody tr:last-child td { border-bottom: none; }
    }
    .mr-muted-sub { color: var(--text-muted); font-size: 0.71rem; }
    .mr-badge-new { margin-left: 5px; padding: 1px 5px; border-radius: 4px; background: var(--success-bg); color: var(--success); font-size: 0.64rem; font-weight: 800; }
    .mr-badge-cnt { margin-left: 4px; padding: 1px 5px; border-radius: 4px; background: var(--primary-soft); color: var(--text-secondary); font-size: 0.66rem; font-weight: 800; }
    .mr-repl-empty { font-size: 0.76rem; color: var(--text-muted); font-style: italic; }
    .mr-repl-toggle {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 8px;
      cursor: pointer;
    }
    .mr-repl-fields {
      padding: 10px 12px;
      border-radius: var(--radius-xs);
      background: var(--surface);
      border: 1px solid var(--primary-border);
      margin-bottom: 10px;
    }
    .mr-sn-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .mr-comp-pill {
      padding: 1px 6px;
      border-radius: 5px;
      background: #DBEAFE;
      color: #1E40AF;
      font-size: 0.7rem;
      font-weight: 700;
    }
    .mr-state { padding: 36px; text-align: center; color: var(--text-muted); font-size: 0.88rem; }
    .mr-list { display: flex; flex-direction: column; gap: 8px; max-height: 52vh; overflow-y: auto; }
    .mr-row {
      padding: 12px 14px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 4px;

      &.is-preventive {
        background: #F8FAFC;
        border-color: #E2E8F0;
      }
      &.is-corrective {
        background: #FEF2F2;
        border-color: #FECACA;
      }
    }
    .mr-row-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .mr-row-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .mr-kind-badge {
      padding: 2px 7px;
      border-radius: 5px;
      font-size: 0.67rem;
      font-weight: 800;
      &.prev { background: #E2E8F0; color: #334155; }
      &.corr { background: #DC2626; color: #FFFFFF; }
    }
    .mr-date-pill { font-size: 0.76rem; font-weight: 700; color: var(--text-primary); }
    .mr-dt-pill {
      padding: 1px 6px;
      border-radius: 5px;
      background: var(--surface-alt);
      font-size: 0.71rem;
      font-weight: 700;
      color: var(--text-secondary);
    }
    .mr-status-tag { font-size: 0.7rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; }
    .mr-full-link {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 0.76rem;
      font-weight: 700;
      color: var(--primary);
      text-decoration: none;
      &:hover { text-decoration: underline; }
    }
    .mr-row-title { font-size: 0.92rem; font-weight: 700; color: var(--text-primary); }
    .mr-row-desc { font-size: 0.81rem; color: var(--text-secondary); }
    .mr-row-findings { font-size: 0.78rem; color: var(--text-muted); margin-top: 2px; }
    @media (max-width: 768px) {
      .mr-year-btn,
      .mr-repl-toggle-bar {
        min-height: 36px;
      }
    }
    @media (max-width: 640px) {
      .mnt-records-modal { width: 100%; max-width: 100%; }
      .mnt-records-modal .modal-header { flex-wrap: wrap; gap: 10px; }
      .mr-head-right {
        width: 100%;
        .btn-icon-only { margin-left: auto; }
      }
      .mr-hours-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .mr-sn-row { grid-template-columns: 1fr; }
      .mr-repl-preview { max-width: 100%; }
      .mr-repl-table { min-width: 480px; }
      .mr-list { max-height: none; overflow-y: visible; }
    }
  `]
})
export class StationMntRecordsModalComponent implements OnDestroy {
  private readonly destroy$ = new Subject<void>();
  private loadSeq = 0;

  @Output() mutated = new EventEmitter<void>();

  visible = false;
  loading = false;
  simulatorId: number | null = null;
  stationTitle = '';
  selectedYear: number | 'ALL' = new Date().getFullYear();
  availableYears: number[] = [new Date().getFullYear()];
  data: SimulatorMntRecordsResponse | null = null;
  records: SimulatorMntRecord[] = [];

  showReplacedParts = false;
  showQuickForm = false;
  savingQuick = false;
  readonly deviceSubsystemOptions = DEVICE_SUBSYSTEM_OPTIONS;
  quickForm = this.emptyQuickForm();

  constructor(
    public auth: AuthService,
    private api: ApiService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (hasBlockingTopOverlay()) {
      return;
    }
    if (this.visible) this.close();
  }

  private emptyQuickForm() {
    return {
      type: 'CORRECTIVE' as 'PREVENTIVE' | 'CORRECTIVE',
      title: '',
      scheduledDate: new Date() as Date | null,
      downtime_hours: 1,
      description: '',
      component_replaced: false,
      component_name: '',
      subsystem_code: 'COMPONENT' as SimulatorSubsystemCode,
      part_number: '',
      broken_serial_number: '',
      new_serial_number: ''
    };
  }

  onCreateQuickComponentName(label: string): void {
    const clean = label.trim();
    if (!clean) return;
    if (this.data) {
      const existing = this.data.known_component_names || [];
      if (!existing.some(k => k.toLowerCase() === clean.toLowerCase())) {
        this.data = { ...this.data, known_component_names: [clean, ...existing] };
      }
    }
    this.quickForm.component_name = clean;
    this.cdr.markForCheck();
  }

  open(simulatorId: number, stationLabel?: string): void {
    this.simulatorId = simulatorId;
    this.stationTitle = stationLabel || `Station #${simulatorId}`;
    this.selectedYear = new Date().getFullYear();
    this.showReplacedParts = false;
    this.showQuickForm = false;
    this.quickForm = this.emptyQuickForm();
    this.visible = true;
    this.loadRecords();
  }

  formatElapsedSince(c: any): string {
    if (!c?.installed_at) {
      return c?.days_since_install != null ? `${c.days_since_install}d ago` : '';
    }
    const instMs = new Date(c.installed_at).getTime();
    if (Number.isNaN(instMs)) {
      return c?.days_since_install != null ? `${c.days_since_install}d ago` : '';
    }
    const diffHours = Math.max(0, Math.floor((Date.now() - instMs) / 3600000));
    if (diffHours < 1) return 'just now';
    if (diffHours < 24) return `${diffHours}h ago`;
    return `${c.days_since_install ?? Math.floor(diffHours / 24)}d ago`;
  }

  close(): void {
    this.visible = false;
    this.cdr.markForCheck();
  }

  onBackdropClick(e: MouseEvent): void {
    if ((e.target as HTMLElement).classList.contains('modal-overlay')) {
      this.close();
    }
  }

  get exportFilename(): string {
    const slug = (this.stationTitle || 'station')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `mnt_records_${slug || 'station'}`;
  }

  get exportParams(): Record<string, string | number> {
    return { year: this.selectedYear };
  }

  changeYear(yr: number | 'ALL'): void {
    this.selectedYear = yr;
    this.loadRecords();
  }

  loadRecords(): void {
    if (!this.simulatorId) return;
    const seq = ++this.loadSeq;
    this.loading = true;
    this.cdr.markForCheck();

    const params: Record<string, any> = {};
    if (this.selectedYear !== 'ALL') {
      params['year'] = this.selectedYear;
    }

    this.api.get<any>(`/simulators/${this.simulatorId}/mnt-records`, params).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        if (seq !== this.loadSeq) return;
        const d: SimulatorMntRecordsResponse | null = res?.data || null;
        this.data = d;
        this.records = d?.records || [];
        if (d?.simulator?.name) {
          this.stationTitle = d.simulator.name;
        }
        const curYr = new Date().getFullYear();
        const yrs = new Set<number>([curYr, ...(d?.availableYears || [])]);
        this.availableYears = [...yrs].sort((a, b) => b - a);
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.loadSeq) return;
        this.loading = false;
        this.toast.error('Failed to load maintenance history.');
        this.cdr.markForCheck();
      }
    });
  }

  submitQuickMnt(): void {
    if (!this.simulatorId || this.savingQuick || !this.quickForm.title.trim()) return;
    this.savingQuick = true;
    this.cdr.markForCheck();

    const isCorr = this.quickForm.type === 'CORRECTIVE';
    const replacedName = this.quickForm.component_replaced ? this.quickForm.component_name.trim() : '';
    const partNumber = this.quickForm.part_number.trim() || null;
    const brokenSerial = this.quickForm.broken_serial_number.trim() || null;
    const newSerial = this.quickForm.new_serial_number.trim() || null;
    const payload: Record<string, any> = {
      simulator_id: this.simulatorId,
      type: this.quickForm.type,
      title: this.quickForm.title.trim(),
      description: this.quickForm.description.trim() || this.quickForm.title.trim(),
      status: 'COMPLETED',
      priority: isCorr ? 'HIGH' : 'LOW',
      severity: isCorr ? 'DEGRADED' : 'MINOR',
      is_snag: isCorr,
      scheduled_date: (this.quickForm.scheduledDate || new Date()).toISOString(),
      downtime_hours: Number(this.quickForm.downtime_hours || 0),
      ...(replacedName ? {
        subsystem_code: this.quickForm.subsystem_code || 'COMPONENT',
        component_name: replacedName,
        part_number: partNumber,
        broken_serial_number: brokenSerial,
        new_serial_number: newSerial,
        replaced_components: [{
          name: replacedName,
          subsystem_code: this.quickForm.subsystem_code || 'COMPONENT',
          part_number: partNumber,
          previous_serial_number: brokenSerial,
          serial_number: newSerial,
          replacement_reason: this.quickForm.description.trim() || this.quickForm.title.trim()
        }]
      } : {})
    };

    this.api.post<any>('/maintenance', payload).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.savingQuick = false;
        this.showQuickForm = false;
        this.quickForm = this.emptyQuickForm();
        this.toast.success('Maintenance record saved.');
        this.loadRecords();
        this.mutated.emit();
      },
      error: (err: any) => {
        this.savingQuick = false;
        this.toast.error(err?.error?.message || 'Unable to save maintenance record.');
        this.cdr.markForCheck();
      }
    });
  }

  trackById(_: number, rec: SimulatorMntRecord): number {
    return rec.id;
  }
}
