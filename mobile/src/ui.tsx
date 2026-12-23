import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  Text,
  TextInput,
  TextInputProps,
  TextProps,
  View,
  ViewStyle,
} from 'react-native';
import { Icon, type IconName } from './icons';
import { radius, space, text, type Theme } from './theme';
import { makeStyles, type ThemeChoice, useTheme } from './themeContext';

/** Text in the app's typeface. Every word on screen goes through this. */
export function Txt({
  kind = 'body',
  tone = 'ink',
  style,
  ...rest
}: TextProps & { kind?: keyof typeof text; tone?: Exclude<keyof Theme, 'name'> }) {
  const { theme } = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={kind === 'title' ? 1.5 : undefined}
      {...rest}
      style={[text[kind], { color: theme[tone] }, style]}
    />
  );
}

export function Button({
  label,
  name = label,
  onPress,
  kind = 'main',
  size = 'normal',
  icon,
  busy = false,
  disabled = false,
  style,
}: {
  label: string;
  /** Said by a screen reader when the visible words are too short on their own. */
  name?: string;
  onPress: () => void;
  /** main: the way forward. plain: anything else. corridor: opens a corridor. */
  kind?: 'main' | 'plain' | 'corridor';
  size?: 'normal' | 'large';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  const color = { main: theme.onBlue, plain: theme.blue, corridor: theme.onGreen }[kind];
  const off = busy || disabled;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        styles[kind],
        size === 'large' && styles.large,
        off && styles.off,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={size === 'large' ? 26 : 21} color={color} /> : null}
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.4}
            style={[size === 'large' ? text.heading : text.strong, styles.buttonText, { color }]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** An icon that can be pressed. The label is what a screen reader says. */
export function IconButton({
  name,
  label,
  onPress,
  style,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, style]}
    >
      <Icon name={name} color={theme.blue} />
    </Pressable>
  );
}

/** Words that can be pressed, where a button would shout. */
export function Link({
  label,
  name = label,
  onPress,
  style,
}: {
  label: string;
  name?: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed && styles.pressed, style]}
    >
      <Txt kind="strong" tone="blue" maxFontSizeMultiplier={1.4}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** One line of a list that can be pressed. */
export function Row({
  icon,
  label,
  detail,
  end,
  onPress,
  selected = false,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  /** Under the label. */
  detail?: string;
  /** At the far side, such as a distance. */
  end?: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, detail, end].filter(Boolean).join(', ')}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        selected && styles.rowOn,
        disabled && styles.off,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} color={theme.blue} />
      <View style={styles.rowWords}>
        <Txt kind="strong" numberOfLines={2}>
          {label}
        </Txt>
        {detail ? (
          <Txt kind="small" tone="muted" numberOfLines={2}>
            {detail}
          </Txt>
        ) : null}
      </View>
      {end ? <Txt tone="muted">{end}</Txt> : null}
    </Pressable>
  );
}

const THEMES: { key: ThemeChoice; label: string }[] = [
  { key: 'system', label: 'Automatic' },
  { key: 'day', label: 'Day' },
  { key: 'night', label: 'Night' },
];

/** Automatic follows the phone. */
export function ThemePicker() {
  const { choice, choose } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <Txt kind="heading">Colours</Txt>
      <Choice items={THEMES} value={choice} onChange={choose} />
    </View>
  );
}

/** The number plate: how a vehicle is named everywhere, here and in the console. */
export function Plate({ children, size = 17 }: { children: string; size?: number }) {
  const styles = useStyles();
  return (
    <View style={[styles.plate, { borderWidth: size > 20 ? 2 : 1.5 }]}>
      <Text
        numberOfLines={1}
        // A plate cut short names another vehicle, so it shrinks instead.
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        maxFontSizeMultiplier={1.3}
        style={[text.heading, styles.plateText, { fontSize: size, lineHeight: size * 1.25 }]}
      >
        {children}
      </Text>
    </View>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[useStyles().card, style]}>{children}</View>;
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const styles = useStyles();
  const { theme } = useTheme();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={theme.muted}
      selectionColor={theme.blueFill}
      maxFontSizeMultiplier={1.6}
      {...props}
      style={[text.body, styles.field, style]}
    />
  );
}

