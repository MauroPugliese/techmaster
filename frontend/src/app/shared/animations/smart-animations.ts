// =============================================================================
// shared/animations/smart-animations.ts — SMaRT 2027 Motion Primitives
// =============================================================================
import {
  animate,
  group,
  query,
  style,
  transition,
  trigger
} from '@angular/animations';

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

/**
 * Fallback route transition when native View Transitions API is unavailable.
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
            `140ms ${EASE_IN}`,
            style({ opacity: 0, transform: 'translateY(-6px)' })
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
            transform: 'translateY(8px)'
          }),
          animate(
            `220ms ${EASE_OUT}`,
            style({ opacity: 1, transform: 'translateY(0)' })
          )
        ],
        { optional: true }
      )
    ])
  ])
]);

export const overlayBackdropAnimation = trigger('overlayBackdrop', [
  transition(':enter', [
    style({ opacity: 0 }),
    animate(`180ms ${EASE_OUT}`, style({ opacity: 1 }))
  ]),
  transition(':leave', [
    animate(`130ms ${EASE_IN}`, style({ opacity: 0 }))
  ])
]);

export const modalPanelAnimation = trigger('modalPanel', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateY(10px) scale(0.975)' }),
    animate(`220ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translateY(0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`140ms ${EASE_IN}`, style({ opacity: 0, transform: 'translateY(6px) scale(0.985)' }))
  ])
]);

export const drawerSlideAnimation = trigger('drawerSlide', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateX(28px)' }),
    animate(`240ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translateX(0)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translateX(20px)' }))
  ])
]);

export const sheetSlideAnimation = trigger('sheetSlide', [
  transition(':enter', [
    style({ transform: 'translateY(100%)' }),
    animate(`240ms ${EASE_OUT}`, style({ transform: 'translateY(0)' }))
  ]),
  transition(':leave', [
    animate(`160ms ${EASE_IN}`, style({ transform: 'translateY(100%)' }))
  ])
]);

export const popoverAnimation = trigger('popover', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translateY(-6px) scale(0.98)' }),
    animate(`160ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translateY(0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`110ms ${EASE_IN}`, style({ opacity: 0, transform: 'translateY(-4px) scale(0.985)' }))
  ])
]);

export function reducedMotionEnabled(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function supportsViewTransitions(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === 'function'
  );
}

export function preferredScrollBehavior(): ScrollBehavior {
  return reducedMotionEnabled() ? 'auto' : 'smooth';
}

export function watchReducedMotion(cb: (reduced: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onChange = (e: MediaQueryListEvent) => cb(e.matches);
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }
  mq.addListener(onChange);
  return () => mq.removeListener(onChange);
}
