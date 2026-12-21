import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ContentBundle } from '@ronnage/content-schema';
import { PROTOCOL_VERSION } from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { parseLoadtestArgs } from './args';
import { RunError, runBots } from './runner';

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/** Serves only GET /api/meta with the given body on an ephemeral port. */
async function metaServer(body: unknown): Promise<string> {
  server = createServer((req, res) => {
    if (req.url === '/api/meta') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const meta = (protocolVersion: number, classes: unknown[] = []) => ({
  serverVersion: 'test',
  protocolVersion,
  classes,
  character: { maxPerAccount: 1, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
  emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86400 },
});

const deps = { content: {} as ContentBundle, password: 'unused-test-only', log: () => undefined };

describe('runBots preflight', () => {
  it('fails with RunError when the server is unreachable', async () => {
    const options = parseLoadtestArgs(['--base-url', 'http://127.0.0.1:9', '--bots', '1']);
    await expect(runBots(options, deps)).rejects.toThrow(RunError);
  });

  it('refuses a server with another protocol version', async () => {
    const url = await metaServer(meta(PROTOCOL_VERSION + 1));
    const options = parseLoadtestArgs(['--base-url', url, '--bots', '1']);
    await expect(runBots(options, deps)).rejects.toThrow(/protocol v/);
  });

  it('refuses a server without playable classes', async () => {
    const url = await metaServer(meta(PROTOCOL_VERSION));
    const options = parseLoadtestArgs(['--base-url', url, '--bots', '1']);
    await expect(runBots(options, deps)).rejects.toThrow(/no playable classes/);
  });
});
