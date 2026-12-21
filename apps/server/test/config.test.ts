import { describe, expect, it } from 'vitest';
import { ConfigError, DEV_JWT_SECRET, loadConfig } from '../src/config';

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

  describe('JWT_SECRET (M1)', () => {
    const secret = 'a-long-enough-test-secret-0123456789abcdef';

    it('falls back to the dev secret outside production', () => {
      expect(loadConfig({}).JWT_SECRET).toBe(DEV_JWT_SECRET);
      expect(loadConfig({ NODE_ENV: 'test', JWT_SECRET: '' }).JWT_SECRET).toBe(DEV_JWT_SECRET);
    });

    it('is required in production (empty counts as unset)', () => {
      expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
      expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: '' })).toThrow(ConfigError);
      expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: secret }).JWT_SECRET).toBe(secret);
    });

    it('must have at least 32 characters', () => {
      expect(() => loadConfig({ JWT_SECRET: 'too-short' })).toThrow(/JWT_SECRET/);
    });
  });

  it('applies the M1 auth and zone defaults', () => {
    expect(loadConfig({})).toMatchObject({
      ACCESS_TOKEN_TTL_S: 900,
      REFRESH_TOKEN_TTL_S: 2_592_000,
      REFRESH_REUSE_GRACE_S: 10,
      COOKIE_SECURE: 'auto',
      RECONNECT_WINDOW_S: 20,
      AUTOSAVE_INTERVAL_S: 60,
    });
    expect(() => loadConfig({ COOKIE_SECURE: 'yes' })).toThrow(/COOKIE_SECURE/);
  });

  describe('HTTP_RATE_LIMIT_SCALE (M2)', () => {
    it('defaults to 1', () => {
      expect(loadConfig({}).HTTP_RATE_LIMIT_SCALE).toBe(1);
    });

    it('accepts integers from 1 to 1000', () => {
      expect(loadConfig({ HTTP_RATE_LIMIT_SCALE: '20' }).HTTP_RATE_LIMIT_SCALE).toBe(20);
      expect(loadConfig({ HTTP_RATE_LIMIT_SCALE: '1000' }).HTTP_RATE_LIMIT_SCALE).toBe(1000);
    });

    it.each(['0', '1001', '2.5', 'many'])('rejects %s', (value) => {
      expect(() => loadConfig({ HTTP_RATE_LIMIT_SCALE: value })).toThrow(/HTTP_RATE_LIMIT_SCALE/);
    });
  });
});
