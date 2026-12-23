import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard } from 'react-native';

type Sheet = { snapToIndex(index: number): void };

/**
 * Keeps the sheet's text boxes above the keyboard.
 *
 * Android no longer shrinks the window for the keyboard when drawing edge to
 * edge, so the sheet's fields sat underneath it. While typing, the sheet opens
 * to the top and the screen drops its header and tabs, which puts the field
 * near the top of the screen: above the keyboard on any phone.
 */
export function useKeyboardSheet(sheet: RefObject<Sheet | null>) {
  const [typing, setTyping] = useState(false);
  const index = useRef(0);
  const indexBefore = useRef(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      indexBefore.current = index.current;
      setTyping(true);
      sheet.current?.snapToIndex(1);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setTyping(false);
      sheet.current?.snapToIndex(indexBefore.current);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [sheet]);

  const onSheetChange = useCallback((next: number) => {
    index.current = next;
  }, []);

  return { typing, onSheetChange };
}
