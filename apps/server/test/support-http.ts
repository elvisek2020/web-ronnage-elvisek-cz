/**
 * Helpers for the HTTP API tests: test content with classes and character rules, an `ApiDeps`
 * harness on in-memory repositories with a manual clock, and a game server on an ephemeral port.
 * Test e-mails use the reserved `.test` TLD; passwords are generated, never printed.
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from '@colyseus/core';
import type { ContentBundle } from '@ronnage/content-schema';
import { CSRF_HEADER, CSRF_HEADER_VALUE, REFRESH_COOKIE_NAME } from '@ronnage/protocol';
import { pino } from 'pino';
import { createGameServer, type GameServerDeps } from '../src/app';
import type { PasswordHasher } from '../src/auth/password';
import type { HallOfFameRepository } from '../src/fame/types';
import type { CharacterRepository } from '../src/characters/types';
import { createAccessTokenService } from '../src/auth/tokens';
import { createGuestDoor } from '../src/guests/door';
import type { GuestDoor } from '../src/guests/types';
import type { ApiDeps, HttpRateLimits, RateLimitRule } from '../src/http/types';
import {
  createRecordingMailer,
  type PasswordResetEmailComposer,
  type RecordingMailer,
  type VerificationEmailComposer,
} from '../src/mail';
import { createMetrics, type ServerMetrics } from '../src/metrics';
import {
  createMemoryAccountRepository,
  createMemoryAccountSettingsRepository,
  createMemoryAccountSettingsStore,
  createMemoryBugReportRepository,
  createMemoryCharacterRepository,
  createMemoryEmailVerificationRepository,
  createMemoryGuestRepository,
  createMemoryHallOfFameRepository,
  createMemoryPasswordResetRepository,
  createMemorySessionRepository,
  type MemoryAccountRepository,
  type MemoryAccountSettingsRepository,
  type MemoryBugReportRepository,
  type MemoryCharacterRepository,
  type MemoryEmailVerificationRepository,
  type MemoryGuestRepository,
  type MemoryPasswordResetRepository,
  type MemorySessionRepository,
} from '../src/persistence';
import { emptyContent, TEST_BALANCE, TEST_ZONE, testDeps, testMob } from './fixtures';

export const TEST_JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef-0123456789';
/** 2026-12-20T12:00:00Z. */
export const TEST_EPOCH_MS = Date.UTC(2026, 11, 20, 12, 0, 0);

/** A fresh password that satisfies the policy (random, so nothing guessable is committed). */
export function testPassword(): string {
  return 'pw-' + randomBytes(12).toString('base64url');
}

let emailCounter = 0;
/** Unique address on the reserved `.test` TLD. */
export function testEmail(label = 'player'): string {
  emailCounter += 1;
  return `${label}-${process.pid}-${emailCounter}-${randomBytes(3).toString('hex')}@ronnage.test`;
}

/** Content with TEST_ZONE, two classes and character rules (max 1, names 3–16, reserved). */
export function httpTestContent(): ContentBundle {
  const base = emptyContent();
  const classBase = {
    attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, will: 10 },
    hp_per_level: 10,
    mp_per_level: 5,
    starting_zone: TEST_ZONE.id,
    starting_items: [],
    skills: [],
  };
  return {
    ...base,
    zones: { [TEST_ZONE.id]: TEST_ZONE },
    classes: {
      'class.warden': {
        ...classBase,
        id: 'class.warden',
        name_key: 'class.warden.name',
        description_key: 'class.warden.description',
        appearance: { color: '#b5532f', outfit: 'ranger', attack_anim: 'melee', defaults: {} },
        base_hp: 120,
        base_mp: 40,
        combat: { patk: 16, pdef: 15, matk: 0, mdef: 0, atk_speed: 1, attack_range: 1.8 },
        growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
      },
      'class.rune_mage': {
        ...classBase,
        id: 'class.rune_mage',
        name_key: 'class.rune_mage.name',
        description_key: 'class.rune_mage.description',
        appearance: { color: '#3f6fb5', outfit: 'peasant', attack_anim: 'cast', defaults: {} },
        base_hp: 80,
        base_mp: 110,
        combat: { patk: 14, pdef: 8, matk: 0, mdef: 0, atk_speed: 0.8, attack_range: 10 },
        growth: { patk: 0, pdef: 0, matk: 0, mdef: 0 },
      },
    },
    balance: {
      xp_curve: { base: 100, exponent: 2.4, max_level: 20 },
      inventory: { slots: 40, max_stack: 999, use_cooldown_s: 10 },
      loot: TEST_BALANCE.loot,
      npc: TEST_BALANCE.npc,
      shop: TEST_BALANCE.shop,
      currency: { id: 'currency.gold', name_key: 'currency.gold.name' },
      character: {
        max_per_account: 1,
        name: { min_length: 3, max_length: 16 },
        reserved_names: ['admin', 'spravce'],
        reserved_beginnings: ['spravce'],
      },
      movement: TEST_BALANCE.movement,
      aoi: TEST_BALANCE.aoi,
      combat: TEST_BALANCE.combat,
      regen: TEST_BALANCE.regen,
      spawn: TEST_BALANCE.spawn,
      ai: TEST_BALANCE.ai,
      progression: {
        ...TEST_BALANCE.progression,
        // max_level 20 needs 19 entries: round(100 * L^2.4).
        xp_to_next: [
          100, 528, 1397, 2786, 4759, 7372, 10672, 14703, 19507, 25119, 31575, 38908, 47148, 56326,
          66469, 77605, 89759, 102957, 117222,
        ],
      },
      stats: TEST_BALANCE.stats,
      ui: TEST_BALANCE.ui,
      skills: TEST_BALANCE.skills,
    },
  };
}

