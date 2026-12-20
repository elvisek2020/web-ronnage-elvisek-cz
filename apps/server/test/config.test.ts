import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('applies development defaults to an empty environment', () => {
    expect(loadConfig({})).toMatchObject({
      NODE_ENV: 'development',
      PORT: 2567,
      METRICS_PORT: 9464,
      TICK_RATE_HZ: 10,
      CONTENT_BUNDLE: 'content/dist/content.bundle.json',
      MIGRATIONS_DIR: 'drizzle',
    });
    expect(loadConfig({}).METRICS_HOST).toBeUndefined();
  });

  it('coerces numeric variables', () => {
    expect(loadConfig({ PORT: '3000', TICK_RATE_HZ: '20' })).toMatchObject({
      PORT: 3000,
      TICK_RATE_HZ: 20,
    });
  });

  it('fails fast listing every invalid variable', () => {
    expect(() => loadConfig({ PORT: 'abc', DATABASE_URL: 'not a url' })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: 'abc', DATABASE_URL: 'not a url' })).toThrow(
      /PORT[\s\S]*DATABASE_URL|DATABASE_URL[\s\S]*PORT/,
    );
  });
});
