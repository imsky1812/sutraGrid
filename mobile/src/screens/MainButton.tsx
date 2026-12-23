import React, { useEffect, useRef, useState } from 'react';
import type { Action } from '../driving/action';
import { Button } from '../ui';

const GUARD_MS = 600;
const CONFIRM_MS = 4000;

const LABEL: Record<Action, string> = {
  dismiss: 'Dismiss warning',
  endCorridor: 'End green corridor',
  startCorridor: 'Start green corridor',
  planner: 'Open planner',
};

type Props = {
  action: Action;
  /** Which warning it would dismiss, when that is what it does. */
  about?: number;
  busy?: boolean;
  onPress: () => void;
};

/**
 * The driving view's one large button. What it does changes by itself, so each
 * meaning is a new button: a finger already on the old one does nothing, and
 * for a moment neither does a finger landing on the new one.
 */
export function MainButton(props: Props) {
  return <OneMeaning key={`${props.action} ${props.about ?? ''}`} {...props} />;
}

function OneMeaning({ action, busy, onPress }: Props) {
  const [confirming, setConfirming] = useState(false);
  const since = useRef(0);

  useEffect(() => {
    since.current = Date.now();
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  function press() {
    if (Date.now() - since.current < GUARD_MS) return;
    // Ending a corridor stops drivers being warned, so it takes two presses.
    if (action === 'endCorridor' && !confirming) return setConfirming(true);
    onPress();
  }

  return (
    <Button
      size="large"
      kind={action === 'startCorridor' ? 'corridor' : action === 'endCorridor' && !confirming ? 'plain' : 'main'}
      label={confirming ? 'Press again to end' : LABEL[action]}
      busy={busy}
      onPress={press}
    />
  );
}
