import { readAppClientRuntimeConfig } from '@nocobase/app-client/runtime';

import { themePresets, type ThemePresetId } from './theme-presets';

export const COLOR_MODES = ['light', 'dark', 'black', 'system'] as const;
export const COLOR_WORLDS = ['sand', 'slate', 'graphite'] as const;
export const FORM_SETS = ['conservative', 'professional', 'creative'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export type ResolvedColorMode = Exclude<ColorMode, 'system'>;

export interface AppearancePreferences {
  mode: ColorMode;
  preset: ThemePresetId;
  color: (typeof COLOR_WORLDS)[number];
  form: (typeof FORM_SETS)[number];
}

function allowed<T extends string>(
  values: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return values.find((candidate) => candidate === value) ?? fallback;
}

function record(
  value: unknown,
): Partial<Record<keyof AppearancePreferences, unknown>> {
  return typeof value === 'object' && value !== null ? value : {};
}

export function normalizeAppearance(
  value: unknown,
  defaults: AppearancePreferences,
): AppearancePreferences {
  const values = record(value);
  return {
    mode: allowed(COLOR_MODES, values.mode, defaults.mode),
    preset: allowed(
      themePresets.map(({ id }) => id),
      values.preset,
      defaults.preset,
    ),
    color: allowed(COLOR_WORLDS, values.color, defaults.color),
    form: allowed(FORM_SETS, values.form, defaults.form),
  };
}

export function resolveColorMode(
  mode: ColorMode,
  systemDark: boolean,
): ResolvedColorMode {
  return mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
}

export const SYSTEM_COLOR_QUERY = '(prefers-color-scheme: dark)';

export function applyAppearance(
  preferences: AppearancePreferences,
  systemDark: boolean,
): void {
  const root = document.documentElement;
  const mode = resolveColorMode(preferences.mode, systemDark);
  root.classList.toggle('dark', mode !== 'light');
  root.classList.toggle('light', mode === 'light');
  root.dataset.aiOfficeColorMode = mode;
  root.dataset.aiOfficeColor = preferences.color;
  root.dataset.aiOfficeForm = preferences.form;
  root.dataset.theme = preferences.preset;
  root.style.colorScheme = mode === 'light' ? 'light' : 'dark';
}

export function themeStorageKeys(base: string) {
  const path = base.replace(/^\/+|\/+$/g, '');
  const scope = path ? encodeURIComponent(path) : '%2F';
  const prefix = `nocobase:${scope}:theme:`;
  return {
    mode: prefix + 'color-scheme',
    preset: prefix + 'preset',
    account: (userId: string) =>
      prefix + 'appearance:user:' + encodeURIComponent(userId),
  };
}

export function readThemePreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readLegacyAppearance(
  keys: ReturnType<typeof themeStorageKeys>,
  defaults: AppearancePreferences,
): AppearancePreferences {
  return normalizeAppearance(
    {
      mode: readThemePreference(keys.mode),
      preset: readThemePreference(keys.preset),
    },
    defaults,
  );
}

export function readSavedAppearance(
  key: string,
  defaults: AppearancePreferences,
): AppearancePreferences {
  try {
    return normalizeAppearance(
      JSON.parse(readThemePreference(key) ?? 'null'),
      defaults,
    );
  } catch {
    return defaults;
  }
}

export function claimLegacyAppearance(
  keys: ReturnType<typeof themeStorageKeys>,
  key: string,
  defaults: AppearancePreferences,
): void {
  if (!readThemePreference(keys.mode) && !readThemePreference(keys.preset))
    return;
  try {
    // The old values belonged to the browser. Move them to the first verified
    // account after upgrade and keep any preference already saved by that account.
    if (readThemePreference(key) === null)
      localStorage.setItem(
        key,
        JSON.stringify(readLegacyAppearance(keys, defaults)),
      );
    localStorage.removeItem(keys.mode);
    localStorage.removeItem(keys.preset);
  } catch {
    /* The current session can still use the appearance in memory. */
  }
}

export function initializeTheme(
  base: string,
  presets: readonly string[],
): void {
  const defaults = readThemeDefaults(presets);
  const preference = readLegacyAppearance(themeStorageKeys(base), defaults);
  applyAppearance(preference, window.matchMedia(SYSTEM_COLOR_QUERY).matches);
}

export function readThemeDefaults(
  presets: readonly string[],
): AppearancePreferences {
  const config = readAppClientRuntimeConfig() as { app?: unknown };
  const app = config.app;
  const values =
    typeof app === 'object' && app !== null
      ? (app as Record<string, unknown>)
      : {};
  return normalizeAppearance(
    {
      mode: values.defaultColorScheme,
      preset:
        typeof values.defaultTheme === 'string' &&
        presets.includes(values.defaultTheme)
          ? values.defaultTheme
          : presets[0],
    },
    { mode: 'light', preset: 'compact', color: 'sand', form: 'professional' },
  );
}
