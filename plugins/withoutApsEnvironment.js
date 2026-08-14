/**
 * withoutApsEnvironment — remove the `aps-environment` iOS entitlement.
 *
 * Why: `expo-notifications` adds `aps-environment` (the Push Notifications
 * capability) to the iOS entitlements whenever the plugin is present. This app
 * uses ONLY LOCAL notifications — `src/notifications/notificationsAdapter.ts`
 * calls `scheduleNotificationAsync` and there is NO remote-push code anywhere
 * (no `getDevicePushTokenAsync` / `getExpoPushTokenAsync`). Local notifications
 * do NOT require `aps-environment`, so the entitlement is dead weight.
 *
 * The concrete problem it causes: a FREE/Personal Apple team cannot provision
 * the Push Notifications capability, so `npx expo run:ios --device` fails with
 * "Personal development teams ... do not support the Push Notifications
 * capability." Stripping the unused entitlement lets a free team build onto a
 * real device for UAT.
 *
 * IMPORTANT: this MUST run AFTER `expo-notifications` in app.json's `plugins`
 * array so it removes what that plugin added. If remote push is ever added to
 * the app, REMOVE this plugin and provision with a PAID Apple Developer account
 * (free teams still can't do push).
 */
const { withEntitlementsPlist } = require('@expo/config-plugins');

module.exports = function withoutApsEnvironment(config) {
  return withEntitlementsPlist(config, (cfg) => {
    if (cfg.modResults && 'aps-environment' in cfg.modResults) {
      delete cfg.modResults['aps-environment'];
    }
    return cfg;
  });
};
