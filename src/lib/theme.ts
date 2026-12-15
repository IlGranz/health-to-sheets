// The Quiete tokens as the app reads them. Every color, space, radius and duration on the screen
// comes from here (or from useQ()): no hard-coded values.
import { qTokens, type QThemeName } from 'quiete';

/** The app's own Quiete theme: dark, a deep sea green-black with a light teal accent. */
export const APP_THEME: QThemeName = 'health';

export const C = qTokens.themes[APP_THEME];
export const S = qTokens.space;
export const R = qTokens.radius;

/** Lucide icons: 1.75px stroke, as in the owner's other Quiete apps. */
export const ICON = { stroke: 1.75 } as const;
