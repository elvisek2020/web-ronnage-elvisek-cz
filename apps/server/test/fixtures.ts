import type { ContentBundle } from '@ronnage/content-schema';
import { pino } from 'pino';
import type { GameServerDeps } from '../src/app';
import { createMetrics } from '../src/metrics';

/**
 * Empty content so server tests do not depend on the real content set (or on content:build
 * having run). M0 registers no sim modules, so nothing reads `balance`; it is left out on
 * purpose instead of tracking the balance schema here.
 */
export function emptyContent(): ContentBundle {
  const empty = {
    format_version: 1,
    mobs: {},
    items: {},
    skills: {},
    drop_tables: {},
    zones: {},
    classes: {},
    shops: {},
    i18n: { cs: {} },
  } satisfies Omit<ContentBundle, 'balance'>;
  return empty as ContentBundle;
}

export function testDeps(overrides: Partial<GameServerDeps> = {}): GameServerDeps {
  return {
    zoneId: 'test_zone',
    content: emptyContent(),
    modules: [],
    tickRateHz: 10,
    serverVersion: '20260101.0000',
    logger: pino({ level: 'silent' }),
    metrics: createMetrics(),
    seed: 1,
    pingDb: () => Promise.resolve(true),
    gracefulShutdown: false,
    ...overrides,
  };
}
