import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { EMAIL_CONFIRMED_URL } from '../src/config';
import type { Notice as Note } from '../src/shift/useNotice';
import { supabase } from '../src/supabase';
import { space } from '../src/theme';
import { makeStyles } from '../src/themeContext';
import { Button, Field, Notice, Txt } from '../src/ui';

export default function Login() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  async function submit(mode: 'signIn' | 'signUp') {
    const refuse = (text: string) => setNote({ text, tone: 'warning' });
    setNote(null);

    if (!email.trim()) return refuse('Enter the email your fleet account uses.');
    if (password.length < 6) return refuse('Passwords are at least 6 characters.');

    setBusy(true);
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } =
        mode === 'signIn'
          ? await supabase.auth.signInWithPassword(credentials)
          : await supabase.auth.signUp({
              ...credentials,
              options: { emailRedirectTo: EMAIL_CONFIRMED_URL },
            });
      if (error) return refuse(error.message);

      // With email confirmation on, signUp returns a user but no session.
      // Routing onward would land on a screen the driver is not signed in for.
      if (!data.session) {
        return setNote({
          text: 'Check your email and tap the link to confirm, then come back here and sign in.',
          tone: 'plain',
        });
      }
    } catch (e) {
      return refuse((e as Error).message);
    } finally {
      setBusy(false);
    }

    router.replace('/vehicle-setup');
  }

  return (
    <View style={styles.screen}>
      {/* Padding on both platforms: drawing edge to edge, Android no longer
          resizes the window for the keyboard, so nothing else lifts the form. */}
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.xl },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.group}>
            <Txt kind="title">SUTRA Vehicle</Txt>
            <Txt tone="muted">
              Warnings for the road ahead. Your position goes to traffic control only during a shift.
            </Txt>
          </View>

          <View style={styles.group}>
            <Txt kind="strong">Email</Txt>
            <Field
              label="Email"
              placeholder="driver@example.com"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              value={email}
              onChangeText={setEmail}
              editable={!busy}
            />
          </View>
          <View style={styles.group}>
            <Txt kind="strong">Password</Txt>
            <Field
              label="Password"
              placeholder="At least 6 characters"
              secureTextEntry
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              value={password}
              onChangeText={setPassword}
              editable={!busy}
            />
          </View>

          {note ? <Notice {...note} /> : null}

          <View style={styles.actions}>
            <Button label="Sign in" busy={busy} onPress={() => submit('signIn')} />
            <Button kind="plain" label="Create an account" disabled={busy} onPress={() => submit('signUp')} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.sunken },
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: space.xl, gap: space.lg },
  group: { gap: space.sm },
  actions: { gap: space.md, marginTop: space.sm },
}));
