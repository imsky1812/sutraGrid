import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockListMyVehicles = jest.fn();

jest.mock('../src/vehicles', () => ({
  ...jest.requireActual('../src/vehicles'),
  listMyVehicles: (...a: unknown[]) => mockListMyVehicles(...a),
  registerVehicle: jest.fn(),
}));

const mockCalls: string[] = [];
jest.mock('../src/supabase', () => ({
  supabase: { auth: { signOut: jest.fn(async () => void mockCalls.push('signOut')) } },
}));
jest.mock('../src/push', () => ({
  forgetThisDevice: jest.fn(async () => {
    await Promise.resolve();
    mockCalls.push('forgetThisDevice');
  }),
}));

jest.mock('expo-router', () => ({
  router: { replace: jest.fn((to: unknown) => void mockCalls.push(`go ${JSON.stringify(to)}`)), push: jest.fn() },
}));

import { router } from 'expo-router';
import VehicleSetup from '../app/vehicle-setup';

const VEHICLE = {
  id: 'veh-1',
  vehicle_number: 'UP 32 G 6789',
  driver_name: 'Driver',
  vehicle_type: 'NORMAL',
  is_emergency_authorized: false,
};

describe('VehicleSetup', () => {
  beforeEach(() => {
    mockCalls.length = 0;
    mockListMyVehicles.mockReset().mockResolvedValue([VEHICLE]);
  });

  // The delete needs the session it is about to lose. The other way round, this
  // phone goes on receiving the previous driver's alerts.
  it('forgets this phone before it signs out', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('Sign out')).toBeTruthy());
    await fireEvent.press(screen.getByText('Sign out'));
    expect(mockCalls).toEqual(['forgetThisDevice', 'signOut', 'go "/login"']);
  });

  it('starts a shift in the vehicle that was pressed', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByLabelText('Start shift in UP 32 G 6789')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Start shift in UP 32 G 6789'));
    expect(router.replace).toHaveBeenLastCalledWith({ pathname: '/dashboard', params: { vehicleId: 'veh-1' } });
  });

  // A failed request used to read as "No vehicles yet".
  it('says when the list could not be read, and tries again', async () => {
    mockListMyVehicles.mockRejectedValueOnce(new Error('Network request failed'));
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('Network request failed')).toBeTruthy());
    expect(screen.queryByText('No vehicles yet')).toBeNull();
    await fireEvent.press(screen.getByText('Try again'));
    await waitFor(() => expect(screen.getByText('UP 32 G 6789')).toBeTruthy());
    expect(screen.queryByText('Network request failed')).toBeNull();
  });

  it('says how often each vehicle reports', async () => {
    mockListMyVehicles.mockResolvedValue([
      VEHICLE,
      { ...VEHICLE, id: 'veh-2', vehicle_type: 'AMBULANCE', is_emergency_authorized: true },
    ]);
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('Driver')).toBeTruthy());
    expect(screen.getByText('Driver, ambulance, emergency authorized')).toBeTruthy();
    expect(screen.getByText('Position sent every second while moving')).toBeTruthy();
    expect(screen.getByText('Position sent every second')).toBeTruthy();
  });

  it('offers the colours before a shift starts', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Night' })).toBeTruthy());
  });

  it('lists the driver vehicles', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('UP 32 G 6789')).toBeTruthy());
  });

  // The form used to share the screen with the list, and the keyboard covered
  // the fields. While registering, the form gets the whole screen.
  it('gives the registration form the whole screen', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('Register a vehicle')).toBeTruthy());
    await fireEvent.press(screen.getByText('Register a vehicle'));

    await waitFor(() => expect(screen.getByPlaceholderText('KA-03-AB-1234')).toBeTruthy());
    expect(screen.queryByText('UP 32 G 6789')).toBeNull();
  });

  it('brings the list back on cancel', async () => {
    await render(<VehicleSetup />);
    await waitFor(() => expect(screen.getByText('Register a vehicle')).toBeTruthy());
    await fireEvent.press(screen.getByText('Register a vehicle'));
    await waitFor(() => expect(screen.getByText('Cancel')).toBeTruthy());
    await fireEvent.press(screen.getByText('Cancel'));
    await waitFor(() => expect(screen.getByText('UP 32 G 6789')).toBeTruthy());
  });
});