type TabItem<K extends string> = {
  key: K;
  label: string;
  icon: IconName;
  /** Said by a screen reader when the visible word is too short on its own. */
  name?: string;
};

export function Tabs<K extends string>({
  items,
  value,
  onChange,
}: {
  items: TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
}) {
  const styles = useStyles();
  const { theme } = useTheme();
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {items.map((item) => {
        const open = item.key === value;
        const tone = open ? 'blue' : 'muted';
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.name ?? item.label}
            accessibilityState={{ selected: open }}
            onPress={() => onChange(item.key)}
            style={[styles.tab, open && styles.tabOpen]}
          >
            <Icon name={item.icon} color={theme[tone]} />
            <Txt
              kind="small"
              tone={tone}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.15}
              style={styles.tabText}
            >
              {item.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One of a few, all visible. */
export function Choice<K extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.choice} accessibilityRole="radiogroup">
      {items.map((item) => {
        const chosen = item.key === value;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="radio"
            accessibilityLabel={item.label}
            accessibilityState={{ checked: chosen }}
            onPress={() => onChange(item.key)}
            style={[styles.choiceItem, chosen && styles.choiceItemOn]}
          >
            <Txt kind="strong" tone={chosen ? 'onBlue' : 'ink'} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {item.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** An answer to something the driver did, or something that went wrong. */
export function Notice({ text: words, tone }: { text: string; tone: 'warning' | 'plain' }) {
  const styles = useStyles();
  const { theme } = useTheme();
  const warning = tone === 'warning';
  return (
    <View
      accessible
      accessibilityLabel={words}
      accessibilityLiveRegion="polite"
      style={[styles.notice, warning && styles.noticeWarning]}
    >
      <Icon name={warning ? 'warning' : 'check'} size={21} color={warning ? theme.amber : theme.muted} />
      <Txt kind="small" tone={warning ? 'amber' : 'ink'} style={styles.noticeText}>
        {words}
      </Txt>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 52,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    borderWidth: 1.5,
  },
  large: { minHeight: 68, borderRadius: radius.card },
  main: { backgroundColor: t.blueFill, borderColor: t.blueFill },
  plain: { backgroundColor: t.panel, borderColor: t.lineStrong },
  corridor: { backgroundColor: t.greenFill, borderColor: t.greenFill },
  off: { opacity: 0.55 },
  pressed: { opacity: 0.75 },
  buttonText: { flexShrink: 1, textAlign: 'center' },

  iconButton: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: t.lineStrong,
    backgroundColor: t.panel,
  },
  link: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },

  plate: {
    alignSelf: 'flex-start',
    backgroundColor: t.plate,
    borderColor: t.plateEdge,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  plateText: { color: t.plateInk, letterSpacing: 0.5 },

  card: { backgroundColor: t.panel, borderRadius: radius.card, padding: space.lg, gap: space.md },

  field: {
    minWidth: 0,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: t.lineStrong,
    borderRadius: radius.control,
    backgroundColor: t.panel,
    color: t.ink,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 54,
    paddingVertical: space.sm,
    // Out to the sides, so the words stay in line with the rest when a wash
    // is drawn behind them.
    marginHorizontal: -space.sm,
    paddingHorizontal: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: t.line,
  },
  rowOn: { backgroundColor: t.blueWash },
  rowWords: { flex: 1 },

  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: t.line },
  tab: {
    flex: 1,
    minHeight: 58,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  tabOpen: { borderBottomColor: t.blueFill },
  tabText: { fontWeight: '600' },

  choice: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choiceItem: {
    // Even widths, until large text needs a second line.
    flexGrow: 1,
    minWidth: '30%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: t.lineStrong,
    backgroundColor: t.panel,
  },
  choiceItemOn: { backgroundColor: t.blueFill, borderColor: t.blueFill },

  notice: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.control,
    backgroundColor: t.sunken,
  },
  noticeWarning: { backgroundColor: t.amberWash },
  noticeText: { flex: 1 },
}));
