import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { count, kindOf, parseDiff } from './count.mjs';

const DIFF = `diff --git a/apps/client/src/app.ts b/apps/client/src/app.ts
index 1..2 100644
--- a/apps/client/src/app.ts
+++ b/apps/client/src/app.ts
@@ -10 +10,2 @@ class App
-old
+new
+-- a/not a header
@@ -20,2 +21,0 @@ class App
--- a/not a header either
-gone
diff --git a/apps/client/src/chest/window.ts b/apps/client/src/chest/window.ts
index 1..2 100644
--- a/apps/client/src/chest/window.ts
+++ b/apps/client/src/chest/window.ts
@@ -1 +1 @@
-a
+b
diff --git a/apps/client/src/chest/list.ts b/apps/client/src/chest/list.ts
new file mode 100644
index 0..2
--- /dev/null
+++ b/apps/client/src/chest/list.ts
@@ -0,0 +1 @@
+x
diff --git a/packages/shared/src/gone.ts b/packages/shared/src/gone.ts
deleted file mode 100644
index 1..0
--- a/packages/shared/src/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/content/old.yaml b/content/new name.yaml
similarity index 100%
rename from content/old.yaml
rename to content/new name.yaml
`;

describe('tools/coupling/count.mjs', () => {
  it('counts hunks, not lines, and does not take a changed line for a header', () => {
    expect(parseDiff(DIFF)).toEqual([
      { path: 'apps/client/src/app.ts', existed: true, places: 2, added: 2, removed: 3 },
      { path: 'apps/client/src/chest/window.ts', existed: true, places: 1, added: 1, removed: 1 },
      { path: 'apps/client/src/chest/list.ts', existed: false, places: 1, added: 1, removed: 0 },
      { path: 'packages/shared/src/gone.ts', existed: true, places: 1, added: 0, removed: 1 },
      { path: 'content/new name.yaml', existed: true, places: 0, added: 0, removed: 0 },
    ]);
  });

  it('keeps the own area, new files and the rest apart', () => {
    const groups = count(parseDiff(DIFF), ['**/chest/**']);
    expect(groups.source).toMatchObject({ files: 3, places: 3 });
    expect(groups.source.list[0].path).toBe('apps/client/src/app.ts');
    expect(groups.own).toMatchObject({ files: 1, places: 1 });
    expect(groups.new).toMatchObject({ files: 1, places: 1 });
  });

  it.each([
    ['apps/server/test/__golden__/metrics.txt', 'golden'],
    ['apps/server/test/support-trace.ts', 'tests'],
    ['apps/client/src/ui/escape.test.ts', 'tests'],
    ['tools/content-build/fixtures/broken/i18n/cs.yaml', 'tests'],
    ['docs/modules/npc.md', 'docs'],
    ['README.md', 'docs'],
    ['content/maps/greenhollow.tmj', 'generated'],
    ['content/i18n/cs.yaml', 'source'],
    ['apps/client/src/ui/styles/shell.css', 'source'],
  ])('%s is %s', (path, kind) => {
    expect(kindOf(path)).toBe(kind);
  });

  // The test container has neither git nor a repository; a developer and GitHub have both.
  const repository =
    spawnSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname }).status === 0;
  it.skipIf(!repository)('runs: a commit against itself has no places', () => {
    const tool = fileURLToPath(new URL('./count.mjs', import.meta.url));
    const out = execFileSync(process.execPath, [tool, 'HEAD..HEAD'], { encoding: 'utf8' });
    expect(out).toMatch(/app\.ts \| 0 places, (\d+) → \1 lines/);
    expect(out).toContain('outside the own area** | 0 files, 0 places');
  });
});
