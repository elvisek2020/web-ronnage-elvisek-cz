/** What ends the process and what does not (src/unhandled-rejections.ts), each in a process of its own. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function run(mode: 'guarded' | 'unguarded' | 'exception') {
  const script = fileURLToPath(new URL('./support-rejections.ts', import.meta.url));
  const { status, stdout } = spawnSync(process.execPath, ['--import', 'tsx', script, mode], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, NODE_ENV: 'production' },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { status, stdout };
}

describe('a header Colyseus cannot parse, without the optional @pm2/io', () => {
  it('is logged and the server goes on', () => {
    const { status, stdout } = run('guarded');
    expect(stdout).toContain('unhandled promise rejection');
    expect(stdout).toContain('health 200');
    expect(status).toBe(0);
  });

  it('would end the process without the listener', () => {
    const { status, stdout } = run('unguarded');
    expect(stdout).not.toContain('health');
    expect(status).toBe(1);
  });
});

it('an exception outside a promise still ends the process', () => {
  const { status, stdout } = run('exception');
  expect(stdout).not.toContain('health');
  expect(status).toBe(1);
});
