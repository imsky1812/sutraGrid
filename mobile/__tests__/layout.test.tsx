import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

const mockConfig = { missingConfig: [] as string[] };
jest.mock('../src/config', () => ({
  get missingConfig() {
    return mockConfig.missingConfig;
  },
}));
const mockReadLastCrash = jest.fn();
const mockClearLastCrash = jest.fn();
jest.mock('../src/crashlog', () => ({
  installCrashHandler: jest.fn(),
  recordCrash: jest.fn(),
  readLastCrash: () => mockReadLastCrash(),
  clearLastCrash: () => mockClearLastCrash(),
}));
jest.mock('../src/session', () => ({ SessionProvider: ({ children }: any) => children }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock('expo-router', () => {
  const { Text } = require('react-native');
  return { Stack: () => require('react').createElement(Text, null, 'the app') };
});

import RootLayout from '../app/_layout';

const open = async () => {
  await render(<RootLayout />);
  await act(async () => {});
};

beforeEach(() => {
  mockConfig.missingConfig = [];
  mockReadLastCrash.mockResolvedValue(null);
});

it('opens the app', async () => {
  await open();
  expect(screen.getByText('the app')).toBeTruthy();
});

it('names what a build was made without', async () => {
  mockConfig.missingConfig = ['EXPO_PUBLIC_SUPABASE_URL'];
  await open();
  expect(screen.getByText('Configuration missing')).toBeTruthy();
  expect(screen.getByText(/EXPO_PUBLIC_SUPABASE_URL/)).toBeTruthy();
});

it('shows the last crash once', async () => {
  mockReadLastCrash.mockResolvedValue({ at: 1798000000000, message: 'render exploded', stack: 'at X' });
  await open();
  expect(screen.getByText('render exploded')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(mockClearLastCrash).toHaveBeenCalled();
  expect(screen.getByText('the app')).toBeTruthy();
});
