import React, { createRef } from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

const mockSnapPoints = jest.fn();
jest.mock('@gorhom/bottom-sheet', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React2.forwardRef(function Sheet(p: any, _ref: unknown) {
      mockSnapPoints(p.snapPoints);
      return React2.createElement(View, null, p.children);
    }),
    BottomSheetScrollView: (p: any) => React2.createElement(View, null, p.children),
  };
});

import { StoppedView } from '../src/screens/StoppedView';

const show = () =>
  render(
    <StoppedView
      plate="DL 01 CX 4821"
      reporting="on"
      sheetRef={createRef()}
      typing={false}
      onSheetChange={jest.fn()}
      tab="go"
      onTab={jest.fn()}
      warnings={[]}
      corridor={null}
      notes={[]}
      onDismiss={jest.fn()}
      onEndShift={jest.fn()}
    >
      <Text>the open tab</Text>
    </StoppedView>,
  );
const raisedTo = () => mockSnapPoints.mock.lastCall[0][1];

// With large system text the card grows, and a panel pulled up to a fixed
// height put its tabs underneath it.
it('pulls the panel up to just below the vehicle card, however tall that is', async () => {
  await show();
  const before = raisedTo();
  await fireEvent(screen.getByTestId('shift-card'), 'layout', { nativeEvent: { layout: { height: 76 } } });
  expect(raisedTo()).toBe(before);
  await fireEvent(screen.getByTestId('shift-card'), 'layout', { nativeEvent: { layout: { height: 112.4 } } });
  expect(raisedTo()).toBe(before - 37);
});
