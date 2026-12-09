// =============================================================================
// currency.util.ts — Global & Per-Record Euro Currency Helper
// =============================================================================
import { BehaviorSubject } from 'rxjs';

export type CurrencyCode = 'EUR' | 'USD';

const STORAGE_KEY = 'smart_currency';

function loadInitialCurrency(): CurrencyCode {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, 'EUR');
    }
  } catch {
    // Ignore storage restriction
  }
  return 'EUR';
}

const currencySubject = new BehaviorSubject<CurrencyCode>(loadInitialCurrency());

/** Observable stream emitting whenever global display currency changes. */
export const currencyChanges$ = currencySubject.asObservable();

export function normalizeCurrency(_raw?: string | null, _fallback?: CurrencyCode): CurrencyCode {
  return 'EUR';
}

export function getPreferredCurrency(): CurrencyCode {
  return 'EUR';
}

export function setPreferredCurrency(_code: CurrencyCode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, 'EUR');
    }
  } catch {
    // Ignore storage failure
  }
  if (currencySubject.value !== 'EUR') {
    currencySubject.next('EUR');
  }
}

export function currencySymbol(_code?: CurrencyCode | string | null): '€' {
  return '€';
}

export function formatCurrencyAmount(
  value: number | string | null | undefined,
  currency?: CurrencyCode | string | null,
  opts?: { compactLarge?: boolean; empty?: string }
): string {
  if (value === null || value === undefined || value === '') {
    return opts?.empty ?? '—';
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return opts?.empty ?? '—';
  }
  const sym = currencySymbol(currency);
  const useZeroDecimals = Boolean(opts?.compactLarge) && (Math.abs(num) >= 1000 || Number.isInteger(num));
  const decimals = useZeroDecimals ? 0 : 2;
  return sym + num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}
