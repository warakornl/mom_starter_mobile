/**
 * withSqliteBackupExclusion — Expo config plugin (DR-4 backup-exclusion).
 *
 * Requirement (docs/compliance/direct-rest-offline-resilience-pdpa-assessment.md
 * §2.1 DR-4): the on-device SQLite health/offline-persistence database file
 * MUST be excluded from OS-level auto-backup (iCloud/iTunes on iOS; Google
 * "Backup my data" on Android) — a stolen backup must not leak health data.
 *
 * Why this can't be a plain JS call:
 *   expo-sqlite (SDK 54, v16.0.10) has NO JS-exposed API for
 *   NSURLIsExcludedFromBackupKey (iOS) — verified against the package source
 *   (packages/expo-sqlite/src/*.ts) — and its default database directory on
 *   iOS is `Documents/SQLite/` (see ios/SQLiteModule.swift
 *   `defaultDatabaseDirectory`), which IS included in iCloud/iTunes backups
 *   by default. There is no pure-JS way to opt a file out of backup; it must
 *   be set natively via `URLResourceValues.isExcludedFromBackupKey` on the
 *   file URL. This plugin injects that call into AppDelegate.swift so it
 *   runs once at every app launch (idempotent — setting the flag on an
 *   already-flagged file is a harmless no-op).
 *
 * iOS: appends a snippet to `application(_:didFinishLaunchingWithOptions:)`
 *   in AppDelegate.swift that resolves
 *   `<Documents>/SQLite/<MOMSTARTER_DB_FILENAME>` (mirrors
 *   src/db/expoSqliteGateway.ts's MOMSTARTER_DB_FILENAME + expo-sqlite's own
 *   `defaultDatabaseDirectory` path convention — keep these three in sync if
 *   either ever changes) and sets isExcludedFromBackupKey = true on it,
 *   swallowing any error (best-effort — file may not exist yet on first
 *   launch before any migration has run; the flag is (re)applied on every
 *   subsequent launch once the DB file exists).
 *
 * Android: sets `android.allowBackup = false` in app.json directly (a plain
 *   manifest attribute — no plugin needed for that half; see app.json). This
 *   plugin only handles the iOS half, which requires native code.
 *
 * REQUIRES AN EAS DEV/PROD BUILD to take effect — this is native
 * (AppDelegate) config, not a JS/OTA-updatable change. `expo prebuild` (or
 * an EAS build) must run AFTER this plugin is added to app.json's `plugins`
 * array for the native project to pick it up. It does NOT run under Expo Go.
 */
const { withAppDelegate } = require('@expo/config-plugins');

/** MUST match src/db/expoSqliteGateway.ts's MOMSTARTER_DB_FILENAME. */
const DB_FILENAME = 'momstarter.db';

const MARKER = '// [withSqliteBackupExclusion] DR-4: exclude SQLite DB from backup';

const SWIFT_SNIPPET = `
    ${MARKER}
    do {
      let docs = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
      var dbUrl = docs.appendingPathComponent("SQLite").appendingPathComponent("${DB_FILENAME}")
      if FileManager.default.fileExists(atPath: dbUrl.path) {
        var resourceValues = URLResourceValues()
        // NOTE: the URLResourceValues STRUCT property is 'isExcludedFromBackup'
        // (Bool?) -- NOT 'isExcludedFromBackupKey'. The '...Key' name is the
        // separate URLResourceKey used with the NSURL setResourceValue(_:forKey:)
        // API. A wrong name compiles-never (Swift error at xcodebuild), so it is
        // NOT caught by a string-injection unit test -- only by a real build.
        resourceValues.isExcludedFromBackup = true
        try? dbUrl.setResourceValues(resourceValues)
      }
    } catch {
      // Best-effort — DR-4 exclusion is re-attempted on every launch; a
      // failure here (e.g. DB not created yet) must never block app startup.
    }
`;

function withSqliteBackupExclusion(config) {
  return withAppDelegate(config, (cfg) => {
    const { contents, language } = cfg.modResults;

    if (language !== 'swift') {
      // SDK 54 default is Swift AppDelegate. If a future SDK or a project
      // override switches to Objective-C, fail loudly at prebuild time
      // rather than silently skipping DR-4 — this is a compliance gate.
      throw new Error(
        'withSqliteBackupExclusion: AppDelegate is not Swift (got "' +
          language +
          '"). This plugin only knows how to inject the DR-4 backup-exclusion ' +
          'snippet into Swift AppDelegate — update the plugin before proceeding.',
      );
    }

    if (contents.includes(MARKER)) {
      // Idempotent — running prebuild twice must not duplicate the snippet.
      return cfg;
    }

    // The SDK 54 Swift AppDelegate writes the signature across MULTIPLE lines
    // and with a `= nil` default, e.g.:
    //   public override func application(
    //     _ application: UIApplication,
    //     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    //   ) -> Bool {
    // A single-line anchor string is therefore too brittle — it broke silently
    // on the SDK 51->54 AppDelegate rewrite. Locate the method body tolerantly:
    // find `didFinishLaunchingWithOptions`, then the `-> Bool` return that
    // follows it, then the first `{` after that (the method body's opening
    // brace), and inject right after that brace. (The first `didFinish...`
    // occurrence is the signature; the second is the `super.application(...)`
    // call further down, which we never reach because indexOf finds the first.)
    const methodIndex = contents.indexOf('didFinishLaunchingWithOptions');
    const boolIndex = methodIndex === -1 ? -1 : contents.indexOf('-> Bool', methodIndex);
    const braceIndex = boolIndex === -1 ? -1 : contents.indexOf('{', boolIndex);
    if (methodIndex === -1 || boolIndex === -1 || braceIndex === -1) {
      throw new Error(
        'withSqliteBackupExclusion: could not find the didFinishLaunchingWithOptions ' +
          'method body in AppDelegate.swift to inject the DR-4 backup-exclusion snippet ' +
          '(the AppDelegate structure may have changed — update this plugin).',
      );
    }

    const insertAt = braceIndex + 1;
    const newContents =
      contents.slice(0, insertAt) + SWIFT_SNIPPET + contents.slice(insertAt);

    cfg.modResults.contents = newContents;
    return cfg;
  });
}

module.exports = withSqliteBackupExclusion;
