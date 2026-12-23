import { existsSync } from 'node:fs';
import type { ExpoConfig } from 'expo/config';

/**
 * Firebase's client config, which Android needs before it will issue a push
 * token. Optional on purpose: without it the app builds and runs exactly as
 * before, alerts arrive over Realtime while it is open, and only push to a
 * closed app is missing. Download it from the Firebase console and drop it
 * here; it holds public identifiers only and is safe to commit. The private
 * service-account key is a different file and must never be put here - it
 * goes to EAS (expo.dev > Credentials > FCM V1 service account key).
 */
const GOOGLE_SERVICES = './google-services.json';
const hasFirebase = existsSync(GOOGLE_SERVICES);

/** The console's typeface, from its npm package. */
const OVERPASS = './node_modules/@expo-google-fonts/overpass';

/**
 * Replaces app.json so the Maps key can come from the environment rather than
 * being committed. The Kotlin client's package name is reused deliberately: an
 * existing SHA-1-restricted Maps key stays valid.
 */
const config: ExpoConfig = {
  name: 'SUTRA Vehicle',
  slug: 'sutra-vehicle',
  // EAS account that owns the project. Set here rather than passed as
  // --account each time, since the login has access to more than one.
  owner: 'imsky1812s-org',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'sutra',
  // Day and Night both ship, and the app follows the phone until the driver
  // picks one. src/themeContext.tsx keeps the root background in step.
  userInterfaceStyle: 'automatic',
  backgroundColor: '#EFF2F6',

  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.sutra.vehicle',
  },

  android: {
    package: 'com.sutra.vehicle',
    adaptiveIcon: {
      // Matches the generated background layer, for launchers that ignore the
      // background image.
      backgroundColor: '#1257B8',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    ...(hasFirebase ? { googleServicesFile: GOOGLE_SERVICES } : {}),
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
    ],
    // No maps API key: tiles come from OpenFreeMap and routing from OSRM,
    // neither of which needs one.
  },

  web: {
    favicon: './assets/favicon.png',
  },

  extra: {
    // Written by hand because `eas init` cannot modify a dynamic config.
    // Not a secret - it appears in the public project URL.
    eas: {
      projectId: 'a6814d09-f918-4a62-98c8-ceba323a2e9a',
    },

    // Supabase connection, committed deliberately.
    //
    // These were previously supplied through EAS environment variables. Two
    // builds shipped without them: the variables existed, the profile declared
    // `environment: preview`, and `eas config` confirmed they loaded - yet they
    // were absent at bundle time. Rather than keep guessing at that mechanism,
    // the values live here, where they cannot go missing.
    //
    // Safe to commit: the anon key is publishable by design and constrained by
    // row-level security, and it is extractable from any APK we distribute, so
    // committing it exposes nothing a download would not. A service_role key
    // must never be added here.
    //
    // The environment still wins when set, so local development and any future
    // EAS environment keep working.
    supabaseUrl:
      process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://ytqpjxpzhgintwpbujcy.supabase.co',
    supabaseAnonKey:
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl0cXBqeHB6aGdpbnR3cGJ1amN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcwMTc2NjAsImV4cCI6MjEwMjU5MzY2MH0.SvD4RDu4K_e1Sz2YlGeaxhFQg7nxAE-TYlpqMWuFj6g',
  },

  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-system-ui',
    [
      'expo-splash-screen',
      {
        // The mark on each theme's canvas, so launch and first screen are
        // continuous.
        image: './assets/splash-icon.png',
        imageWidth: 180,
        resizeMode: 'contain',
        backgroundColor: '#EFF2F6',
        dark: { image: './assets/splash-icon-night.png', backgroundColor: '#243143' },
      },
    ],
    [
      // Embedded rather than loaded, so the first frame already has it. On
      // Android the three weights make one family, which is what lets
      // fontWeight choose between them.
      'expo-font',
      {
        android: {
          fonts: [
            {
              fontFamily: 'Overpass',
              fontDefinitions: [
                { path: `${OVERPASS}/400Regular/Overpass_400Regular.ttf`, weight: 400 },
                { path: `${OVERPASS}/600SemiBold/Overpass_600SemiBold.ttf`, weight: 600 },
                { path: `${OVERPASS}/800ExtraBold/Overpass_800ExtraBold.ttf`, weight: 800 },
              ],
            },
          ],
        },
        ios: {
          fonts: [
            `${OVERPASS}/400Regular/Overpass_400Regular.ttf`,
            `${OVERPASS}/600SemiBold/Overpass_600SemiBold.ttf`,
            `${OVERPASS}/800ExtraBold/Overpass_800ExtraBold.ttf`,
          ],
        },
      },
    ],
    [
      'expo-location',
      {
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        locationAlwaysAndWhenInUsePermission:
          'SUTRA shares your location with traffic control while you are on duty.',
      },
    ],
    [
      'expo-notifications',
      {
        color: '#1257B8',
        // Bundled as a raw resource so the alert channel can use it. Regenerate
        // with scripts/generate-beep.mjs.
        sounds: ['./assets/sounds/alert_beep.wav'],
      },
    ],
  ],
};

export default config;
