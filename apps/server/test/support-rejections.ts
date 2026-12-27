/**
 * A process of its own for unhandled-rejections.test.ts: the real game server without the optional `@pm2/io`, whose
 * listener would hide what is asked here. The argument says what goes wrong; the last line is the answer.
 */
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { pino } from 'pino';

registerHooks({
  resolve(name, context, next) {
    if (name === '@pm2/io') throw new Error('not installed');
    return next(name, context);
  },
});
const { createGameServer } = await import('../src/app');
const { logUnhandledRejections } = await import('../src/unhandled-rejections');
const { testDeps } = await import('./fixtures');
const { FakeCharacters, FakeTokens } = await import('./support-room');

const mode = process.argv[2];
const deps = testDeps({ tokens: new FakeTokens(), characters: new FakeCharacters() });
const server = createGameServer({ ...deps, gracefulShutdown: true });
if (mode !== 'unguarded') {
  logUnhandledRejections(pino({}, { write: (line: string) => process.stdout.write(line) }));
}
await server.listen(0, '127.0.0.1');
const { port } = server.transport.server?.address() as AddressInfo;

if (mode === 'exception') {
  setTimeout(() => {
    throw new Error('outside a promise');
  }, 10);
} else {
  const socket = connect(port, '127.0.0.1', () =>
    socket.write('GET / HTTP/1.1\r\nHost: x\r\nX-Forwarded-Proto: a b\r\n\r\n'),
  );
  socket.on('error', () => {});
}
setTimeout(() => {
  void fetch(`http://127.0.0.1:${port}/health`).then(({ status }) => {
    process.stdout.write(`health ${status}\n`);
    process.exit(0);
  });
}, 1500);
