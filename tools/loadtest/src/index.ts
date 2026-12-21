/**
 * Bot runner for M2 (docs/milestones/M2.md §8.2, README.md): N bots register/log in through the
 * HTTP API, create characters, join the zone and walk to random walkable targets. The CLI is
 * src/cli.ts; the logic lives in testable modules re-exported here.
 */
import { PROTOCOL_VERSION } from '@ronnage/protocol';

/** Bots join with the protocol version of this checkout. */
export const LOADTEST_PROTOCOL_VERSION = PROTOCOL_VERSION;

export * from './args';
export * from './combat';
export * from './identity';
export * from './metrics';
export * from './nav';
export * from './summary';
export * from './walk';
export { BotApi, BotFailure } from './api';
export { Bot, BOT_TICK_MS, type BotConfig } from './bot';
export { runBots, RunError, SAMPLE_INTERVAL_MS, type RunDeps } from './runner';
