// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// Controls come from Quiete, so they look and behave the same in every app of the owner.
const quieteControls = {
  files: ['src/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [{
        name: 'react-native',
        importNames: ['Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'Switch', 'Button'],
        message: 'Use a Quiete control (QButton, QChip, QSwitch, …) or QPressable.',
      }],
    }],
  },
};

module.exports = defineConfig([
  expoConfig,
  quieteControls,
  { ignores: ['dist/*', 'apps-script/*'] },
]);
