/** The one theme choice, the same in the menu, the settings and the setup. */
export const THEMES = ['light', 'dark', 'auto'];
export const SUN_STATES = ['above', 'below', 'unavailable'];

/**
 * The stored preference is { mode, manual }, as it has been from the start:
 * the script that runs before the first paint reads it too. 'off' is an older
 * way to say light.
 */
export const themePref = (choice) => (choice === 'light' || choice === 'dark' ? { mode: 'manual', manual: choice } : { mode: 'auto', manual: 'light' });

export function themeChoice(pref) {
  if (pref.mode === 'manual') return pref.manual === 'dark' ? 'dark' : 'light';
  return pref.mode === 'off' ? 'light' : 'auto';
}

/**
 * Resolve the active theme. Light and dark are the user's own choice, never
 * overridden by the sun. Automatic is dark only while the sun is known to be
 * down; any other sun state (unavailable, unknown) is light, the safe default.
 */
export function resolveTheme(pref, sun) {
  const choice = themeChoice(pref);
  if (choice === 'auto') return sun === 'below' ? 'dark' : 'light';
  return choice;
}
