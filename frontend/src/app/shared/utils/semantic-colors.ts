// =============================================================================
// shared/utils/semantic-colors.ts — CSS-Token-Backed Semantic Tone Helpers
// =============================================================================

export type SemanticTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface SemanticToneTokens {
  fg: string;
  bg: string;
  border: string;
}

export const SEMANTIC_TONE_TOKENS: Record<SemanticTone, SemanticToneTokens> = {
  primary: {
    fg: 'var(--primary)',
    bg: 'var(--primary-soft)',
    border: 'var(--primary-border)'
  },
  success: {
    fg: 'var(--success)',
    bg: 'var(--success-bg)',
    border: 'var(--success-border)'
  },
  warning: {
    fg: 'var(--warning)',
    bg: 'var(--warning-bg)',
    border: 'var(--warning-border)'
  },
  danger: {
    fg: 'var(--danger)',
    bg: 'var(--danger-bg)',
    border: 'var(--danger-border)'
  },
  info: {
    fg: 'var(--info)',
    bg: 'var(--info-bg)',
    border: 'var(--info-border)'
  },
  neutral: {
    fg: 'var(--text-secondary)',
    bg: 'var(--surface-alt)',
    border: 'var(--border)'
  }
};

export function semanticTone(tone: SemanticTone): SemanticToneTokens {
  return SEMANTIC_TONE_TOKENS[tone] || SEMANTIC_TONE_TOKENS.neutral;
}
