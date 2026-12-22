// =============================================================================
// shared/animations/smart-animations.ts — SMaRT 2027 Motion Primitives
// =============================================================================
import {
  animate,
  animateChild,
  group,
  query,
  stagger,
  style,
  transition,
  trigger
} from '@angular/animations';

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';
const EASE_SPRING = 'cubic-bezier(0.34, 1.28, 0.64, 1)';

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
    group([
      animate(`180ms ${EASE_OUT}`, style({ opacity: 1 })),
      query('@*', animateChild(), { optional: true })
    ])
  ]),
  transition(':leave', [
    group([
      animate(`160ms ${EASE_IN}`, style({ opacity: 0 })),
      query('@*', animateChild(), { optional: true })
    ])
  ])
]);

export const modalPanelAnimation = trigger('modalPanel', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.96)' }),
    animate(`240ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.975)' }))
  ])
]);

export const collapseExpandAnimation = trigger('collapseExpand', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, -6px, 0) scaleY(0.98)', transformOrigin: 'top center' }),
    animate(`220ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scaleY(1)' }))
  ]),
  transition(':leave', [
    animate(`140ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, -4px, 0) scaleY(0.98)', transformOrigin: 'top center' }))
  ])
]);

export const chipPopAnimation = trigger('chipPop', [
  transition(':enter', [
    style({ opacity: 0, transform: 'scale(0.88)' }),
    animate(`180ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'scale(1)' }))
  ]),
  transition(':leave', [
    animate(`120ms ${EASE_IN}`, style({ opacity: 0, transform: 'scale(0.9)' }))
  ])
]);

export const staggerFadeUpAnimation = trigger('staggerFadeUp', [
  transition('* => *', [
    query(':enter', [
      style({ opacity: 0, transform: 'translate3d(0, 10px, 0)' }),
      stagger(35, [
        animate(`240ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
      ])
    ], { optional: true })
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
