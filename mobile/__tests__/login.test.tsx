import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

const mockSignIn = jest.fn();
const mockSignUp = jest.fn();
jest.mock('../src/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (...a: unknown[]) => mockSignIn(...a),
      signUp: (...a: unknown[]) => mockSignUp(...a),
    },
  },
}));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));

import { router } from 'expo-router';
import Login from '../app/login';

const type = async (email: string, password: string) => {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
};
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => jest.clearAllMocks());

it('signs in and goes to the vehicles', async () => {
  mockSignIn.mockResolvedValue({ data: { session: {} }, error: null });
  await render(<Login />);
  await type(' driver@example.com ', 'test-only-value');
  await press('Sign in');
  expect(mockSignIn).toHaveBeenCalledWith({ email: 'driver@example.com', password: 'test-only-value' });
  expect(router.replace).toHaveBeenCalledWith('/vehicle-setup');
});

it('asks for what is missing before it calls anything', async () => {
  await render(<Login />);
  await press('Sign in');
  expect(screen.getByText(/Enter the email/)).toBeTruthy();
  await type('driver@example.com', '123');
  await press('Sign in');
  expect(screen.getByText(/at least 6 characters\./)).toBeTruthy();
  expect(mockSignIn).not.toHaveBeenCalled();
});

it('tells a new driver to confirm their email', async () => {
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null });
  await render(<Login />);
  await type('driver@example.com', 'test-only-value');
  await press('Create an account');
  expect(screen.getByText(/Check your email/)).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();
});

it('shows a refusal, and can be used again after a dropped connection', async () => {
  mockSignIn.mockResolvedValueOnce({ data: {}, error: { message: 'Invalid login credentials' } });
  await render(<Login />);
  await type('driver@example.com', 'test-only-value');
  await press('Sign in');
  expect(screen.getByText('Invalid login credentials')).toBeTruthy();

  mockSignIn.mockRejectedValueOnce(new Error('Network request failed'));
  await press('Sign in');
  expect(screen.getByText('Network request failed')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign in' }).props.accessibilityState.busy).toBe(false);
});
