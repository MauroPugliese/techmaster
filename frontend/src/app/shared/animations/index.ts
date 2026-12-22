// =============================================================================
// shared/animations/index.ts — Unified SMaRT 2027 MC2 UI Motion Barrel
// =============================================================================
export * from './motion-tokens';
export * from './angular-animations';
export {
  routeTransitionAnimation,
  overlayBackdropAnimation,
  modalPanelAnimation,
  collapseExpandAnimation,
  chipPopAnimation,
  staggerFadeUpAnimation,
  drawerSlideAnimation,
  sheetSlideAnimation,
  popoverAnimation,
  reducedMotionEnabled,
  supportsViewTransitions,
  preferredScrollBehavior,
  watchReducedMotion
} from './smart-animations';

export { MotionEnterDirective } from './directives/motion-enter.directive';
export { MotionStaggerDirective } from './directives/motion-stagger.directive';
export { MotionHoverDirective } from './directives/motion-hover.directive';
export { MotionInViewDirective } from './directives/motion-in-view.directive';
export { MotionSpotlightDirective } from './directives/motion-spotlight.directive';
export { MotionTiltDirective } from './directives/motion-tilt.directive';
export { MotionMagneticDirective } from './directives/motion-magnetic.directive';
export { MotionCountUpDirective } from './directives/motion-count-up.directive';
export { MotionActiveIndicatorDirective } from './directives/motion-active-indicator.directive';
export { MotionCopyMorphDirective } from './directives/motion-copy-morph.directive';

import { MotionEnterDirective } from './directives/motion-enter.directive';
import { MotionStaggerDirective } from './directives/motion-stagger.directive';
import { MotionHoverDirective } from './directives/motion-hover.directive';
import { MotionInViewDirective } from './directives/motion-in-view.directive';
import { MotionSpotlightDirective } from './directives/motion-spotlight.directive';
import { MotionTiltDirective } from './directives/motion-tilt.directive';
import { MotionMagneticDirective } from './directives/motion-magnetic.directive';
import { MotionCountUpDirective } from './directives/motion-count-up.directive';
import { MotionActiveIndicatorDirective } from './directives/motion-active-indicator.directive';
import { MotionCopyMorphDirective } from './directives/motion-copy-morph.directive';

export const MOTION_DIRECTIVES = [
  MotionEnterDirective,
  MotionStaggerDirective,
  MotionHoverDirective,
  MotionInViewDirective,
  MotionSpotlightDirective,
  MotionTiltDirective,
  MotionMagneticDirective,
  MotionCountUpDirective,
  MotionActiveIndicatorDirective,
  MotionCopyMorphDirective
] as const;
