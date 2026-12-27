import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Icon, vehicleIcon } from '../src/icons';
import { forgetThisDevice } from '../src/push';
import { supabase } from '../src/supabase';
import { space } from '../src/theme';
import { makeStyles, useTheme } from '../src/themeContext';
import { Button, Card, Field, Link, Notice, Plate, ThemePicker, Txt } from '../src/ui';
import { listMyVehicles, registerVehicle, validateVehicleNumber, Vehicle } from '../src/vehicles';
import { reportingWords, vehicleWords } from '../src/words';

export default function VehicleSetup() {
  const styles = useStyles();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [unread, setUnread] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setUnread(null);
    listMyVehicles()
      .then(setVehicles)
      .catch((e: Error) => setUnread(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  if (loading) {
    return (
      <View style={[styles.screen, styles.middle]}>
        <ActivityIndicator color={theme.blueFill} accessibilityLabel="Loading" />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {/* Padding, not "height" or nothing: drawing edge to edge, Android no
          longer resizes the window for the keyboard, so only padding lifts the
          form above it. */}
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <View style={[styles.header, { paddingTop: insets.top + space.lg }]}>
          <Txt kind="title" style={styles.fill}>
            {adding ? 'New vehicle' : 'Choose a vehicle'}
          </Txt>
          {adding ? null : (
            <Button
              kind="plain"
              label="Sign out"
              onPress={async () => {
                // While still signed in: the delete needs a session to prove
                // the device is this driver's.
                await forgetThisDevice();
                await supabase.auth.signOut();
                router.replace('/login');
              }}
            />
          )}
        </View>

        {adding ? (
          // While registering, the form gets the whole screen. Sharing it with
          // the list is what left the fields under the keyboard.
          <ScrollView
            style={styles.fill}
            contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xl }]}
            keyboardShouldPersistTaps="handled"
          >
            <Register
              onDone={(created) => {
                setVehicles((current) => [...current, created]);
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          </ScrollView>
        ) : (
          <FlatList
            data={vehicles}
            keyExtractor={(v) => v.id}
            contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xl }]}
            renderItem={({ item }) => <VehicleCard vehicle={item} />}
            ListEmptyComponent={
              unread ? (
                <View style={styles.group}>
                  <Notice text={unread} tone="warning" />
                  <Button label="Try again" onPress={load} />
                </View>
              ) : (
                <Card style={styles.group}>
                  <Txt kind="heading">No vehicles yet</Txt>
                  <Txt tone="muted">Register the vehicle you drive, then start a shift in it.</Txt>
                </Card>
              )
            }
            ListFooterComponent={
              <View style={styles.footer}>
                <Button
                  kind={vehicles.length > 0 || unread ? 'plain' : 'main'}
                  label="Register a vehicle"
                  onPress={() => setAdding(true)}
                />
                <ThemePicker />
              </View>
            }
          />
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

function VehicleCard({ vehicle }: { vehicle: Vehicle }) {
  const styles = useStyles();
  const { theme } = useTheme();
  const plate = vehicle.vehicle_number;
  const authorized = vehicle.is_emergency_authorized;
  return (
    <Card>
      <Plate size={24}>{plate}</Plate>
      <View style={styles.who}>
        <Icon
          name={vehicleIcon(vehicle.vehicle_type)}
          size={22}
          color={authorized ? theme.red : theme.muted}
        />
        <View style={styles.fill}>
          <Txt>
            {[
              vehicle.driver_name,
              vehicle.vehicle_type === 'NORMAL' ? null : vehicleWords(vehicle).toLowerCase(),
              authorized ? 'emergency authorized' : null,
            ]
              .filter(Boolean)
              .join(', ')}
          </Txt>
          <Txt kind="small" tone="muted">
            {reportingWords(authorized)}
          </Txt>
        </View>
      </View>
      <Button
        label="Start shift"
        name={`Start shift in ${plate}`}
        onPress={() => router.replace({ pathname: '/dashboard', params: { vehicleId: vehicle.id } })}
      />
      <Link
        label="Trips and history"
        name={`Trips and history for ${plate}`}
        onPress={() => router.push({ pathname: '/history', params: { vehicleId: vehicle.id, plate } })}
      />
    </Card>
  );
}

function Register({ onDone, onCancel }: { onDone: (created: Vehicle) => void; onCancel: () => void }) {
  const styles = useStyles();
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    const problem = validateVehicleNumber(vehicleNumber);
    if (problem) return setError(problem);
    if (!driverName.trim()) return setError('Add the driver name for this vehicle.');

    setError(null);
    setBusy(true);
    try {
      onDone(await registerVehicle({ vehicleNumber, driverName }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card>
      {error ? <Notice text={error} tone="warning" /> : null}
      <View style={styles.group}>
        <Txt kind="strong">Vehicle number</Txt>
        <Field
          label="Vehicle number"
          placeholder="KA-03-AB-1234"
          autoCapitalize="characters"
          value={vehicleNumber}
          onChangeText={setVehicleNumber}
          editable={!busy}
        />
      </View>
      <View style={styles.group}>
        <Txt kind="strong">Driver name</Txt>
        <Field
          label="Driver name"
          placeholder="Full name"
          value={driverName}
          onChangeText={setDriverName}
          editable={!busy}
        />
      </View>
      <Txt kind="small" tone="muted">
        Emergency status is granted by an administrator and cannot be set here.
      </Txt>
      <Button label="Register vehicle" busy={busy} onPress={add} />
      <Button kind="plain" label="Cancel" disabled={busy} onPress={onCancel} />
    </Card>
  );
}

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.sunken },
  middle: { justifyContent: 'center' },
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
  },
  list: { paddingHorizontal: space.lg, gap: space.md },
  group: { gap: space.sm },
  who: { flexDirection: 'row', gap: space.sm },
  footer: { gap: space.xl, marginTop: space.sm },
}));
