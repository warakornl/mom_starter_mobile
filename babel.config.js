module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // react-native-reanimated v4 (react-native-keyboard-controller peer dep,
    // keyboard-handling-ui.md) — the worklets babel plugin MUST be listed
    // LAST per Reanimated's documented requirement.
    plugins: ['react-native-reanimated/plugin'],
  };
};
