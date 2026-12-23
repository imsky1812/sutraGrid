// ESLint flat config for the Expo app (SDK 57 uses flat config, SDK 53+).
// Extends eslint-config-expo, which already bundles the React, React Native,
// React Hooks and TypeScript rules Expo recommends. Lint-only on purpose:
// formatting (Prettier) is deliberately left out for now to avoid a repo-wide
// reformat; add it later if the team wants enforced formatting.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

module.exports = defineConfig([
  expoConfig,
  // Generated and native output — never hand-edited, so never linted.
  { ignores: ['dist/*', 'dashboard-dist/*', 'console-dist/*', '.expo/*', 'android/*', 'ios/*', 'coverage/*'] },

  // `set-state-in-effect` is an aggressive React-Compiler-era rule. The screens
  // use an idiomatic async fetch-on-mount (useEffect(load, [load]) where `load`
  // sets loading/error/data) which it flags, but which is correct and fully
  // covered by tests. Keep it visible as a warning rather than failing CI on a
  // standard pattern; revisit if/when the app adopts the React Compiler.
  { rules: { 'react-hooks/set-state-in-effect': 'warn' } },

  // Jest globals for the test suite and its setup file. React Native test files
  // call jest.mock() before imports (mocks must be hoisted first) and use
  // require() for isolated/after-mock module loading — both are the intended
  // Jest patterns here, so the generic import rules are turned off for tests.
  {
    files: ['**/__tests__/**/*.{ts,tsx,js,jsx}', '**/*.test.{ts,tsx,js,jsx}', 'jest.setup.js'],
    languageOptions: { globals: { ...globals.jest } },
    rules: {
      'import/first': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // Node globals for build/util scripts (Buffer, process, etc.).
  {
    files: ['scripts/**/*.{js,mjs,cjs}', '*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
]);
