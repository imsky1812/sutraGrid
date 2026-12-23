import React from 'react';
import { View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Icon, vehicleIcon } from '../icons';
import type { TrackedNeighbour } from '../surroundings';
import { makeStyles, useTheme } from '../themeContext';
import { vehicleWords } from '../words';

export const MARK_SIZE = 20;

/**
 * Another vehicle, on the radar and on the map. An emergency vehicle is red
 * with its own symbol; any other is an arrow pointing the way it faces.
 */
export function VehicleMark({
  vehicle,
  pointing,
  style,
  testID,
}: {
  vehicle: TrackedNeighbour;
  /** Degrees clockwise from the top of the view it is drawn in. */
  pointing: number;
  style?: ViewStyle;
  testID: string;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={vehicleWords(vehicle) + (vehicle.warned ? ', giving way' : '')}
      style={[styles.mark, style, vehicle.is_emergency && styles.emergency, vehicle.warned && styles.warned]}
    >
      {vehicle.is_emergency ? (
        <Icon name={vehicleIcon(vehicle.vehicle_type)} size={14} color={theme.onRed} />
      ) : (
        <Svg
          width={12}
          height={12}
          viewBox="0 0 24 24"
          style={{ transform: [{ rotate: `${Math.round(pointing)}deg` }] }}
        >
          <Path d="M12 2l8 20-8-5-8 5z" fill={theme.panel} />
        </Svg>
      )}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  mark: {
    width: MARK_SIZE,
    height: MARK_SIZE,
    borderRadius: MARK_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.muted,
    borderWidth: 1,
    borderColor: t.panel,
  },
  emergency: { backgroundColor: t.redFill },
  warned: { borderWidth: 2, borderColor: t.amberFill },
}));
