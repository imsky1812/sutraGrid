import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { radius, space } from './theme';
import { makeStyles } from './themeContext';
import { Button, Txt } from './ui';

/** A whole screen for something that went wrong, with the fault verbatim. */
export function Fault({
  title,
  about,
  trace,
  action,
}: {
  title: string;
  about: string[];
  trace?: string[];
  action?: { label: string; onPress: () => void };
}) {
  const styles = useStyles();
  return (
    <View style={styles.screen}>
      <Txt kind="title">{title}</Txt>
      {about.map((line) => (
        <Txt key={line} tone="muted">
          {line}
        </Txt>
      ))}
      {trace ? (
        <ScrollView style={styles.trace} contentContainerStyle={{ gap: space.sm }}>
          {trace.map((line, i) => (
            <Text key={i} style={styles.mono}>
              {line}
            </Text>
          ))}
        </ScrollView>
      ) : null}
      {action ? <Button {...action} /> : null}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.sunken, justifyContent: 'center', padding: space.xl, gap: space.md },
  trace: {
    maxHeight: '55%',
    flexGrow: 0,
    backgroundColor: t.panel,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.line,
    padding: space.md,
  },
  mono: { color: t.ink, fontSize: 12, fontFamily: 'monospace' },
}));
