import React from 'react';
import { View } from 'react-native';
import type { Hazard } from '../driving/hazard';
import { Icon } from '../icons';
import { day, lift, radius, space } from '../theme';
import { makeStyles, useTheme } from '../themeContext';
import { IconButton, Txt } from '../ui';

/**
 * A warning. Red is kept for an emergency vehicle, and every card also says in
 * words what it is.
 */
export function WarningCard({
  hazard,
  large = false,
  onDismiss,
}: {
  hazard: Hazard;
  /** For the driving view, where it is read at arm's length. */
  large?: boolean;
  /** Left out in the driving view, whose one large button does this. */
  onDismiss?: (id: number) => void;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  const { tone, title, detail, others } = hazard;
  const ink = ({ emergency: 'onRed', warning: 'onAmber', plain: 'ink' } as const)[tone];
  const icon = ({ emergency: 'AMBULANCE', warning: 'warning', plain: 'message' } as const)[tone];
  const more = others > 0 ? `${others} more` : null;

  return (
    <View testID={`warning-${hazard.id}`} style={[styles.card, styles[tone]]}>
      <View
        style={styles.words}
        accessible
        accessibilityLabel={`${title}. ${detail}${more ? ` ${more}.` : ''}`}
        accessibilityLiveRegion="assertive"
      >
        <Icon name={icon} size={large ? 40 : 26} color={theme[ink]} />
        <View style={styles.text}>
          <Txt kind={large ? 'title' : 'heading'} tone={ink} numberOfLines={2} maxFontSizeMultiplier={1.3}>
            {title}
          </Txt>
          <Txt tone={ink} numberOfLines={large ? 4 : undefined} maxFontSizeMultiplier={1.4}>
            {detail}
          </Txt>
          {more ? (
            <Txt kind="strong" tone={ink} maxFontSizeMultiplier={1.4}>
              {more}
            </Txt>
          ) : null}
        </View>
      </View>
      {onDismiss ? (
        <IconButton name="close" label={`Dismiss ${title}`} onPress={() => onDismiss(hazard.id)} />
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  card: {
    ...lift,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
  },
  words: { flex: 1, flexDirection: 'row', gap: space.md },
  text: { flex: 1, gap: 2 },
  // Day's red in both themes: white text on Night's is too faint to read.
  emergency: { backgroundColor: day.redFill },
  warning: { backgroundColor: t.amberFill },
  plain: { backgroundColor: t.panel },
}));
