import React, { useEffect, useMemo, useState, type RefObject } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Hazard } from '../driving/hazard';
import type { Notice as Note } from '../shift/useNotice';
import type { Reporting } from '../shift/useShift';
import { lift, radius, space } from '../theme';
import { makeStyles } from '../themeContext';
import { Button, IconButton, Notice, Plate, Tabs, Txt } from '../ui';
import { CorridorStrip } from './CorridorStrip';
import { WarningCard } from './WarningCard';

export type Tab = 'go' | 'corridor' | 'around' | 'settings';

const TABS = [
  { key: 'go', label: 'Go to', icon: 'pin' },
  { key: 'corridor', label: 'Corridor', icon: 'corridor', name: 'Green corridor' },
  { key: 'around', label: 'Around me', icon: 'around' },
  { key: 'settings', label: 'Settings', icon: 'settings' },
] as const;

const REPORTING: Record<Reporting, string> = {
  starting: 'Starting…',
  on: 'Sending your position',
  off: 'Not sending your position',
};

/** How much of the screen the panel takes when it is not pulled up. */
export const REST = 0.44;

/** Height of the card that names the vehicle, at normal text size. */
export const SHIFT_CARD = 76;

/** For planning: everything the shift can do, on a panel over the map. */
export function StoppedView({
  plate,
  reporting,
  sheetRef,
  typing,
  onSheetChange,
  tab,
  onTab,
  warnings,
  corridor,
  notes,
  onDismiss,
  onCentre,
  onEndShift,
  children,
}: {
  plate: string;
  reporting: Reporting;
  sheetRef: RefObject<BottomSheet | null>;
  /** The keyboard is open, so only what is being typed into is shown. */
  typing: boolean;
  onSheetChange: (index: number) => void;
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Most urgent first. */
  warnings: Hazard[];
  corridor: React.ComponentProps<typeof CorridorStrip> | null;
  notes: Note[];
  onDismiss: (id: number) => void;
  /** Given only while the map is not on the driver. */
  onCentre?: () => void;
  onEndShift: () => void;
  /** The open tab. */
  children: React.ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const rest = Math.round(height * REST);
  // Large system text makes the card taller, and the tabs must stay below it.
  const [card, setCard] = useState(SHIFT_CARD);
  const pulledUp = Math.round(height - insets.top - space.md - space.sm) - card;
  const snapPoints = useMemo(() => [rest, pulledUp], [rest, pulledUp]);

  const [raised, setRaised] = useState(false);
  // It has nothing to dismiss it with, so over a raised panel it would cover
  // the tabs. The Corridor tab says the same things.
  const strip = raised ? null : corridor;

  // The panel always opens low, wherever it was when the driving view came.
  useEffect(() => onSheetChange(0), [onSheetChange]);

  return (
    <>
      {onCentre ? (
        <IconButton name="follow" label="Centre on me" onPress={onCentre} style={[styles.centre, { bottom: rest + space.md }]} />
      ) : null}

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        enableDynamicSizing={false}
        topInset={insets.top}
        onChange={(index) => {
          setRaised(index > 0);
          onSheetChange(index);
        }}
        // Matches the window mode Expo sets. The default, adjustPan, would tell
        // the sheet the window pans, which it does not.
        android_keyboardInputMode="adjustResize"
        backgroundStyle={styles.sheet}
        handleIndicatorStyle={styles.handle}
      >
        <BottomSheetScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
          keyboardShouldPersistTaps="handled"
        >
          {typing ? null : <Tabs items={[...TABS]} value={tab} onChange={onTab} />}
          <View style={styles.pane}>
            {notes.map((note) => (
              <Notice key={note.text} {...note} />
            ))}
            {children}
          </View>
        </BottomSheetScrollView>
      </BottomSheet>

      {/* Over the panel, so that pulling it up cannot hide a warning. */}
      <View style={[styles.top, { top: insets.top + space.md, bottom: rest + space.md }]} pointerEvents="box-none">
        <View
          testID="shift-card"
          style={styles.shift}
          onLayout={(event) => setCard(Math.ceil(event.nativeEvent.layout.height))}
        >
          <View style={styles.vehicle}>
            <Plate>{plate}</Plate>
            <Txt kind="small" tone={reporting === 'off' ? 'amber' : 'muted'} maxFontSizeMultiplier={1.4}>
              {REPORTING[reporting]}
            </Txt>
          </View>
          <Button kind="plain" label="End shift" onPress={onEndShift} />
        </View>
        {strip || warnings.length > 0 ? (
          <ScrollView style={styles.cards} contentContainerStyle={styles.cardList}>
            {strip ? <CorridorStrip {...strip} /> : null}
            {warnings.map((hazard) => (
              <WarningCard key={hazard.id} hazard={hazard} onDismiss={onDismiss} />
            ))}
          </ScrollView>
        ) : null}
      </View>
    </>
  );
}

const useStyles = makeStyles((t) => ({
  top: { position: 'absolute', left: space.md, right: space.md, gap: space.sm },
  shift: {
    ...lift,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: t.panel,
    borderRadius: radius.card,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  vehicle: { flex: 1, gap: 2 },
  cards: { flexGrow: 0, flexShrink: 1 },
  cardList: { gap: space.sm, paddingBottom: space.xs },
  centre: { ...lift, position: 'absolute', right: space.md },
  sheet: { backgroundColor: t.panel, borderRadius: radius.sheet },
  handle: { backgroundColor: t.lineStrong, width: 42 },
  pane: { padding: space.lg, gap: space.md },
}));