/**
 * M4.2 §7.2 tests: a level-1 mob whose XP (150) exceeds the level-1 requirement (100), standing
 * 3 m east of the TEST_ZONE spawn point (respawns after 1 + 1 s), so a fresh character levels up
 * with one kill.
 */
export const LEVEL_UP_MOB: ContentBundle['mobs'][string] = {
  ...testMob('mob.test_hare', {
    stats: { hp: 20, patk: 1, pdef: 0, atk_speed: 0.5 },
    respawnS: 1,
  }),
  xp: 150,
  sp: 3,
};

/**
 * `httpTestContent()` with LEVEL_UP_MOB next to the spawn and a short out-of-combat time (a leave
 * right after the fight despawns instead of lingering, ADR 0009): room + HTTP API in one server.
 */
export function levelUpHttpContent(
  /** balance.regen.out_of_combat_s; null keeps the base value (8 s, as in content). */
  outOfCombatS: number | null = 0.5,
): ContentBundle {
  const base = httpTestContent();
  const { spawn_point } = TEST_ZONE;
  return {
    ...base,
    zones: {
      [TEST_ZONE.id]: {
        ...TEST_ZONE,
        spawns: [
          {
            mob: LEVEL_UP_MOB.id,
            count: 1,
            center: { x: spawn_point.x + 3, z: spawn_point.z },
            radius: 0,
          },
        ],
      },
    },
    mobs: { [LEVEL_UP_MOB.id]: LEVEL_UP_MOB },
    balance: {
      ...base.balance,
      regen: {
        ...base.balance.regen,
        out_of_combat_s: outOfCombatS ?? base.balance.regen.out_of_combat_s,
      },
      // Quick corpse + respawn: every test of a file finds the mob alive again.
      spawn: { ...base.balance.spawn, corpse_s: 1 },
    },
  };
}

/** A CharacterRepository whose saves take `delayMs` longer; `savesDone()` counts finished saves. */
export function withDelayedSaves(
  repository: CharacterRepository,
  delayMs: number,
): { repository: CharacterRepository; savesDone: () => number } {
  let done = 0;
  return {
    repository: {
      listByAccount: (accountId) => repository.listByAccount(accountId),
      findOwned: (accountId, characterId) => repository.findOwned(accountId, characterId),
      create: (input, maxPerAccount) => repository.create(input, maxPerAccount),
      firstCharacterIdOfAccount: (accountId) => repository.firstCharacterIdOfAccount(accountId),
      softDelete: (accountId, characterId, decide) =>
        repository.softDelete(accountId, characterId, decide),
      chooseName: (accountId, characterId, to, decide) =>
        repository.chooseName(accountId, characterId, to, decide),
      saveState: async (update) => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        try {
          return await repository.saveState(update);
        } finally {
          done += 1;
        }
      },
    },
    savesDone: () => done,
  };
}

const GENEROUS: RateLimitRule = { max: 10_000, windowS: 60 };
export const GENEROUS_RATE_LIMITS: HttpRateLimits = {
  registerPerIp: GENEROUS,
  loginPerIp: GENEROUS,
  loginFailuresPerEmailAndIp: { max: 5, windowS: 900 },
  loginFailuresPerEmail: { max: 100, windowS: 900 },
  refreshPerIp: GENEROUS,
  createCharacterPerAccount: GENEROUS,
  verifyEmailPerIp: GENEROUS,
  passwordResetRequestPerIp: GENEROUS,
  passwordResetConfirmPerIp: GENEROUS,
  bugReportPerAccount: GENEROUS,
  deleteCharacterPerAccount: GENEROUS,
  settingsReadPerAccount: GENEROUS,
  settingsWritePerAccount: GENEROUS,
  hallOfFamePerAccount: GENEROUS,
  guestPerIp: GENEROUS,
};

