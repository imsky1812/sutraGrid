import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SessionProvider } from '../src/session';
import { ThemeProvider, useTheme } from '../src/themeContext';
import { missingConfig } from '../src/config';
import { clearLastCrash, CrashReport, installCrashHandler, readLastCrash } from '../src/crashlog';
import { ErrorBoundary } from '../src/ErrorBoundary';
import { Fault } from '../src/Fault';

// Armed at module scope so it covers failures during the first render.
installCrashHandler();

export default function RootLayout() {
  return (
    <ThemeProvider>
      <App />
    </ThemeProvider>
  );
}

function App() {
  const { theme } = useTheme();
  const [crash, setCrash] = useState<CrashReport | null>(null);

  useEffect(() => {
    // Shown once, then cleared, so a stale report does not greet every launch.
    readLastCrash().then(setCrash);
  }, []);

  // A build without its environment variables used to crash before rendering.
  // Saying so on screen turns a silent failure into something diagnosable from
  // the device itself.
  if (missingConfig.length > 0) {
    return (
      <Fault
        title="Configuration missing"
        about={[
          `This build was made without: ${missingConfig.join(', ')}.`,
          'Set them on the EAS environment used by the build profile, then rebuild.',
        ]}
      />
    );
  }

  if (crash) {
    return (
      <Fault
        title="The app closed unexpectedly"
        about={[new Date(crash.at).toLocaleString()]}
        trace={[crash.message, crash.stack]}
        action={{
          label: 'Continue',
          onPress: () => {
            clearLastCrash();
            setCrash(null);
          },
        }}
      />
    );
  }

  return (
    // The bottom sheet on the dashboard needs this at the root, not around the
    // sheet itself.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary>
        <SessionProvider>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.sunken } }} />
        </SessionProvider>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
