export interface PasswordStrengthResult {
  score: number; // 0..4
  label: string;
  color: string;
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
  };
  valid: boolean;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const pwd = String(password || '');
  const checks = {
    minLength: pwd.length >= 8,
    hasUpper: /[A-Z]/.test(pwd),
    hasLower: /[a-z]/.test(pwd),
    hasNumber: /\d/.test(pwd),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const valid = checks.minLength && checks.hasUpper && checks.hasLower && checks.hasNumber;

  if (!pwd) {
    return { score: 0, label: 'Enter a password', color: 'var(--text-subtle)', checks, valid: false };
  }
  if (score <= 1) {
    return { score, label: 'Weak', color: '#EF4444', checks, valid };
  }
  if (score === 2) {
    return { score, label: 'Fair', color: '#F59E0B', checks, valid };
  }
  if (score === 3) {
    return { score, label: 'Almost ready', color: '#0288D1', checks, valid };
  }
  return { score, label: 'Strong', color: '#10B981', checks, valid };
}
