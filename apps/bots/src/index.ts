/**
 * Service `bots` (M4.19, ADR 0064, docs/milestones/M4.19.md §5): plays the bots of the game server through its
 * public entrypoint. Holds no state: the server knows who the bots are and what they should do.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { parseContentBundle } from '@ronnage/content-schema';
import { pino } from 'pino';
import versionFile from '../../../version.json' with { type: 'json' };
import { type Config, loadConfig } from './config';
import { createFleet } from './fleet';
import { ServerApi } from './server-api';
import { createService } from './service';

/** Time for all bots to leave on SIGTERM; below the `stop_grace_period` of compose (15 s). */
const LEAVE_TIMEOUT_MS = 10_000;

async function main(config: Config): Promise<void> {
  const log = pino({
    level: config.LOG_LEVEL,
    base: { service: 'ronnage-bots', version: versionFile.version },
  });
  const bytes = await readFile(resolve(config.CONTENT_BUNDLE));
  const content = parseContentBundle(JSON.parse(bytes.toString('utf8')));
  const contentHash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const api = new ServerApi(config.BOTS_API_URL, config.BOTS_SERVICE_TOKEN);
  const fleet = createFleet({
    content,
    contentHash,
    gameUrl: config.BOTS_GAME_URL,
    api,
    log,
    now: Date.now,
  });
  const service = createService({ api, fleet, version: versionFile.version, contentHash, log });

  const health = createServer((_req, res) => {
    res.writeHead(service.healthy() ? 200 : 503).end();
  }).listen(config.BOTS_HEALTH_PORT, '127.0.0.1');

  const shutdown = () => {
    log.info('bots: leaving');
    service.stop();
  };
  process.once('SIGTERM', shutdown).once('SIGINT', shutdown);

  log.info({ contentHash }, 'bots: service started');
  await service.run();
  await fleet.stop(LEAVE_TIMEOUT_MS);
  health.close();
  log.info('bots: stopped');
  // Sockets of the SDK must not keep the process alive.
  process.exit(0);
}

try {
  await main(loadConfig());
} catch (error) {
  pino({ base: { service: 'ronnage-bots' } }).fatal({ err: error }, 'bots: service failed');
  process.exit(1);
}
