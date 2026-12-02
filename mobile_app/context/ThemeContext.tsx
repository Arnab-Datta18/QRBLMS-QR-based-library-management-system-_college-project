import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = '@qrblms_theme_mode';

export interface ThemeColors {
  primary: string;
  primaryDark: string;
  brandRed: string;
  tertiary: string;
  navy: string;
  navyDeep: string;
  navyLight: string;
  surface: string;
  card: string;
  cardElevated: string;
  cardBorder: string;
  fieldBg: string;
  fieldBorder: string;
  fieldFocusedBg: string;
  text: string;
  textSecondary: string;
  textNavy: string;
  muted: string;
  mutedSoft: string;
  divider: string;
  heroGradient: readonly [string, string, string];
  mint: string;
  mintText: string;
  softRed: string;
  softRedText: string;
  paleBlue: string;
  amberBg: string;
  amberText: string;
  indigoBg: string;
  indigoText: string;
  unreadTint: string;
  pressedRow: string;
  peach: string;
  subtitleLight: string;
  tabBarBg: string;
  tabBarBorder: string;
  tabInactiveText: string;
  skeletonBase: string;
  modalBackdrop: string;
  passGradient: readonly [string, string];
  shadowColor: string;
}

export const LIGHT_THEME: ThemeColors = {
  primary: '#C81E27',
  primaryDark: '#A5141C',
  brandRed: '#E2261D',
  tertiary: '#E0533C',
  navy: '#0B2C4D',
  navyDeep: '#071B31',
  navyLight: '#1B4A7A',
  surface: '#EEF1FB',
  card: '#FFFFFF',
  cardElevated: '#F3F5FD',
  cardBorder: '#DDE3F3',
  fieldBg: '#F3F5FD',
  fieldBorder: '#DDE3F3',
  fieldFocusedBg: '#FFF8F7',
  text: '#111827',
  textSecondary: '#374151',
  textNavy: '#0B2C4D',
  muted: '#4B5563',
  mutedSoft: '#6B7280',
  divider: '#E3E8F5',
  heroGradient: ['#071B31', '#0B2C4D', '#1B4A7A'],
  mint: '#D9F5E8',
  mintText: '#0F7A4B',
  softRed: '#FDE7E4',
  softRedText: '#C81E27',
  paleBlue: '#E6EAF8',
  amberBg: '#FEF3C7',
  amberText: '#B45309',
  indigoBg: '#E0E7FF',
  indigoText: '#3730A3',
  unreadTint: '#FFFAF9',
  pressedRow: '#F3F5FD',
  peach: '#FFB3A8',
  subtitleLight: '#C9D6E8',
  tabBarBg: '#FFFFFF',
  tabBarBorder: '#E2E8F5',
  tabInactiveText: '#0B2C4D',
  skeletonBase: '#D9E0EF',
  modalBackdrop: 'rgba(7, 27, 49, 0.72)',
  passGradient: ['#FFFFFF', '#F3F5FF'],
  shadowColor: '#0B2C4D',
};

export const DARK_THEME: ThemeColors = {
  primary: '#C81E27',
  primaryDark: '#99151C',
  brandRed: '#E2261D',
  tertiary: '#E0533C',
  navy: '#0B2C4D',
  navyDeep: '#050D1A',
  navyLight: '#102A4B',
  surface: '#09111E',
  card: '#111C2D',
  cardElevated: '#17253B',
  cardBorder: '#23344E',
  fieldBg: '#16243A',
  fieldBorder: '#2A3E5D',
  fieldFocusedBg: '#241824',
  text: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textNavy: '#F1F5F9',
  muted: '#94A3B8',
  mutedSoft: '#64748B',
  divider: '#1E2E46',
  heroGradient: ['#050D1A', '#08182E', '#0F294A'],
  mint: 'rgba(16, 185, 129, 0.16)',
  mintText: '#34D399',
  softRed: 'rgba(200, 30, 39, 0.2)',
  softRedText: '#FCA5A5',
  paleBlue: '#182842',
  amberBg: 'rgba(245, 158, 11, 0.18)',
  amberText: '#FBBF24',
  indigoBg: 'rgba(99, 102, 241, 0.2)',
  indigoText: '#A5B4FC',
  unreadTint: '#162236',
  pressedRow: '#1C2B44',
  peach: '#FFB3A8',
  subtitleLight: '#CBD5E1',
  tabBarBg: '#111C2D',
  tabBarBorder: '#23344E',
  tabInactiveText: '#E2E8F0',
  skeletonBase: '#1E2D44',
  modalBackdrop: 'rgba(2, 6, 14, 0.82)',
  passGradient: ['#132034', '#182842'],
  shadowColor: '#000000',
};

interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  hydrated: boolean;
  setThemeMode: (nextMode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  isDark: false,
  colors: LIGHT_THEME,
  hydrated: false,
  setThemeMode: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('light');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (active && (saved === 'light' || saved === 'dark')) {
          setMode(saved);
        }
      })
      .catch((err) => {
        console.warn('[Theme] Failed to load saved theme preference:', err);
      })
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const setThemeMode = useCallback((nextMode: ThemeMode) => {
    setMode(nextMode);
    AsyncStorage.setItem(THEME_STORAGE_KEY, nextMode).catch((err) => {
      console.warn('[Theme] Failed to persist theme preference:', err);
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch((err) => {
        console.warn('[Theme] Failed to persist theme preference:', err);
      });
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      colors: mode === 'dark' ? DARK_THEME : LIGHT_THEME,
      hydrated,
      setThemeMode,
      toggleTheme,
    }),
    [hydrated, mode, setThemeMode, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
