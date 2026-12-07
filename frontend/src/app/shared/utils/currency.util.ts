// =============================================================================
// currency.util.ts — Global & Per-Record EUR / USD Currency Helper
// =============================================================================
import { BehaviorSubject } from 'rxjs';

export type CurrencyCode = 'EUR' | 'USD';

const STORAGE_KEY = 'smart_currency';

function loadInitialCurrency(): CurrencyCode {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw && raw.trim().toUpperCase() === 'USD') return 'USD';
  } catch {
    // Ignore storage restriction
  }
  return 'EUR';
}

const currencySubject = new BehaviorSubject<CurrencyCode>(loadInitialCurrency());

/** Observable stream emitting whenever global display currency changes. */
export const currencyChanges$ = currencySubject.asObservable();

export function normalizeCurrency(raw?: string | null, fallback?: CurrencyCode): CurrencyCode {
  const up = String(raw || '').trim().toUpperCase();
  if (up === 'USD') return 'USD';
  if (up === 'EUR') return 'EUR';
  return fallback || currencySubject.value || 'EUR';
}

export function getPreferredCurrency(): CurrencyCode {
  return currencySubject.value;
}

export function setPreferredCurrency(code: CurrencyCode): void {
  const normalized = normalizeCurrency(code, 'EUR');
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage failure
  }
  if (currencySubject.value !== normalized) {
    currencySubject.next(normalized);
  }
}

export function currencySymbol(code?: CurrencyCode | string | null): '€' | '$' {
  return normalizeCurrency(code) === 'USD' ? '$' : '€';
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
