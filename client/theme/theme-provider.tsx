import { resolveAppBase } from '@nocobase/app-client';
import {
  ThemeProvider as NextThemesProvider,
  type ThemeProviderProps,
} from 'next-themes';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { AppearanceContext, AppearanceIdentityContext } from './theme-context';
import {
  applyAppearance,
  claimLegacyAppearance,
  normalizeAppearance,
  readLegacyAppearance,
  readSavedAppearance,
  readThemeDefaults,
  SYSTEM_COLOR_QUERY,
  themeStorageKeys,
  type AppearancePreferences,
} from './theme-preferences';
import { themePresets } from './theme-presets';

function equal(a: AppearancePreferences, b: AppearancePreferences): boolean {
  return (
    a.mode === b.mode &&
    a.preset === b.preset &&
    a.color === b.color &&
    a.form === b.form
  );
}

export function AppThemeProvider({
  children,
  attribute = 'class',
  defaultTheme,
  enableSystem = true,
  storageKey,
  ...props
}: ThemeProviderProps): ReactElement {
  // oxlint-disable-next-line react/hook-use-state -- Keep startup defaults stable throughout the mount.
  const [defaults] = useState(() => {
    const config = readThemeDefaults(themePresets.map(({ id }) => id));
    return normalizeAppearance({ mode: defaultTheme }, config);
  });
  const keys = useMemo(() => {
    const native = themeStorageKeys(resolveAppBase());
    return storageKey ? { ...native, mode: storageKey } : native;
  }, [storageKey]);

  const [committed, setCommitted] = useState(() =>
    readLegacyAppearance(keys, defaults),
  );
  const [drafts, setDrafts] = useState<Record<string, AppearancePreferences>>(
    {},
  );
  const preferences = Object.values(drafts).at(-1) ?? committed;
  const [previous, setPrevious] = useState<AppearancePreferences | null>(null);
  const accountKey = useRef<string | null>(null);
  const sessionPreferences = useRef(new Map<string, AppearancePreferences>());

  const identify = useCallback(
    (userId: string | null) => {
      const key = userId === null ? null : keys.account(userId);
      if (accountKey.current === key) return;
      accountKey.current = key;
      setDrafts({});
      setPrevious(null);
      if (key === null) {
        setCommitted(readLegacyAppearance(keys, defaults));
        return;
      }
      claimLegacyAppearance(keys, key, defaults);
      const pending = sessionPreferences.current.get(key);
      setCommitted(pending ?? readSavedAppearance(key, defaults));
    },
    [defaults, keys],
  );

  useLayoutEffect(() => {
    const system = window.matchMedia(SYSTEM_COLOR_QUERY);
    const paint = () =>
      applyAppearance(preferences, enableSystem && system.matches);
    paint();
    if (typeof system.addEventListener === 'function') {
      system.addEventListener('change', paint);
      return () => system.removeEventListener('change', paint);
    }
    system.addListener(paint);
    return () => system.removeListener(paint);
  }, [enableSystem, preferences]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      const key = accountKey.current;
      if (key !== null && (event.key === key || event.key === null)) {
        sessionPreferences.current.delete(key);
        setDrafts({});
        setPrevious(null);
        setCommitted(readSavedAppearance(key, defaults));
      } else if (
        key === null &&
        (event.key === keys.mode ||
          event.key === keys.preset ||
          event.key === null)
      ) {
        setDrafts({});
        setPrevious(null);
        setCommitted(readLegacyAppearance(keys, defaults));
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [defaults, keys]);

  const discard = useCallback((owner: string) => {
    setDrafts((existing) => {
      if (!Object.hasOwn(existing, owner)) return existing;
      const next = { ...existing };
      delete next[owner];
      return next;
    });
  }, []);

  function preview(owner: string, update: Partial<AppearancePreferences>) {
    setDrafts((existing) => {
      const next = { ...existing };
      const value = normalizeAppearance(update, next[owner] ?? committed);
      delete next[owner];
      if (!equal(value, committed)) next[owner] = value;
      return next;
    });
  }

  function change(update: Partial<AppearancePreferences>) {
    const next = normalizeAppearance(update, committed);
    setDrafts({});
    if (equal(next, committed)) return;
    setPrevious(committed);
    setCommitted(next);
    const key = accountKey.current;
    try {
      if (key === null) {
        localStorage.setItem(keys.mode, next.mode);
        localStorage.setItem(keys.preset, next.preset);
      } else {
        localStorage.setItem(key, JSON.stringify(next));
        sessionPreferences.current.delete(key);
      }
    } catch {
      if (key !== null) sessionPreferences.current.set(key, next);
    }
  }

  return (
    <NextThemesProvider
      {...props}
      attribute={attribute}
      defaultTheme={defaults.mode}
      forcedTheme={preferences.mode}
      enableSystem={enableSystem}
      storageKey={keys.mode}
      themes={['light', 'dark', 'black']}
      value={{ light: 'light', dark: 'dark', black: 'dark' }}
      enableColorScheme={false}
    >
      <AppearanceIdentityContext.Provider value={identify}>
        <AppearanceContext.Provider
          value={{
            preferences,
            committed,
            defaults,
            previous,
            drafts,
            preview,
            discard,
            change,
            canUndo: previous !== null,
            canReset: !equal(preferences, defaults),
            undo: () => {
              if (previous) change(previous);
            },
            reset: () => change(defaults),
          }}
        >
          {children}
        </AppearanceContext.Provider>
      </AppearanceIdentityContext.Provider>
    </NextThemesProvider>
  );
}
