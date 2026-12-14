// src/SHARED_LIB/CHROME_UI/index.ts

/**
 * ============================================================================
 * CHROME_UI SUB-BARREL EXPORT
 * Single Responsibility: Clean public facade re-exporting Phosphor Icon
 * Provider & Named Glyphs, Design-System Button, Capsule Segmented Control,
 * Theme Toggle Switch, Workspace PageBar, and PageInfo Glossary & Dialog
 * with zero duplicate type collisions.
 * ============================================================================
 */

export * from './ICONS_PROVIDER';
export * from './BUTTON_UI';
export * from './CAPSULE_SEGMENTED';
export * from './THEME_TOGGLE_UI';
export * from './PAGE_BAR';
export * from './PAGE_INFO_CONTENT';
export {
  type PageInfoDialogProps,
  PageInfoDialog,
  type PageInfoProps,
  PageInfo,
} from './PAGE_INFO_DIALOG';