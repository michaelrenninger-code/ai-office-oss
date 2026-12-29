import { useTheme } from 'next-themes';
import { createContext, useContext, useLayoutEffect, useId } from 'react';
import {
  normalizeAppearance,
  resolveColorMode,
  type AppearancePreferences,
} from './theme-preferences';
import type { ThemePresetId } from './theme-presets';

interface AppearanceContextValue {
  preferences: AppearancePreferences;
  committed: AppearancePreferences;
  defaults: AppearancePreferences;
  previous: AppearancePreferences | null;
  drafts: Readonly<Record<string, AppearancePreferences>>;
  preview: (owner: string, update: Partial<AppearancePreferences>) => void;
  discard: (owner: string) => void;
  change: (update: Partial<AppearancePreferences>) => void;
  canUndo: boolean;
  canReset: boolean;
  undo: () => void;
  reset: () => void;
}

export const AppearanceContext = createContext<AppearanceContextValue | null>(
  null,
);
export const AppearanceIdentityContext = createContext<
  ((userId: string | null) => void) | null
>(null);

export const AppearanceDialogContext = createContext<
  ((returnFocus: HTMLElement | null) => void) | null
>(null);

export function useAppearanceDialog() {
  return useContext(AppearanceDialogContext);
}

export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error('ThemeSettings requires AppThemeProvider');
  return value;
}

export function useAppearanceDraft() {
  const owner = useId();
  const { committed, defaults, previous, drafts, preview, discard, change } =
    useAppearance();
  const preferences = drafts[owner] ?? committed;
  const differs = (source: AppearancePreferences) =>
    Object.keys(source).some(
      (key) =>
        source[key as keyof AppearancePreferences] !==
        preferences[key as keyof AppearancePreferences],
    );
  useLayoutEffect(() => () => discard(owner), [discard, owner]);
  return {
    preferences,
    dirty: differs(committed),
    canReset: differs(defaults),
    canUndo: previous !== null && differs(previous),
    change: (update: Partial<AppearancePreferences>) => preview(owner, update),
    undo: () => {
      if (previous) preview(owner, previous);
    },
    reset: () => preview(owner, defaults),
    cancel: () => discard(owner),
    apply: () => change(preferences),
  };
}

export function useAppearanceMode() {
  const appearance = useContext(AppearanceContext);
  const native = useTheme();
  if (!appearance) return native;
  const { preferences, change } = appearance;
  const resolved = resolveColorMode(
    preferences.mode,
    native.systemTheme === 'dark',
  );
  return {
    ...native,
    theme: preferences.mode,
    resolvedTheme: resolved === 'light' ? 'light' : 'dark',
    setTheme: (mode: string) =>
      change({ mode: normalizeAppearance({ mode }, preferences).mode }),
  };
}

export function useThemePreset() {
  const { preferences, change } = useAppearance();
  return {
    preset: preferences.preset,
    setPreset: (preset: ThemePresetId) => change({ preset }),
  };
}
