import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useSession } from '../src/session';
import { useTheme } from '../src/themeContext';

/** Auth gate: waits for the stored session to resolve before choosing a route. */
export default function Index() {
  const { session, loading } = useSession();
  const { theme } = useTheme();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme.sunken }}>
        <ActivityIndicator color={theme.blueFill} accessibilityLabel="Loading" />
      </View>
    );
  }

  return <Redirect href={session ? '/vehicle-setup' : '/login'} />;
}
