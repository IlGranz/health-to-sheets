// The Quiete tokens as the app reads them. Every color, space, radius and duration on the screen
// comes from here (or from useQ()): no hard-coded values.
import { qTokens, type QThemeName } from 'quiete';

/** Prototype theme. The app should get its own Quiete theme before v1. */
export const APP_THEME: QThemeName = 'gymBlue';

export const C = qTokens.themes[APP_THEME];
export const S = qTokens.space;
export const R = qTokens.radius;
