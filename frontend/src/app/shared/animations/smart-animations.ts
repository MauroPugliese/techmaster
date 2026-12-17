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
 * Smooth GPU-composited route transition matching Outcrowd timing (320ms Out-Expo enter,
 * 150ms fast leave). Leaves are positioned absolutely so entering views keep full width
 * for Chart.js canvases without vertical layout jumps.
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
            zIndex: 0,
            pointerEvents: 'none'
          }),
          animate(
            '150ms cubic-bezier(0.4, 0, 1, 1)',
            style({ opacity: 0, transform: 'translateY(-8px)' })
          )
        ],
        { optional: true }
      ),
      query(
        ':enter',
        [
          style({ opacity: 0, transform: 'translateY(14px)' }),
          animate(
            '320ms 30ms cubic-bezier(0.16, 1, 0.3, 1)',
            style({ opacity: 1, transform: 'translateY(0)' })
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
