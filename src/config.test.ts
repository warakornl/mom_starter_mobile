/**
 * config.ts resolves API_BASE_URL once, at import time, from several
 * sources in priority order. Because the value is computed on import
 * (not lazily), each scenario below must reset the module registry and
 * re-`require` config.ts fresh with different env/Constants inputs.
 */

const REAL_ENV_VAR = 'EXPO_PUBLIC_API_BASE_URL';

function loadConfigWith(opts: {
  envUrl?: string;
  extraApiBaseUrl?: string;
  hostUri?: string;
}): { API_BASE_URL: string } {
  jest.resetModules();

  if (opts.envUrl === undefined) {
    delete process.env[REAL_ENV_VAR];
  } else {
    process.env[REAL_ENV_VAR] = opts.envUrl;
  }

  jest.doMock('expo-constants', () => ({
    __esModule: true,
    default: {
      expoConfig: {
        hostUri: opts.hostUri,
        extra: opts.extraApiBaseUrl ? { apiBaseUrl: opts.extraApiBaseUrl } : undefined,
      },
    },
  }));

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('./config');
}

describe('config API_BASE_URL resolution', () => {
  const originalEnvValue = process.env[REAL_ENV_VAR];

  afterEach(() => {
    jest.dontMock('expo-constants');
    if (originalEnvValue === undefined) {
      delete process.env[REAL_ENV_VAR];
    } else {
      process.env[REAL_ENV_VAR] = originalEnvValue;
    }
    jest.resetModules();
  });

  it('EXPO_PUBLIC_API_BASE_URL env var wins over app.json extra.apiBaseUrl', () => {
    const { API_BASE_URL } = loadConfigWith({
      envUrl: 'https://helpless-sublease-senator.ngrok-free.dev',
      extraApiBaseUrl: 'http://192.168.1.124:8080',
      hostUri: '192.168.1.50:8081',
    });
    expect(API_BASE_URL).toBe('https://helpless-sublease-senator.ngrok-free.dev');
  });

  it('EXPO_PUBLIC_API_BASE_URL env var wins over LAN-derived host when no extra is set', () => {
    const { API_BASE_URL } = loadConfigWith({
      envUrl: 'https://api.example.com',
      hostUri: '192.168.1.50:8081',
    });
    expect(API_BASE_URL).toBe('https://api.example.com');
  });

  it('falls back to app.json extra.apiBaseUrl when env var is absent', () => {
    const { API_BASE_URL } = loadConfigWith({
      extraApiBaseUrl: 'http://192.168.1.124:8080',
      hostUri: '192.168.1.50:8081',
    });
    expect(API_BASE_URL).toBe('http://192.168.1.124:8080');
  });

  it('falls back to LAN-derived host when both env var and extra are absent', () => {
    const { API_BASE_URL } = loadConfigWith({
      hostUri: '192.168.1.50:8081',
    });
    expect(API_BASE_URL).toBe('http://192.168.1.50:8080');
  });

  it('falls back to localhost when nothing is set', () => {
    const { API_BASE_URL } = loadConfigWith({});
    expect(API_BASE_URL).toBe('http://localhost:8080');
  });

  it('ignores an empty-string env var and falls through to the next source', () => {
    const { API_BASE_URL } = loadConfigWith({
      envUrl: '',
      extraApiBaseUrl: 'http://192.168.1.124:8080',
    });
    expect(API_BASE_URL).toBe('http://192.168.1.124:8080');
  });
});
