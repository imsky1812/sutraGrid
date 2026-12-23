import { useCallback, useEffect, useState } from 'react';

export type Notice = { text: string; tone: 'warning' | 'plain' };
export type Say = (text: string, tone?: Notice['tone']) => void;

const PLAIN_MS = 10_000;

/** The one line of text the shift screen uses to answer an action. */
export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const say = useCallback<Say>((text, tone = 'warning') => setNotice({ text, tone }), []);
  const clear = useCallback(() => setNotice(null), []);

  // Good news leaves by itself. A problem stays until the next action.
  useEffect(() => {
    if (notice?.tone !== 'plain') return;
    const timer = setTimeout(() => setNotice(null), PLAIN_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return { notice, say, clear };
}
