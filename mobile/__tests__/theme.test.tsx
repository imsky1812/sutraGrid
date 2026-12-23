import fs from 'fs';
import path from 'path';
import React from 'react';
import { Text } from 'react-native';
import * as ReactNative from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { day, night, type Theme } from '../src/theme';
import { ThemeProvider, useTheme } from '../src/themeContext';
import { PATHS } from '../src/icons';

const consoleFile = (name: string) =>
  fs.readFileSync(path.join(__dirname, '..', '..', 'admin-dashboard', name), 'utf8');

/** `--blue-fill: #1257B8` in one block of the console's CSS, as { blueFill: '#1257B8' }. */
function consoleTokens(selector: string) {
  const css = consoleFile('css/tokens.css');
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)].map(([, name, value]) => [
      name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
      value,
    ]),
  );
}

describe('the same colours as the console', () => {
  const consoleDay = consoleTokens(':root');
  const consoleNight = { ...consoleDay, ...consoleTokens(":root[data-theme='night']") };

  it.each([
    ['day', day, consoleDay],
    ['night', night, consoleNight],
  ])('%s', (_name, theme, tokens) => {
    expect(Object.keys(tokens).length).toBeGreaterThan(25);
    expect(theme).toEqual({ ...tokens, name: _name });
  });
});

describe('text can be read', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };

  const PAIRS: [keyof Theme, keyof Theme][] = [
    ['ink', 'panel'],
    ['ink', 'sunken'],
    ['muted', 'panel'],
    ['muted', 'sunken'],
    ['blue', 'panel'],
    ['blue', 'sunken'],
    ['blue', 'blueWash'],
    ['red', 'panel'],
    ['green', 'panel'],
    ['amber', 'panel'],
    ['amber', 'amberWash'],
    ['onBlue', 'blueFill'],
    ['onGreen', 'greenFill'],
    ['onAmber', 'amberFill'],
    ['plateInk', 'plate'],
  ];

  it.each([day, night])('in $name', (theme) => {
    for (const [text, behind] of PAIRS) {
      expect({ text, behind, enough: contrast(theme[text], theme[behind]) >= 4.5 }).toEqual({
        text,
        behind,
        enough: true,
      });
    }
  });
});

it('draws an icon the console also has in the same way', () => {
  const drawn = Object.fromEntries(
    [...consoleFile('js/icons.js').matchAll(/^ {2}(\w+): '([^']+)'/gm)].map(([, name, d]) => [name, d]),
  );
  const shared = Object.keys(PATHS).filter((name) => name in drawn);
  expect(shared.length).toBeGreaterThan(8);
  for (const name of shared) expect({ name, d: PATHS[name as keyof typeof PATHS] }).toEqual({ name, d: drawn[name] });
});

describe('which theme is shown', () => {
  let choose: (choice: 'system' | 'day' | 'night') => void;
  function Probe() {
    const current = useTheme();
    choose = current.choose;
    return <Text>{`${current.theme.name} by ${current.choice}`}</Text>;
  }
  const system = (scheme: 'light' | 'dark') =>
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const show = () =>
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );

  beforeEach(() => AsyncStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  it('follows the phone until the driver chooses', async () => {
    system('dark');
    await show();
    await waitFor(() => expect(screen.getByText('night by system')).toBeTruthy());
  });

  it('keeps the driver’s choice for the next start', async () => {
    system('dark');
    await show();
    await waitFor(() => expect(screen.getByText('night by system')).toBeTruthy());
    await act(async () => choose('day'));
    expect(screen.getByText('day by day')).toBeTruthy();

    await screen.unmount();
    await show();
    await waitFor(() => expect(screen.getByText('day by day')).toBeTruthy());
  });

  it('follows the phone when the saved choice cannot be read', async () => {
    system('light');
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('storage is full'));
    await show();
    await waitFor(() => expect(screen.getByText('day by system')).toBeTruthy());
  });

  it('ignores a saved value it does not know', async () => {
    system('light');
    await AsyncStorage.setItem('sutra-theme', 'sepia');
    await show();
    await waitFor(() => expect(screen.getByText('day by system')).toBeTruthy());
  });
});
