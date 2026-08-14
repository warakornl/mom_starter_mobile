/**
 * Regression test for withSqliteBackupExclusion.js (DR-4 backup-exclusion).
 *
 * Context: the plugin broke silently on the SDK 51 -> 54 AppDelegate.swift
 * rewrite. The old anchor matched a SINGLE-LINE
 * `didFinishLaunchingWithOptions ... -> Bool {` signature; SDK 54 emits the
 * signature split across MULTIPLE lines with a `= nil` default (see
 * ios/MomStarter/AppDelegate.swift), so `expo prebuild` threw and the DR-4
 * compliance gate (SQLite DB excluded from OS backup) would have been
 * silently disabled on any fresh build. There was no test for this plugin.
 *
 * This suite invokes the plugin's real mod function directly (no mocking of
 * @expo/config-plugins, no filesystem, no real prebuild) — hermetic and
 * deterministic.
 */
const withSqliteBackupExclusion = require('./withSqliteBackupExclusion');

const MARKER = '// [withSqliteBackupExclusion] DR-4: exclude SQLite DB from backup';

/**
 * SDK 54's real generated AppDelegate.swift shape: the
 * didFinishLaunchingWithOptions signature is split across multiple lines
 * with a `= nil` default. Mirrors ios/MomStarter/AppDelegate.swift.
 */
const SDK54_MULTILINE_APP_DELEGATE = `import Expo
import React
import ReactAppDependencyProvider

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    bindReactNativeFactory(factory)

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

/** The old (pre-SDK-54) single-line signature form. */
const SDK51_SINGLELINE_APP_DELEGATE = `import Expo
import React

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  public override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    bindReactNativeFactory(factory)

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

/**
 * Registers the plugin's mod on a fake Expo config and invokes it directly,
 * mirroring what @expo/config-plugins' withMod/compileModsAsync would do at
 * prebuild time — without running a real prebuild.
 */
async function runPlugin({ contents, language = 'swift' }) {
  const config = withSqliteBackupExclusion({ name: 'MomStarter', slug: 'momstarter' });
  const appDelegateMod = config.mods.ios.appDelegate;
  const result = await appDelegateMod({
    modResults: { contents, language },
    modRequest: { platform: 'ios', projectRoot: '/fake', modName: 'appDelegate' },
    modRawConfig: {},
  });
  return result.modResults.contents;
}

describe('withSqliteBackupExclusion', () => {
  it('injects the DR-4 snippet inside the method body on the SDK 54 MULTI-LINE signature (the case that regressed)', async () => {
    const output = await runPlugin({ contents: SDK54_MULTILINE_APP_DELEGATE });

    expect(output).toContain(MARKER);
    expect(output).toContain('isExcludedFromBackupKey = true');
    expect(output).toContain('appendingPathComponent("SQLite")');
    expect(output).toContain('appendingPathComponent("momstarter.db")');

    // The snippet must land AFTER the method's opening brace and BEFORE the
    // method's real first statement (`let delegate = ReactNativeDelegate()`).
    const braceIndex = output.indexOf('-> Bool {') + '-> Bool {'.length;
    const markerIndex = output.indexOf(MARKER);
    const firstStatementIndex = output.indexOf('let delegate = ReactNativeDelegate()');

    expect(markerIndex).toBeGreaterThan(braceIndex);
    expect(markerIndex).toBeLessThan(firstStatementIndex);
  });

  it('still injects correctly on the OLD single-line signature form (backward-compat)', async () => {
    const output = await runPlugin({ contents: SDK51_SINGLELINE_APP_DELEGATE });

    expect(output).toContain(MARKER);
    expect(output).toContain('isExcludedFromBackupKey = true');
    expect(output).toContain('appendingPathComponent("momstarter.db")');

    const braceIndex = output.indexOf('-> Bool {') + '-> Bool {'.length;
    const markerIndex = output.indexOf(MARKER);
    const firstStatementIndex = output.indexOf('let delegate = ReactNativeDelegate()');

    expect(markerIndex).toBeGreaterThan(braceIndex);
    expect(markerIndex).toBeLessThan(firstStatementIndex);
  });

  it('is idempotent — running the mod twice does not duplicate the snippet', async () => {
    const once = await runPlugin({ contents: SDK54_MULTILINE_APP_DELEGATE });

    // Feed the already-injected output back through a second run of the mod.
    const config = withSqliteBackupExclusion({ name: 'MomStarter', slug: 'momstarter' });
    const appDelegateMod = config.mods.ios.appDelegate;
    const result = await appDelegateMod({
      modResults: { contents: once, language: 'swift' },
      modRequest: { platform: 'ios', projectRoot: '/fake', modName: 'appDelegate' },
      modRawConfig: {},
    });
    const twice = result.modResults.contents;

    const occurrences = twice.split(MARKER).length - 1;
    expect(occurrences).toBe(1);
    expect(twice).toBe(once);
  });

  it('throws when the AppDelegate language is not Swift (e.g. objc)', async () => {
    await expect(
      runPlugin({ contents: '// objc AppDelegate.m contents', language: 'objc' }),
    ).rejects.toThrow(/not Swift/i);
  });

  it('throws when didFinishLaunchingWithOptions cannot be found at all', async () => {
    const brokenContents = `import Expo
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
}
`;
    await expect(runPlugin({ contents: brokenContents })).rejects.toThrow(
      /could not find the didFinishLaunchingWithOptions method body/i,
    );
  });

  it('keeps balanced braces and places the snippet before `let delegate` when present', async () => {
    const output = await runPlugin({ contents: SDK54_MULTILINE_APP_DELEGATE });

    const openBraces = (output.match(/{/g) || []).length;
    const closeBraces = (output.match(/}/g) || []).length;
    expect(openBraces).toBe(closeBraces);

    expect(output.indexOf(MARKER)).toBeLessThan(output.indexOf('let delegate ='));
  });
});
