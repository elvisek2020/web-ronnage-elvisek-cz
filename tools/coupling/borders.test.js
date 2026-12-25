// The rules of .dependency-cruiser.cjs for features and hosts find a planted mistake (M4.20, ADR 0082). The folders
// they speak about are created by later steps, and a rule whose path matches nothing is green for ever.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cruise } from 'dependency-cruiser';
import { afterEach, describe, expect, it } from 'vitest';

const { forbidden } = createRequire(import.meta.url)('../../.dependency-cruiser.cjs');
const RULES = [
  'feature-only-through-public',
  'only-the-index-imports-a-feature',
  'feature-index-only-registers',
  'host-names-no-feature',
  'features-live-in-one-place',
];

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Names of the broken rules in a small tree: path → paths it imports. */
async function broken(tree) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ronnage-borders-')));
  roots.push(root);
  const files = new Set([...Object.keys(tree), ...Object.values(tree).flat()]);
  for (const file of files) {
    const imports = (tree[file] ?? []).map((to) => {
      const up = '../'.repeat(file.split('/').length - 1);
      return `import '${up || './'}${to}';\n`;
    });
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), `${imports.join('')}export const x = 1;\n`);
  }
  const { output } = await cruise(['apps'], {
    baseDir: root,
    validate: true,
    ruleSet: { forbidden: forbidden.filter(({ name }) => RULES.includes(name)) },
    tsPreCompilationDeps: true,
  });
  // Otherwise "nothing broken" could mean "nothing read".
  expect(output.summary.totalDependenciesCruised).toBeGreaterThan(0);
  return output.summary.violations.map(({ rule }) => rule.name).sort();
}

describe.each([
  ['server', 'apps/server/src/rooms/host/room-host.ts', 'apps/server/src/rooms/ZoneRoom.ts'],
  ['client', 'apps/client/src/host/world-host.ts', 'apps/client/src/app.ts'],
])('borders of the features of the %s', (app, host, core) => {
  const of = (path) => `apps/${app}/src/features/${path}`;

  it('allow the shape of ADR 0082', async () => {
    expect(
      await broken({
        [core]: [of('index.ts'), of('npc/public.ts'), host],
        [of('index.ts')]: [of('npc/feature.ts'), of('chest/feature.ts'), host],
        [of('npc/feature.ts')]: [of('npc/public.ts'), of('npc/talk.ts'), host],
        [of('chest/feature.ts')]: [of('npc/public.ts'), host],
        [of('chest/feature.test.ts')]: [of('chest/feature.ts')],
      }),
    ).toEqual([]);
  });

  it('refuse a look inside another feature', async () => {
    expect(await broken({ [of('chest/feature.ts')]: [of('npc/feature.ts')] })).toEqual([
      'feature-only-through-public',
    ]);
    expect(await broken({ [of('chest/window.ts')]: [of('npc/talk.ts')] })).toEqual([
      'feature-only-through-public',
    ]);
  });

  it('refuse a feature imported past the index', async () => {
    expect(await broken({ [core]: [of('npc/feature.ts')] })).toEqual([
      'only-the-index-imports-a-feature',
    ]);
    expect(await broken({ [of('index.ts')]: [of('npc/talk.ts')] })).toEqual([
      'feature-index-only-registers',
    ]);
  });

  it('refuse a host that knows a feature', async () => {
    expect(await broken({ [host]: [of('npc/public.ts')] })).toEqual(['host-names-no-feature']);
  });

  it('refuse a second folder of features', async () => {
    const second = `${dirname(core)}/more/features/npc/feature.ts`;
    expect(await broken({ [core]: [second] })).toEqual(['features-live-in-one-place']);
  });
});
