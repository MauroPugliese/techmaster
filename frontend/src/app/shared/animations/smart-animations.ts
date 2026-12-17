// =============================================================================
// shared/animations/smart-animations.ts — Outcrowd-Aligned Route & View Motion
// =============================================================================
import {
  animate,
  group,
  query,
  style,
  transition,
  trigger
} from '@angular/animations';

/**
 * Smooth GPU-composited route transition matching Outcrowd timing (380ms Out-Expo enter,
 * 160ms fast leave). Leaves are positioned absolutely and both states force block display
 * so routed hosts without explicit :host styles still animate cleanly.
 */
export const routeTransitionAnimation = trigger('routeTransition', [
  transition('* <=> *', [
    group([
      query(
        ':leave',
        [
          style({
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            width: '100%',
            display: 'block',
            zIndex: 0,
            pointerEvents: 'none'
          }),
          animate(
            '160ms cubic-bezier(0.4, 0, 1, 1)',
            style({ opacity: 0, transform: 'translateY(-14px) scale(0.992)' })
          )
        ],
        { optional: true }
      ),
      query(
        ':enter',
        [
          style({
            display: 'block',
            width: '100%',
            opacity: 0,
            transform: 'translateY(22px) scale(0.992)'
          }),
          animate(
            '380ms 35ms cubic-bezier(0.16, 1, 0.3, 1)',
            style({ opacity: 1, transform: 'translateY(0) scale(1)' })
          )
        ],
        { optional: true }
      )
    ])
  ])
]);

export function reducedMotionEnabled(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
