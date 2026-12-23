import { useCallback, useState } from 'react';

export type Notice = { text: string; tone: 'warning' | 'plain' };
export type Say = (text: string, tone?: Notice['tone']) => void;

/** The one line of text the shift screen uses to answer an action. */
export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const say = useCallback<Say>((text, tone = 'warning') => setNotice({ text, tone }), []);
  const clear = useCallback(() => setNotice(null), []);
  return { notice, say, clear };
}