/** M4.1: public origin used in test verification links. */
export const TEST_PUBLIC_BASE_URL = 'http://ronnage.test';

/**
 * M4.1: trivial composer for route tests (the real one is tested in mail-*.test.ts): the link is
 * the whole text and the only HTML anchor.
 */
export const testVerificationComposer: VerificationEmailComposer = (input) => ({
  kind: 'verify_email',
  to: input.to,
  subject: 'verify',
  text: input.character === undefined ? input.link : `${input.character} ${input.link}`,
  html: `<a href="${input.link}">verify</a>`,
  actionUrl: input.link,
});

/**
 * P1: trivial reset composer for route tests (the real one is tested in mail-*.test.ts): the link
 * is the whole text and the only HTML anchor.
 */
export const testPasswordResetComposer: PasswordResetEmailComposer = (input) => ({
  kind: 'reset_password',
  to: input.to,
  subject: 'reset',
  text: input.link,
  html: `<a href="${input.link}">reset</a>`,
  actionUrl: input.link,
});

/** Cheap deterministic hasher for service-level tests (never use outside tests). */
export function fakePasswordHasher(): PasswordHasher {
  return {
    hash: (password) => Promise.resolve(`fake$${password}`),
    verify: (hash, password) => Promise.resolve(hash === `fake$${password}`),
    verifyDummy: () => Promise.resolve(false),
  };
}

export interface ManualClock {
  now: () => number;
  advance(ms: number): void;
  set(ms: number): void;
}

export function manualClock(start = TEST_EPOCH_MS): ManualClock {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
    set: (ms) => {
      current = ms;
    },
  };
}

export interface ApiHarness {
  readonly deps: ApiDeps;
  readonly clock: ManualClock;
  readonly metrics: ServerMetrics;
  readonly accounts: MemoryAccountRepository;
  readonly sessions: MemorySessionRepository;
  readonly characters: MemoryCharacterRepository;
  /** M4.1. */
  readonly emailVerifications: MemoryEmailVerificationRepository;
  readonly mailer: RecordingMailer;
  /** P1. */
  readonly passwordResets: MemoryPasswordResetRepository;
  readonly bugReports: MemoryBugReportRepository;
  /** M4.16. */
  readonly accountSettings: MemoryAccountSettingsRepository;
  /** G1. */
  readonly guests: MemoryGuestRepository;
  readonly door: GuestDoor;
}

export function createApiHarness(
  overrides: {
    rateLimits?: Partial<HttpRateLimits>;
    passwords?: PasswordHasher;
    /**
     * M4.1 settings. Default `required: false` keeps the pre-M4.1 tests unchanged; verification
     * tests pass `{ required: true }` (cooldown 60 s, 5 per day, TTL 24 h unless overridden).
     */
    emailVerification?: Partial<ApiDeps['settings']['emailVerification']>;
    /** P1 settings. Default: enabled, TTL 1 h, cooldown 60 s, 5 per day. */
    passwordReset?: Partial<ApiDeps['settings']['passwordReset']>;
    /** M4.9: content bundle (default `httpTestContent()`, one character per account). */
    content?: ContentBundle;
    /** G1: GUESTS_PER_DAY and GUESTS_MAX; guests exist only with `content.guests`. */
    guests?: { perDay?: number; max?: number };
    /** M4.19: default an empty wall. */
    hallOfFame?: HallOfFameRepository;
  } = {},
): ApiHarness {
  const clock = manualClock();
  const metrics = createMetrics();
  const accounts = createMemoryAccountRepository({ now: clock.now });
  const sessions = createMemorySessionRepository({ now: clock.now });
  const settingsStore = createMemoryAccountSettingsStore();
  const characters = createMemoryCharacterRepository({
    now: clock.now,
    settings: settingsStore,
    accounts,
  });
  const accountSettings = createMemoryAccountSettingsRepository(characters, settingsStore);
  const emailVerifications = createMemoryEmailVerificationRepository(accounts, { now: clock.now });
  const guests = createMemoryGuestRepository({
    accounts,
    characters,
    sessions,
    emailVerifications,
  });
  const content = overrides.content ?? httpTestContent();
  const door = createGuestDoor({ content: content.guests, max: overrides.guests?.max ?? 20 });
  const mailer = createRecordingMailer();
  const passwordResets = createMemoryPasswordResetRepository(
    { accounts, sessions, emailVerifications },
    { now: clock.now },
  );
  const bugReports = createMemoryBugReportRepository({ now: clock.now });
  const deps: ApiDeps = {
    accounts,
    sessions,
    characters,
    tokens: createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: clock.now }),
    content,
    guests: { repository: guests, door, perDay: overrides.guests?.perDay ?? 200 },
    metrics,
    logger: pino({ level: 'silent' }),
    settings: {
      serverVersion: '20260101.0000',
      refreshTokenTtlS: 30 * 24 * 3600,
      refreshReuseGraceS: 10,
      cookieSecure: 'auto',
      rateLimits: { ...GENEROUS_RATE_LIMITS, ...overrides.rateLimits },
      emailVerification: {
        required: false,
        tokenTtlS: 24 * 3600,
        publicBaseUrl: TEST_PUBLIC_BASE_URL,
        resendCooldownS: 60,
        resendMaxPerDay: 5,
        ...overrides.emailVerification,
      },
      passwordReset: {
        enabled: true,
        tokenTtlS: 3600,
        publicBaseUrl: TEST_PUBLIC_BASE_URL,
        cooldownS: 60,
        maxPerDay: 5,
        ...overrides.passwordReset,
      },
    },
    hallOfFame: overrides.hallOfFame ?? createMemoryHallOfFameRepository(),
    now: clock.now,
    ...(overrides.passwords ? { passwords: overrides.passwords } : {}),
    emailVerifications,
    mailer,
    composeVerificationEmail: testVerificationComposer,
    passwordResets,
    composePasswordResetEmail: testPasswordResetComposer,
    bugReports,
    accountSettings,
  };
  return {
    deps,
    clock,
    metrics,
    accounts,
    sessions,
    characters,
    emailVerifications,
    mailer,
    passwordResets,
    bugReports,
    accountSettings,
    guests,
    door,
  };
}

