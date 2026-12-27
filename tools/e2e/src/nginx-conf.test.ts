/**
 * The two rules of the public entrypoint that are patterns, read from the files nginx gets. nginx itself does not run
 * here: the scenario `entrypoint` asks the running one.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const conf = (name: string) =>
  readFileSync(new URL(`../../../apps/client/nginx/${name}`, import.meta.url), 'utf8');

describe('paths behind /ws/', () => {
  const pattern = /location ~\* (\^\/ws\/\S+) \{\s*return 404;/.exec(conf('server.conf'))?.[1];
  const blocked = new RegExp(pattern ?? '$^', 'i');

  it.each(['/ws/api/meta', '/ws/API/meta', '/ws/Api/', '/ws/api', '/ws/metrics', '/ws/METRICS'])(
    '%s is not there',
    (path) => expect(path).toMatch(blocked),
  );

  it.each([
    '/ws/matchmake/joinOrCreate/zone',
    '/ws/matchmake/reconnect/apiRoom12',
    '/ws/apiproc12/room_Id-1',
    '/ws/',
    '/api/meta',
  ])('%s goes on', (path) => expect(path).not.toMatch(blocked));

  it('no prefix location of /ws/ switches the patterns off', () => {
    expect(conf('server.conf')).not.toContain('location ^~');
  });
});

describe('X-Forwarded-Proto for the server', () => {
  const block = /map \$http_x_forwarded_proto \$forwarded_proto \{([^}]*)\}/.exec(
    conf('nginx.conf'),
  )?.[1];
  const rules = [...(block ?? '').matchAll(/"~\*([^"]+)" (\w+);/g)];
  /** The first pattern that fits, like nginx. */
  const passedOn = (header: string) =>
    rules.find(([, pattern]) => new RegExp(pattern!, 'i').test(header))?.[2] ?? '$scheme';

  it('is http or https and nothing a client made up', () => {
    expect(block).toContain('default $scheme;');
    expect(rules).toHaveLength(2);
    expect(passedOn('https')).toBe('https');
    expect(passedOn('HTTPS')).toBe('https');
    expect(passedOn('https, http')).toBe('https');
    expect(passedOn('http')).toBe('http');
    for (const odd of ['', 'a b', 'httpsx', 'https://x', 'ftp', 'x,https']) {
      expect(passedOn(odd), odd).toBe('$scheme');
    }
  });
});
