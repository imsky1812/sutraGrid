import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { day, night, type Theme } from './theme';

export type ThemeChoice = 'system' | 'day' | 'night';

const KEY = 'sutra-theme';
const isChoice = (value: unknown): value is ThemeChoice =>
  value === 'system' || value === 'day' || value === 'night';

type Current = { theme: Theme; choice: ThemeChoice; choose(choice: ThemeChoice): void };

const ThemeContext = createContext<Current>({ theme: day, choice: 'system', choose: () => {} });

/** Day and Night. Follows the phone until the driver picks one. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  // null until the saved choice is read, so the wrong theme never flashes up.
  const [choice, setChoice] = useState<ThemeChoice | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((saved) => setChoice(isChoice(saved) ? saved : 'system'))
      .catch(() => setChoice('system'));
  }, []);

  const theme = (choice === 'system' ? system === 'dark' : choice === 'night') ? night : day;

  useEffect(() => {
    // What shows behind the app while a screen slides in.
    SystemUI.setBackgroundColorAsync(theme.sunken).catch(() => {});
  }, [theme]);

  const current = useMemo<Current>(
    () => ({
      theme,
      choice: choice ?? 'system',
      choose(next) {
        setChoice(next);
        // If it cannot be saved, the choice still lasts until the app closes.
        AsyncStorage.setItem(KEY, next).catch(() => {});
      },
    }),
    [theme, choice],
  );

  if (choice === null) return null;

  return (
    <ThemeContext.Provider value={current}>
      <StatusBar style={theme.name === 'day' ? 'dark' : 'light'} />
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);

/** Styles that depend on the theme, built once for each and swapped whole. */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(
  build: (theme: Theme) => T & StyleSheet.NamedStyles<any>,
): () => T {
  const styles = {
    day: StyleSheet.create(build(day)) as T,
    night: StyleSheet.create(build(night)) as T,
  };
  return function useStyles() {
    return styles[useTheme().theme.name];
  };
}