export interface RunningApi {
  readonly server: Server;
  readonly baseUrl: string;
  close(): Promise<void>;
}

/**
 * Starts the full game server (zone room + /health + /api) on an ephemeral port. `boot()` from
 * @colyseus/testing always binds the fixed port 2568, which collides with the room tests that
 * run in parallel workers, so the HTTP tests listen on port 0 instead.
 */
export async function startApiServer(
  api: ApiDeps,
  /** M4.11: room-side overrides (e.g. `characterGate`, handed to the API by createGameServer). */
  room: Partial<GameServerDeps> = {},
): Promise<RunningApi> {
  const server = createGameServer(testDeps({ api, metrics: api.metrics, ...room }));
  await server.listen(0, '127.0.0.1');
  const address = server.transport.server?.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => server.gracefullyShutdown(false),
  };
}

export interface ApiResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
  /** `Set-Cookie` values. */
  readonly cookies: string[];
}

export interface RequestOptions {
  body?: unknown;
  /** Raw body (sent as is, `Content-Type: application/json` unless headers override it). */
  rawBody?: string;
  headers?: Record<string, string>;
  bearer?: string;
  /** Value of the refresh cookie to send. */
  refreshCookie?: string;
  csrf?: boolean;
  ip?: string;
}

export async function request(
  baseUrl: string,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  let body: string | undefined;
  if (options.rawBody !== undefined || options.body !== undefined) {
    body = options.rawBody ?? JSON.stringify(options.body);
    headers['content-type'] ??= 'application/json';
  }
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
  if (options.refreshCookie !== undefined) {
    headers.cookie = `${REFRESH_COOKIE_NAME}=${options.refreshCookie}`;
  }
  if (options.csrf) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
  if (options.ip) headers['x-real-ip'] = options.ip;
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text.length > 0 ? (JSON.parse(text) as unknown) : undefined,
    cookies: response.headers.getSetCookie(),
  };
}

/** Value of the refresh cookie in a response's `Set-Cookie` headers (undefined if absent). */
export function refreshCookieValue(response: ApiResponse): string | undefined {
  for (const cookie of response.cookies) {
    const [pair] = cookie.split(';');
    const [name, ...rest] = (pair ?? '').split('=');
    if (name?.trim() === REFRESH_COOKIE_NAME) return rest.join('=');
  }
  return undefined;
}

type CounterName = {
  [K in keyof ServerMetrics]: ServerMetrics[K] extends { inc: unknown } ? K : never;
}[keyof ServerMetrics];

/** Sum of a counter's samples matching the given labels. */
export async function counterValue(
  metrics: ServerMetrics,
  name: CounterName,
  labels: Record<string, string> = {},
): Promise<number> {
  const metric = metrics[name] as unknown as {
    get(): Promise<{ values: { labels: Record<string, unknown>; value: number }[] }>;
  };
  const { values } = await metric.get();
  return values
    .filter((sample) =>
      Object.entries(labels).every(([key, value]) => sample.labels[key] === value),
    )
    .reduce((sum, sample) => sum + sample.value, 0);
}
