import type { Hazard } from './hazard';

/** What the driving view's one large button does. */
export type Action = 'dismiss' | 'endCorridor' | 'startCorridor' | 'planner';

export function mainAction(s: {
  hazard: Hazard | null;
  authorized: boolean;
  corridorOpen: boolean;
  hasDestination: boolean;
  hasPosition: boolean;
}): Action {
  if (s.hazard) return 'dismiss';
  if (s.corridorOpen) return 'endCorridor';
  if (s.authorized && s.hasDestination && s.hasPosition) return 'startCorridor';
  return 'planner';
}
