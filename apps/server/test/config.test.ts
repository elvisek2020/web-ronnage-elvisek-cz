import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  DEFAULT_SMTP_PORT_PLAIN,
  DEFAULT_SMTP_PORT_TLS,
  smtpSecurityOf,
  DEV_JWT_SECRET,
  DEV_PUBLIC_BASE_URL,
  loadConfig,
} from '../src/config';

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
      // M4.1: production with e-mail verification also needs SMTP and the public URL.
      const mail = {
        SMTP_HOST: 'smtp.example.test',
        SMTP_FROM: 'noreply@example.test',
        PUBLIC_BASE_URL: 'https://ronnage.example.test',
      };
      expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: secret, ...mail }).JWT_SECRET).toBe(
        secret,
      );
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

  describe('WORLD_CLOCK_OFFSET_S (P1)', () => {
    const production = {
      NODE_ENV: 'production',
      JWT_SECRET: 'x'.repeat(40),
      SMTP_HOST: 'mail',
      SMTP_FROM: 'noreply@ronnage.test',
      PUBLIC_BASE_URL: 'https://ronnage.example.com',
    };
    const offset = (over: Record<string, string>) => loadConfig(over).WORLD_CLOCK_OFFSET_S;

    it('is 0, and moves the clock of a developer', () => {
      expect([offset({}), offset({ WORLD_CLOCK_OFFSET_S: '740' })]).toEqual([0, 740]);
      expect(() => offset({ WORLD_CLOCK_OFFSET_S: '-1' })).toThrow(/WORLD_CLOCK_OFFSET_S/);
      expect(() => offset({ WORLD_CLOCK_OFFSET_S: '86401' })).toThrow(/WORLD_CLOCK_OFFSET_S/);
    });

    it('production starts only without it, the local stack (a loopback address) also with it', () => {
      const moved = { ...production, WORLD_CLOCK_OFFSET_S: '740' };
      expect(offset(production)).toBe(0);
      for (const PUBLIC_BASE_URL of [
        production.PUBLIC_BASE_URL,
        'http://10.1.2.3:8080',
        'http://127.0.0.1.example.com',
        'https://localhost.example.com',
        '',
      ])
        expect(() => offset({ ...moved, PUBLIC_BASE_URL }), PUBLIC_BASE_URL).toThrow(
          /only for tests on this machine/,
        );
      for (const PUBLIC_BASE_URL of [
        'http://127.0.0.1:8080',
        'http://localhost:8080',
        'http://[::1]',
      ])
        expect(offset({ ...moved, PUBLIC_BASE_URL })).toBe(740);
    });
  });

  it('GUESTS_MAX and GUESTS_PER_DAY (G1): 10 and 200, 0 turns them off, nothing above the bounds', () => {
    const guests = (over: Record<string, string>) => {
      const { GUESTS_MAX, GUESTS_PER_DAY } = loadConfig(over);
      return [GUESTS_MAX, GUESTS_PER_DAY];
    };
    expect(guests({})).toEqual([10, 200]);
    expect(guests({ GUESTS_MAX: '0', GUESTS_PER_DAY: '0' })).toEqual([0, 0]);
    expect(guests({ GUESTS_MAX: '50', GUESTS_PER_DAY: '5000' })).toEqual([50, 5000]);
    for (const [name, value] of [
      ['GUESTS_MAX', '51'],
      ['GUESTS_MAX', '-1'],
      ['GUESTS_PER_DAY', '5001'],
      ['GUESTS_PER_DAY', 'many'],
    ] as const)
      expect(() => guests({ [name]: value }), `${name}=${value}`).toThrow(name);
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

  describe('e-mail verification and SMTP (M4.1)', () => {
    /** Generated for tests only; asserted never to appear in error messages. */
    const JWT = 'test-only-jwt-secret-0123456789abcdef';
    const PASSWORD = 'test-only-smtp-password-7c1e';
    const production = { NODE_ENV: 'production', JWT_SECRET: JWT };
    const mail = {
      SMTP_HOST: 'smtp.example.test',
      SMTP_FROM: 'noreply@example.test',
      PUBLIC_BASE_URL: 'https://hra.example.test',
    };

    function configError(env: NodeJS.ProcessEnv): string {
      try {
        loadConfig(env);
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
      throw new Error('expected loadConfig to throw');
    }

    it('applies development defaults', () => {
      expect(loadConfig({})).toMatchObject({
        EMAIL_VERIFICATION_REQUIRED: true,
        EMAIL_VERIFICATION_TTL_S: 86_400,
        EMAIL_RESEND_COOLDOWN_S: 60,
        EMAIL_RESEND_MAX_PER_DAY: 5,
        PUBLIC_BASE_URL: DEV_PUBLIC_BASE_URL,
        SMTP_PORT: 587,
        SMTP_USE_TLS: true,
        SMTP_FROM_NAME: 'RonnAge',
        SMTP_VALIDATE_CERTS: true,
      });
      const config = loadConfig({});
      expect(config.SMTP_HOST).toBeUndefined();
      expect(config.SMTP_USER).toBeUndefined();
      expect(config.SMTP_PASSWORD).toBeUndefined();
      expect(config.SMTP_FROM).toBeUndefined();
    });

    it('treats empty values (compose `${VAR:-}`) as unset', () => {
      const config = loadConfig({
        SMTP_HOST: '',
        SMTP_PORT: '',
        SMTP_USER: ' ',
        SMTP_PASSWORD: '',
        SMTP_FROM: '',
        SMTP_FROM_NAME: '',
        SMTP_USE_TLS: '',
        SMTP_VALIDATE_CERTS: '',
        SMTP_SECURITY: '',
        SMTP_VERIFY_CERT: '',
        PUBLIC_BASE_URL: '',
        EMAIL_VERIFICATION_REQUIRED: '',
      });
      expect(config).toMatchObject({
        SMTP_PORT: 587,
        SMTP_FROM_NAME: 'RonnAge',
        SMTP_USE_TLS: true,
        SMTP_VALIDATE_CERTS: true,
        PUBLIC_BASE_URL: DEV_PUBLIC_BASE_URL,
        EMAIL_VERIFICATION_REQUIRED: true,
      });
      expect(config.SMTP_HOST).toBeUndefined();
      expect(config.SMTP_USER).toBeUndefined();
    });

    it('production with verification starts with SMTP_HOST, SMTP_FROM and PUBLIC_BASE_URL', () => {
      const config = loadConfig({
        ...production,
        ...mail,
        PUBLIC_BASE_URL: 'https://hra.example.test/',
      });
      expect(config).toMatchObject({
        EMAIL_VERIFICATION_REQUIRED: true,
        SMTP_HOST: 'smtp.example.test',
        SMTP_FROM: 'noreply@example.test',
        PUBLIC_BASE_URL: 'https://hra.example.test',
      });
    });

    it('production with verification and no SMTP_HOST fails naming SMTP_HOST', () => {
      const message = configError({ ...production, ...mail, SMTP_HOST: '' });
      expect(message).toMatch(/SMTP_HOST is required in production/);
      expect(message).not.toMatch(/PUBLIC_BASE_URL/);
    });

    it('production with verification and no PUBLIC_BASE_URL fails naming PUBLIC_BASE_URL', () => {
      const message = configError({ ...production, ...mail, PUBLIC_BASE_URL: '' });
      expect(message).toMatch(/PUBLIC_BASE_URL is required in production/);
      expect(message).not.toMatch(/SMTP_HOST/);
    });

    it('production with SMTP but verification off still needs PUBLIC_BASE_URL (reset links)', () => {
      const message = configError({
        ...production,
        ...mail,
        EMAIL_VERIFICATION_REQUIRED: 'false',
        PUBLIC_BASE_URL: '',
      });
      expect(message).toMatch(/PUBLIC_BASE_URL is required in production when SMTP_HOST is set/);
      const config = loadConfig({
        ...production,
        ...mail,
        EMAIL_VERIFICATION_REQUIRED: 'false',
        PUBLIC_BASE_URL: 'https://hra.example.test',
      });
      expect(config.PUBLIC_BASE_URL).toBe('https://hra.example.test');
    });

    it('production with verification lists both missing variables', () => {
      expect(configError(production)).toMatch(/SMTP_HOST[\s\S]*PUBLIC_BASE_URL/);
    });

    it.each(['false', 'FALSE', '0', 'no'])(
      'EMAIL_VERIFICATION_REQUIRED=%s lets production start without SMTP',
      (value) => {
        const config = loadConfig({ ...production, EMAIL_VERIFICATION_REQUIRED: value });
        expect(config.EMAIL_VERIFICATION_REQUIRED).toBe(false);
        expect(config.SMTP_HOST).toBeUndefined();
      },
    );

    it.each(['true', 'True', '1', 'yes', 'YES'])(
      'EMAIL_VERIFICATION_REQUIRED=%s is on',
      (value) => {
        expect(loadConfig({ EMAIL_VERIFICATION_REQUIRED: value }).EMAIL_VERIFICATION_REQUIRED).toBe(
          true,
        );
      },
    );

    it.each([
      ['EMAIL_VERIFICATION_REQUIRED', 'maybe'],
      ['SMTP_VALIDATE_CERTS', 'sometimes'],
      ['SMTP_USE_TLS', 'starttls'],
      ['SMTP_SECURITY', 'starttls'],
      ['SMTP_VERIFY_CERT', 'false'],
      ['SMTP_PORT', 'abc'],
      ['SMTP_PORT', '70000'],
      ['SMTP_FROM', 'not-an-address'],
      ['PUBLIC_BASE_URL', 'ftp://hra.example.test'],
      ['PUBLIC_BASE_URL', 'not a url'],
      ['PUBLIC_BASE_URL', 'https://hra.example.test/?x=1'],
      ['PUBLIC_BASE_URL', 'https://hra.example.test/#top'],
      ['EMAIL_VERIFICATION_TTL_S', '299'],
      ['EMAIL_VERIFICATION_TTL_S', '604801'],
      ['EMAIL_RESEND_COOLDOWN_S', '9'],
      ['EMAIL_RESEND_MAX_PER_DAY', '0'],
    ])('rejects %s=%s', (name, value) => {
      expect(configError({ [name]: value })).toContain(name);
    });

    it('SMTP_USE_TLS defaults SMTP_PORT to 587 (true) or 25 (false)', () => {
      expect(loadConfig({}).SMTP_PORT).toBe(DEFAULT_SMTP_PORT_TLS);
      expect(loadConfig({ SMTP_USE_TLS: 'false' })).toMatchObject({
        SMTP_USE_TLS: false,
        SMTP_PORT: DEFAULT_SMTP_PORT_PLAIN,
      });
    });

    it('an explicit SMTP_PORT wins over the default', () => {
      expect(loadConfig({ SMTP_USE_TLS: 'true', SMTP_PORT: '2465' }).SMTP_PORT).toBe(2465);
    });

    it.each([
      [true, 587, 'starttls'],
      [true, 2525, 'starttls'],
      [true, 465, 'tls'],
      [false, 25, 'none'],
      [false, 465, 'none'],
    ] as const)('smtpSecurityOf(useTls=%s, port=%i) = %s', (useTls, port, security) => {
      expect(smtpSecurityOf(useTls, port)).toBe(security);
    });

    it.each([
      ['SMTP_SECURITY', 'starttls', 'SMTP_USE_TLS'],
      ['SMTP_VERIFY_CERT', 'true', 'SMTP_VALIDATE_CERTS'],
    ])('a stale %s=%s fails with a pointer to %s', (name, value, replacement) => {
      const message = configError({ [name]: value });
      expect(message).toContain(name);
      expect(message).toContain(replacement);
    });

    it('SMTP_FROM is required when SMTP_HOST is set (also outside production)', () => {
      expect(configError({ SMTP_HOST: 'mailsink' })).toMatch(
        /SMTP_FROM is required when SMTP_HOST is set/,
      );
      expect(
        loadConfig({ SMTP_HOST: 'mailsink', SMTP_FROM: 'noreply@ronnage.test' }),
      ).toMatchObject({ SMTP_HOST: 'mailsink', SMTP_FROM: 'noreply@ronnage.test' });
    });

    it('SMTP_PASSWORD without SMTP_USER fails', () => {
      expect(configError({ SMTP_PASSWORD: PASSWORD })).toMatch(
        /SMTP_PASSWORD is set but SMTP_USER is empty/,
      );
      expect(loadConfig({ SMTP_USER: 'relay-user', SMTP_PASSWORD: PASSWORD })).toMatchObject({
        SMTP_USER: 'relay-user',
        SMTP_PASSWORD: PASSWORD,
      });
    });

    it('accepts SMTP_FROM_NAME and SMTP_VALIDATE_CERTS=false', () => {
      expect(
        loadConfig({ SMTP_FROM_NAME: 'Kronikář', SMTP_VALIDATE_CERTS: 'false' }),
      ).toMatchObject({
        SMTP_FROM_NAME: 'Kronikář',
        SMTP_VALIDATE_CERTS: false,
      });
    });

    it('never echoes secret or invalid values in error messages', () => {
      const shortJwt = 'short-test-jwt';
      const message = configError({
        NODE_ENV: 'production',
        JWT_SECRET: shortJwt,
        SMTP_PASSWORD: PASSWORD,
        SMTP_USE_TLS: `x-${PASSWORD}`,
        SMTP_VALIDATE_CERTS: `y-${PASSWORD}`,
        SMTP_FROM: `z-${PASSWORD}`,
        SMTP_PORT: `p-${PASSWORD}`,
        EMAIL_VERIFICATION_REQUIRED: `q-${PASSWORD}`,
        PUBLIC_BASE_URL: `r-${PASSWORD}`,
      });
      for (const name of [
        'JWT_SECRET',
        'SMTP_USE_TLS',
        'SMTP_VALIDATE_CERTS',
        'SMTP_FROM',
        'SMTP_PORT',
        'EMAIL_VERIFICATION_REQUIRED',
        'PUBLIC_BASE_URL',
      ]) {
        expect(message).toContain(name);
      }
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain(shortJwt);

      // Cross-field rules run once every variable parses; they name variables only too.
      const refined = configError({
        NODE_ENV: 'production',
        JWT_SECRET: JWT,
        SMTP_PASSWORD: PASSWORD,
      });
      expect(refined).toMatch(/SMTP_HOST[\s\S]*PUBLIC_BASE_URL[\s\S]*SMTP_PASSWORD/);
      expect(refined).not.toContain(PASSWORD);
      expect(refined).not.toContain(JWT);
    });
  });

  describe('operations (P1)', () => {
    const P1_VARIABLES = {
      PASSWORD_RESET_TTL_S: { default: 3600, min: 600, max: 86_400 },
      PASSWORD_RESET_COOLDOWN_S: { default: 60, min: 10, max: 3600 },
      PASSWORD_RESET_MAX_PER_DAY: { default: 5, min: 1, max: 100 },
      BUG_REPORT_RETENTION_DAYS: { default: 90, min: 7, max: 3650 },
      HOUSEKEEPING_INTERVAL_S: { default: 21_600, min: 300, max: 86_400 },
    } as const;

    it('applies the documented defaults', () => {
      const config = loadConfig({});
      for (const [name, rule] of Object.entries(P1_VARIABLES)) {
        expect(config[name as keyof typeof P1_VARIABLES], name).toBe(rule.default);
      }
    });

    it('accepts the bounds and coerces numbers', () => {
      for (const [name, rule] of Object.entries(P1_VARIABLES)) {
        const key = name as keyof typeof P1_VARIABLES;
        expect(loadConfig({ [name]: String(rule.min) })[key], name).toBe(rule.min);
        expect(loadConfig({ [name]: String(rule.max) })[key], name).toBe(rule.max);
      }
    });

    it('rejects values out of range, fractions and junk, naming the variable', () => {
      for (const [name, rule] of Object.entries(P1_VARIABLES)) {
        for (const value of [String(rule.min - 1), String(rule.max + 1), '1.5', 'abc']) {
          expect(() => loadConfig({ [name]: value }), `${name}=${value}`).toThrow(ConfigError);
          expect(() => loadConfig({ [name]: value }), `${name}=${value}`).toThrow(new RegExp(name));
        }
      }
    });

    it('are independent of production and of e-mail verification', () => {
      const config = loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-long-enough-test-secret-0123456789abcdef',
        EMAIL_VERIFICATION_REQUIRED: 'false',
        PASSWORD_RESET_TTL_S: '1800',
        BUG_REPORT_RETENTION_DAYS: '30',
        HOUSEKEEPING_INTERVAL_S: '3600',
      });
      expect(config).toMatchObject({
        PASSWORD_RESET_TTL_S: 1800,
        BUG_REPORT_RETENTION_DAYS: 30,
        HOUSEKEEPING_INTERVAL_S: 3600,
      });
    });
  });
  describe('moderation (M4.7)', () => {
    const M47_VARIABLES = {
      MODERATION_POLL_INTERVAL_S: { default: 15, min: 0, max: 3600 },
      PLAYER_REPORT_RETENTION_DAYS: { default: 180, min: 7, max: 3650 },
    } as const;

    it('applies the documented defaults', () => {
      const config = loadConfig({});
      for (const [name, rule] of Object.entries(M47_VARIABLES)) {
        expect(config[name as keyof typeof M47_VARIABLES], name).toBe(rule.default);
      }
    });

    it('accepts the bounds and coerces numbers (poll interval 0 = off)', () => {
      for (const [name, rule] of Object.entries(M47_VARIABLES)) {
        const key = name as keyof typeof M47_VARIABLES;
        expect(loadConfig({ [name]: String(rule.min) })[key], name).toBe(rule.min);
        expect(loadConfig({ [name]: String(rule.max) })[key], name).toBe(rule.max);
      }
      expect(loadConfig({ MODERATION_POLL_INTERVAL_S: '0' }).MODERATION_POLL_INTERVAL_S).toBe(0);
    });

    it('rejects values out of range, fractions and junk, naming the variable', () => {
      for (const [name, rule] of Object.entries(M47_VARIABLES)) {
        for (const value of [String(rule.min - 1), String(rule.max + 1), '1.5', 'abc']) {
          expect(() => loadConfig({ [name]: value }), `${name}=${value}`).toThrow(ConfigError);
          expect(() => loadConfig({ [name]: value }), `${name}=${value}`).toThrow(new RegExp(name));
        }
      }
    });
  });

  describe('M4.19 bots of the server (docs/milestones/M4.19.md §3)', () => {
    const token = 'test-only-bots-token-0123456789abcdef';

    it('are off without a token, an empty one counts as none', () => {
      expect(loadConfig({}).BOTS_SERVICE_TOKEN).toBeUndefined();
      expect(loadConfig({ BOTS_SERVICE_TOKEN: '' }).BOTS_SERVICE_TOKEN).toBeUndefined();
      expect(loadConfig({ BOTS_SERVICE_TOKEN: token })).toMatchObject({
        BOTS_SERVICE_TOKEN: token,
        BOTS_API_PORT: 9465,
      });
    });

    it('refuse a short token and the JWT secret, without printing either', () => {
      for (const env of [
        { BOTS_SERVICE_TOKEN: 'short-one' },
        { BOTS_SERVICE_TOKEN: token, JWT_SECRET: token },
      ]) {
        let message = '';
        try {
          loadConfig(env);
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain('BOTS_SERVICE_TOKEN');
        expect(message).not.toContain(env.BOTS_SERVICE_TOKEN);
      }
    });
  });
});
