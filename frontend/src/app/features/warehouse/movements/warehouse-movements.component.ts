import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  SimpleChanges
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { debounceTime, distinctUntilChanged, takeUntil } from 'rxjs/operators';
import { ApiService } from '../../../core/services/api.service';
import { DateFilterService } from '../../../core/services/date-filter.service';
import {
  MovementType,
  StockMovement,
  WarehouseMovementTypeCounts
} from '../../../core/models/interfaces';
import { DropdownComponent, DropdownOptionComponent } from '../../../shared/components/dropdown/dropdown.component';
import {
  MOVEMENT_TYPES,
  MovementReferenceLink,
  formatMovementDelta,
  formatMovementUser,
  getMovementTypeMeta,
  resolveMovementReferenceLink
} from '../warehouse-helpers';
import { SlidingTabsDirective } from '../../../shared/directives/sliding-tabs.directive';
import { MotionStaggerDirective } from '../../../shared/animations';

@Component({
  selector: 'app-warehouse-movements',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DropdownComponent, DropdownOptionComponent, SlidingTabsDirective, MotionStaggerDirective],
  templateUrl: './warehouse-movements.component.html',
  styleUrls: ['./warehouse-movements.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class WarehouseMovementsComponent implements OnInit, OnChanges, OnDestroy {
  @Input() refreshTick = 0;
  @Input() externalSearch = '';

  trackByMovementId(_: number, m: StockMovement): number {
    return m.id;
  }

  private destroy$ = new Subject<void>();
  private searchInput$ = new Subject<string>();
  private initialized = false;
  private loadSeq = 0;
  Math = Math;

  readonly movementTypes = MOVEMENT_TYPES;
  movements: StockMovement[] = [];
  typeCounts: WarehouseMovementTypeCounts = {
    ALL: 0,
    IN: 0,
    OUT: 0,
    TRANSFER: 0,
    ADJUSTMENT: 0,
    RETURN: 0
  };

  loading = true;
  search = '';
  typeFilter: 'ALL' | MovementType = 'ALL';
  page = 1;
  pageSize = 25;
  total = 0;
  readonly pageSizeOptions = [10, 25, 50, 100];

  constructor(
    private api: ApiService,
    private dateFilter: DateFilterService,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    if (this.externalSearch) {
      this.search = this.externalSearch;
    }

    this.searchInput$
      .pipe(debounceTime(280), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(val => {
        this.search = val;
        this.page = 1;
        this.loadMovements();
      });

    this.dateFilter.range$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.page = 1;
        this.loadMovements();
      });

    this.initialized = true;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.initialized && changes['externalSearch'] && !changes['externalSearch'].firstChange) {
      const nextSearch = this.externalSearch || '';
      if (this.search !== nextSearch) {
        this.search = nextSearch;
        this.page = 1;
        this.loadMovements();
        return;
      }
    }
    if (this.initialized && changes['refreshTick'] && !changes['refreshTick'].firstChange) {
      this.loadMovements();
    }
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadMovements(): void {
    const seq = ++this.loadSeq;
    this.loading = true;
    this.api.get<any>('/warehouse/movements', {
      type: this.typeFilter !== 'ALL' ? this.typeFilter : '',
      search: this.search.trim(),
      page: this.page,
      limit: this.pageSize
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: r => {
        if (seq !== this.loadSeq) return;
        this.movements = r?.data?.movements || [];
        this.total = r?.data?.total ?? 0;
        if (r?.data?.type_counts) {
          this.typeCounts = r.data.type_counts;
        }
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        if (seq !== this.loadSeq) return;
        this.loading = false;
        this.cdr.markForCheck();
      }
    });
  }

  onSearchModelChange(val: string): void {
    this.search = val;
    this.searchInput$.next(val);
  }

  clearSearch(): void {
    this.search = '';
    this.searchInput$.next('');
    this.page = 1;
    this.loadMovements();
  }

  setTypeFilter(type: 'ALL' | MovementType): void {
    this.typeFilter = type;
    this.page = 1;
    this.loadMovements();
  }

  getTypeCount(type: 'ALL' | MovementType): number {
    return this.typeCounts[type] ?? 0;
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.total / this.pageSize));
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.page = page;
    this.loadMovements();
  }

  onPageSizeChange(): void {
    this.page = 1;
    this.loadMovements();
  }

  movementMeta(type: MovementType) { return getMovementTypeMeta(type); }
  movementDelta(m: StockMovement): string { return formatMovementDelta(m); }
  movementUser(m: StockMovement): string { return formatMovementUser(m); }

  movementLink(m: StockMovement): MovementReferenceLink | null {
    return resolveMovementReferenceLink(m);
  }

  onMovementRowClick(m: StockMovement): void {
    const link = resolveMovementReferenceLink(m);
    if (!link) return;
    this.router.navigate(link.commands, { queryParams: link.queryParams });
  }
}
