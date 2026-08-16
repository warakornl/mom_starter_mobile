/**
 * App configuration — single source of truth for runtime settings.
 *
 * ── API Base URL — precedence (highest wins) ────────────────────────────────
 *   1) process.env.EXPO_PUBLIC_API_BASE_URL — build-time env var. Expo inlines
 *      any EXPO_PUBLIC_* var into the JS bundle at build time (Babel replaces
 *      it with a string literal — see .env / .env.production / eas.json
 *      "env" blocks). This is how UAT and PROD builds get a fixed, https,
 *      no-hand-editing URL: set the var per-profile and every build of that
 *      profile is deterministic. Owner never edits an IP again.
 *   2) app.json → "extra": { "apiBaseUrl": "http://..." } — legacy manual
 *      override, kept for back-compat. Prefer (1) for new setups.
 *   3) LAN auto-derive — เป้าหมาย: ทดสอบบนมือถือจริงผ่าน Expo Go โดย "ไม่ต้องแก้ IP เครื่องเอง"
 *      เมื่อรันผ่าน Expo Go บน LAN (ไม่มี env var ตั้งไว้ เช่น local `expo start`),
 *      Expo รู้ IP ของเครื่อง dev อยู่แล้ว (ใช้เสิร์ฟ bundle) เราจึงดึง host เดียวกันนั้น
 *      มาชี้ API → http://<ip-เครื่อง-dev>:8080 อัตโนมัติ มือถือกับเครื่อง dev ต้องอยู่
 *      Wi-Fi วงเดียวกัน และ Spring Boot รันที่พอร์ต 8080
 *   4) localhost:8080 — final fallback (iOS Simulator / รันบนเครื่องเดียวกัน)
 */
import Constants from 'expo-constants';

const BACKEND_PORT = 8080;

type ExpoRuntime = { hostUri?: string; extra?: { apiBaseUrl?: string } };
const cfg = Constants.expoConfig as ExpoRuntime | null;

/** Highest priority — build-time env var, set per-build-profile (see eas.json / .env*). */
const envBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL || undefined;

/** Manual override — set in app.json "extra.apiBaseUrl" when needed. */
const explicitBaseUrl = cfg?.extra?.apiBaseUrl;

/**
 * Derive the dev machine's LAN host from Expo and point the API at it.
 *   hostUri example: "192.168.1.50:8081"  →  http://192.168.1.50:8080
 */
function deriveLanBaseUrl(): string {
  const hostUri =
    cfg?.hostUri ??
    (Constants as unknown as { manifest?: { debuggerHost?: string } }).manifest?.debuggerHost;
  const host = hostUri?.split(':')[0];
  if (host && host !== 'localhost' && host !== '127.0.0.1') {
    return `http://${host}:${BACKEND_PORT}`;
  }
  return `http://localhost:${BACKEND_PORT}`;
}

export const API_BASE_URL: string = envBaseUrl ?? explicitBaseUrl ?? deriveLanBaseUrl();

// Dev-time guard: flag an accidental non-https URL that isn't localhost/LAN
// (i.e. someone set EXPO_PUBLIC_API_BASE_URL or app.json extra to a public
// http:// host — which would ship a prod/UAT build talking plaintext HTTP).
// LAN IPs (Wi-Fi dev) and localhost are expected to be http and are exempt.
// `__DEV__` is an RN/Metro global — guard its existence so this file stays
// importable from plain Node/ts-jest contexts (e.g. this module's own tests).
const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
if (isDev && API_BASE_URL.startsWith('http://')) {
  const host = API_BASE_URL.replace('http://', '').split(':')[0].split('/')[0];
  const isLocalOrLan =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  if (!isLocalOrLan) {
    // eslint-disable-next-line no-console
    console.warn(
      `[config] API_BASE_URL is http:// and does not look like localhost/LAN: ${API_BASE_URL}. ` +
        'Did you mean to set an https:// URL?',
    );
  }
}
