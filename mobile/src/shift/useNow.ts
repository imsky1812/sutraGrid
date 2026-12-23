import { useEffect, useState } from 'react';

/**
 * The time, for what has to leave the screen on its own: a warning that has
 * expired, or a speed too old to believe.
 */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
