import { isLive, type Alert } from '../alerts';

/** The one warning a driver is shown, in words short enough for a glance. */
export type Hazard = {
  id: number;
  /** Red is for an emergency vehicle and nothing else. */
  tone: 'emergency' | 'warning' | 'plain';
  title: string;
  detail: string;
  /** How many more are waiting behind it. */
  others: number;
};

type Kind = { order: number; tone: Hazard['tone']; title: string; prefix?: string };

const COLLISION = 'Collision risk:';
const WRONG_WAY = 'Wrong way:';
const SPEEDING = 'Overspeeding:';

/** The server names these three only in how the message begins. */
const begins = (alert: Alert, prefix: string) => alert.message.startsWith(prefix);

function kindOf(alert: Alert): Kind {
  if (begins(alert, COLLISION)) {
    return { order: 1, tone: 'warning', title: 'Collision risk', prefix: COLLISION };
  }
  if (alert.category === 'EMERGENCY') return { order: 2, tone: 'emergency', title: 'Give way' };
  if (alert.severity === 'CRITICAL') {
    return begins(alert, WRONG_WAY)
      ? { order: 3, tone: 'warning', title: 'Wrong way', prefix: WRONG_WAY }
      : { order: 3, tone: 'warning', title: 'Danger' };
  }
  switch (alert.category) {
    case 'HAZARD':
      return { order: 4, tone: 'warning', title: 'Take care' };
    case 'RULE':
      return begins(alert, SPEEDING)
        ? { order: 5, tone: 'warning', title: 'Slow down', prefix: SPEEDING }
        : { order: 5, tone: 'warning', title: 'Rule reminder' };
    case 'CONGESTION':
      return { order: 6, tone: 'warning', title: 'Traffic ahead' };
    default:
      // MESSAGE, and any kind a newer server adds.
      return { order: 7, tone: 'plain', title: 'Message from control' };
  }
}

const sentAt = (alert: Alert) => new Date(alert.created_at).getTime();

/** Every alert still in force, most urgent first and newest first within that. */
export function byUrgency(alerts: Alert[], now: number): Alert[] {
  return alerts
    .filter((alert) => isLive(alert, now))
    .sort((a, b) => kindOf(a).order - kindOf(b).order || sentAt(b) - sentAt(a));
}

/** Speeding is about this moment. The planner still lists it for its full life. */
const SPEEDING_SHOWN_MS = 30_000;

export function nextHazard(alerts: Alert[], now: number): Hazard | null {
  const waiting = byUrgency(alerts, now).filter(
    (alert) => !begins(alert, SPEEDING) || now - sentAt(alert) <= SPEEDING_SHOWN_MS,
  );
  const [first] = waiting;
  if (!first) return null;

  return { ...toHazard(first), others: waiting.length - 1 };
}

/** One alert in the words a warning card shows. */
export function toHazard(alert: Alert): Hazard {
  const { tone, title, prefix } = kindOf(alert);
  return { id: alert.id, tone, title, detail: detailOf(alert.message, prefix), others: 0 };
}

/** The message without the words the title already says. */
function detailOf(message: string, prefix = ''): string {
  const rest = message.slice(prefix.length).trim();
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
