import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button, Choice, IconButton, Notice, Plate, Tabs } from '../src/ui';

it('does not press twice while it is working', async () => {
  const onPress = jest.fn();
  await render(<Button label="Start shift" busy onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Start shift' }));
  expect(onPress).not.toHaveBeenCalled();
});

it('names an icon button in words, and makes it big enough for a thumb', async () => {
  await render(<IconButton name="close" label="Dismiss warning" onPress={() => {}} />);
  const size = StyleSheet.flatten(screen.getByLabelText('Dismiss warning').props.style);
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(48);
});

it('shows tabs as words, with the open one marked', async () => {
  const onChange = jest.fn();
  await render(
    <Tabs
      items={[
        { key: 'go', label: 'Go to', icon: 'pin' },
        { key: 'corridor', label: 'Corridor', icon: 'corridor', name: 'Green corridor' },
      ]}
      value="go"
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('tab', { name: 'Go to', selected: true })).toBeTruthy();
  expect(screen.getByText('Corridor')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Green corridor'));
  expect(onChange).toHaveBeenCalledWith('corridor');
});

it('offers a choice as radio buttons', async () => {
  const onChange = jest.fn();
  await render(
    <Choice
      items={[
        { key: 'radar', label: 'Radar' },
        { key: 'map', label: 'Map' },
      ]}
      value="radar"
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('radio', { name: 'Radar', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByText('Map'));
  expect(onChange).toHaveBeenCalledWith('map');
});

it('reads a notice out when it appears', async () => {
  await render(<Notice text="Arrived. Green corridor closed." tone="plain" />);
  expect(screen.getByLabelText('Arrived. Green corridor closed.').props.accessibilityLiveRegion).toBe('polite');
});

it('keeps a long plate on one line', async () => {
  await render(<Plate>UP 14 GT 1080</Plate>);
  expect(screen.getByText('UP 14 GT 1080').props.numberOfLines).toBe(1);
});
