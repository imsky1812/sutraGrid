import { useCallback, useRef, useState } from 'react';
import { chooseMode, initialMode, type Mode, nextMode } from '../driving/motion';

/** Which of the two views is open: by itself as the vehicle moves, or by hand. */
export function useMode() {
  const [state, setState] = useState(initialMode);
  const busy = useRef(false);

  const onSpeed = useCallback((speed: number | null) => {
    const now = Date.now();
    const held = busy.current;
    setState((s) => nextMode(s, speed, now, held));
  }, []);
  const choose = useCallback((mode: Mode) => setState((s) => chooseMode(s, mode)), []);
  /** While the driver is typing or waiting for an answer, the planner stays. */
  const setBusy = useCallback((now: boolean) => {
    busy.current = now;
  }, []);

  return { mode: state.mode, onSpeed, choose, setBusy };
}
