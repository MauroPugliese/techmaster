// =============================================================================
// shared/animations/angular-animations.ts — Reusable MC2 UI Angular Triggers
// =============================================================================
import {
  animate,
  animateChild,
  group,
  keyframes,
  query,
  stagger,
  style,
  transition,
  trigger
} from '@angular/animations';

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';
const EASE_SPRING = 'cubic-bezier(0.34, 1.32, 0.64, 1)';
const EASE_SPRING_SOFT = 'cubic-bezier(0.22, 1.16, 0.36, 1)';

/**
 * Directional route / view cross-slide fallback (when View Transitions API is skipped).
 */
export const routeTransition = trigger('routeTransition', [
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
          animate(`140ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, -6px, 0)' }))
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
            transform: 'translate3d(0, 10px, 0)'
          }),
          animate(`240ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
        ],
        { optional: true }
      )
    ])
  ])
]);

/**
 * Smooth upward reveal for inline panels, banners, and sub-sections.
 */
export const fadeSlideUp = trigger('fadeSlideUp', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, 10px, 0)' }),
    animate(`240ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, -6px, 0)' }))
  ])
]);

/**
 * Spring scale entrance for dialogs, cards, command palettes, and confirm modals.
 */
export const scaleSpringIn = trigger('scaleSpringIn', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.955)' }),
    animate(`260ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.975)' }))
  ])
]);

/**
 * Side drawer horizontal slide.
 */
export const slideDrawer = trigger('slideDrawer', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(32px, 0, 0)' }),
    animate(`260ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
  ]),
  transition(':leave', [
    animate(`160ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(24px, 0, 0)' }))
  ])
]);

/**
 * Expand/collapse accordion reveal (height + opacity, safe GPU fallback).
 */
export const expandCollapse = trigger('expandCollapse', [
  transition(':enter', [
    style({ height: '0px', opacity: 0, overflow: 'hidden', transform: 'translate3d(0, -4px, 0)' }),
    animate(
      `240ms ${EASE_OUT}`,
      style({ height: '*', opacity: 1, overflow: 'hidden', transform: 'translate3d(0, 0, 0)' })
    )
  ]),
  transition(':leave', [
    style({ height: '*', opacity: 1, overflow: 'hidden' }),
    animate(
      `170ms ${EASE_IN}`,
      style({ height: '0px', opacity: 0, overflow: 'hidden', transform: 'translate3d(0, -4px, 0)' })
    )
  ])
]);

/**
 * Staggered list entrance for small/medium dynamic arrays.
 */
export const staggerList = trigger('staggerList', [
  transition('* => *', [
    query(
      ':enter',
      [
        style({ opacity: 0, transform: 'translate3d(0, 10px, 0)' }),
        stagger(36, [
          animate(`240ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
        ])
      ],
      { optional: true }
    )
  ])
]);

/**
 * Bouncy chip/tag pop-in and crisp fade-out.
 */
export const chipPop = trigger('chipPop', [
  transition(':enter', [
    style({ opacity: 0, transform: 'scale(0.84)' }),
    animate(`200ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'scale(1)' }))
  ]),
  transition(':leave', [
    animate(`120ms ${EASE_IN}`, style({ opacity: 0, transform: 'scale(0.88)' }))
  ])
]);

/**
 * Crisp horizontal shake for invalid form submissions. Bind to an incrementing counter.
 */
export const shakeError = trigger('shakeError', [
  transition(':increment', [
    animate(
      '360ms ease-out',
      keyframes([
        style({ transform: 'translate3d(0, 0, 0)', offset: 0 }),
        style({ transform: 'translate3d(-7px, 0, 0)', offset: 0.16 }),
        style({ transform: 'translate3d(6px, 0, 0)', offset: 0.34 }),
        style({ transform: 'translate3d(-5px, 0, 0)', offset: 0.52 }),
        style({ transform: 'translate3d(4px, 0, 0)', offset: 0.7 }),
        style({ transform: 'translate3d(-2px, 0, 0)', offset: 0.86 }),
        style({ transform: 'translate3d(0, 0, 0)', offset: 1 })
      ])
    )
  ])
]);

/**
 * Dynamic Island floating dock pop-up & settle.
 */
export const islandPop = trigger('islandPop', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, 22px, 0) scale(0.92)' }),
    animate(`300ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`170ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.94)' }))
  ])
]);

export const overlayBackdrop = trigger('overlayBackdrop', [
  transition(':enter', [
    style({ opacity: 0 }),
    group([
      animate(`190ms ${EASE_OUT}`, style({ opacity: 1 })),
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

export const modalPanel = trigger('modalPanel', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, 16px, 0) scale(0.955)' }),
    animate(`260ms ${EASE_SPRING}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.975)' }))
  ])
]);

export const collapseExpand = trigger('collapseExpand', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, -6px, 0) scaleY(0.98)', transformOrigin: 'top center' }),
    animate(`220ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scaleY(1)' }))
  ]),
  transition(':leave', [
    animate(`140ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, -4px, 0) scaleY(0.98)', transformOrigin: 'top center' }))
  ])
]);

export const drawerSlide = trigger('drawerSlide', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(28px, 0, 0)' }),
    animate(`250ms ${EASE_OUT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0)' }))
  ]),
  transition(':leave', [
    animate(`150ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(20px, 0, 0)' }))
  ])
]);

export const sheetSlide = trigger('sheetSlide', [
  transition(':enter', [
    style({ transform: 'translate3d(0, 100%, 0)' }),
    animate(`260ms ${EASE_SPRING_SOFT}`, style({ transform: 'translate3d(0, 0, 0)' }))
  ]),
  transition(':leave', [
    animate(`160ms ${EASE_IN}`, style({ transform: 'translate3d(0, 100%, 0)' }))
  ])
]);

export const popover = trigger('popover', [
  transition(':enter', [
    style({ opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.97)' }),
    animate(`170ms ${EASE_SPRING_SOFT}`, style({ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }))
  ]),
  transition(':leave', [
    animate(`110ms ${EASE_IN}`, style({ opacity: 0, transform: 'translate3d(0, -4px, 0) scale(0.985)' }))
  ])
]);
