import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  describeViolation,
  fetchTrips,
  fetchViolations,
  formatDuration,
  HISTORY_DAYS,
  summarize,
  Trip,
  Violation,
} from '../src/history';
import { Icon } from '../src/icons';
import { space } from '../src/theme';
import { makeStyles, useTheme } from '../src/themeContext';
import { Card, IconButton, Notice, Plate, Txt } from '../src/ui';

/**
 * A driver's own last week: trips and the rules broken on them.
 *
 * Deliberately the driver's own record, read under the same row-level security
 * as everything else. If a traffic authority can see how someone drove, the
 * person who drove should be able to see it too.
 */
export default function History() {
  const { vehicleId, plate } = useLocalSearchParams<{ vehicleId: string; plate?: string }>();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { theme } = useTheme();

  const [trips, setTrips] = useState<Trip[]>([]);
  const [violations, setViolations] = useState<Violation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [t, v] = await Promise.all([fetchTrips(vehicleId), fetchViolations(vehicleId)]);
      setTrips(t);
      setViolations(v);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [vehicleId]);

  useEffect(() => {
    load();
  }, [load]);

  const total = summarize(trips);
  // Without an answer there is nothing to say about the week.
  const answered = !loading && !error;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + space.lg }]}>
        <IconButton
          name="back"
          label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/vehicle-setup'))}
        />
        <View style={styles.fill}>
          {plate ? <Plate size={20}>{plate}</Plate> : <Txt kind="title">Your history</Txt>}
          <Txt kind="small" tone="muted">
            Last {HISTORY_DAYS} days
          </Txt>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={load}
            tintColor={theme.blueFill}
            colors={[theme.blueFill]}
            progressBackgroundColor={theme.panel}
          />
        }
      >
        {error ? <Notice text={error} tone="warning" /> : null}

        <Card style={styles.totals}>
          <Total value={total.km.toFixed(1)} label="km driven" />
          <Total value={formatDuration(total.minutes)} label="driving" />
          <Total value={total.topSpeed.toFixed(0)} label="km/h, the fastest" />
          <Total value={String(violations.length)} label="rule breaks" warn={violations.length > 0} />
        </Card>

        <Txt kind="heading" style={styles.section}>
          Trips
        </Txt>
        {answered && trips.length === 0 ? (
          <Txt tone="muted">
            No trips in the last {HISTORY_DAYS} days. Time spent parked is not counted as driving.
          </Txt>
        ) : null}
        {trips.map((trip) => {
          const started = new Date(trip.started_at);
          const minutes = (new Date(trip.ended_at).getTime() - started.getTime()) / 60_000;
          const broken = trip.violations;
          return (
            <Card key={`${trip.trip_no}-${trip.started_at}`} style={styles.entry}>
              <Txt kind="strong">
                {started.toLocaleString([], {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </Txt>
              <Txt>
                {`${(Number(trip.distance_m) / 1000).toFixed(1)} km in ${formatDuration(minutes)}, top ${Math.round(trip.top_speed)} km/h`}
              </Txt>
              <Txt kind="small" tone={broken > 0 ? 'amber' : 'muted'}>
                {broken > 0 ? `${broken} rule break${broken === 1 ? '' : 's'}` : 'No rule breaks'}
              </Txt>
            </Card>
          );
        })}

        <Txt kind="heading" style={styles.section}>
          Rule breaks
        </Txt>
        {answered && violations.length === 0 ? <Txt tone="muted">None this week.</Txt> : null}
        {violations.map((v) => {
          const d = describeViolation(v);
          return (
            <Card key={`${v.kind}-${v.occurred_at}`} style={styles.breach}>
              <Icon name="warning" color={theme.amber} />
              <View style={styles.fill}>
                <Txt kind="strong">{d.title}</Txt>
                <Txt>{d.detail}</Txt>
                <Txt kind="small" tone="muted">
                  {new Date(v.occurred_at).toLocaleString([], {
                    weekday: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Txt>
              </View>
            </Card>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Total({ value, label, warn = false }: { value: string; label: string; warn?: boolean }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%' }} accessible accessibilityLabel={`${value} ${label}`}>
      <Txt kind="title" tone={warn ? 'amber' : 'ink'}>
        {value}
      </Txt>
      <Txt kind="small" tone="muted">
        {label}
      </Txt>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.sunken },
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  content: { paddingHorizontal: space.lg, gap: space.md },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  section: { marginTop: space.md },
  entry: { gap: 2 },
  breach: { flexDirection: 'row', gap: space.md },
}));
