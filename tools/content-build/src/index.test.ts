import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseContentBundle } from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildContent,
  checkContent,
  checkIcuMessage,
  findGenderedWording,
  flattenCatalog,
  formatIssues,
  GENDER_CHECK_EXEMPT_KEYS,
  NAV_I18N_KEYS,
  type ContentIssue,
} from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const BROKEN_FIXTURE = resolve(import.meta.dirname, '../fixtures/broken');

const tempDirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-content-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Copy of the real content with one file replaced. */
async function contentWith(file: string, source: string): Promise<string> {
  const dir = await tempDir();
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  await writeFile(join(dir, file), source, 'utf8');
  return dir;
}

async function issuesOf(contentDir: string): Promise<ContentIssue[]> {
  const result = await checkContent(contentDir);
  if (result.ok) throw new Error('expected content check to fail');
  return result.issues;
}

describe('checkContent on the real content', () => {
  it('passes and resolves every collection', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(Object.keys(result.bundle.mobs).length).toBeGreaterThan(0);
    expect(result.bundle.i18n.cs['app.title']).toBe('RonnAge');
    expect(result.bundle.balance.currency.id).toBe('currency.gold');
  });

  it('imports the zone map and links it from the zone', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(Object.keys(result.bundle.maps)).toEqual(['map.greenhollow']);
    const map = result.bundle.maps['map.greenhollow'];
    expect(result.bundle.zones['zone.greenhollow']?.map).toBe('map.greenhollow');
    // M6.3: the 1024 × 1536 m world with its height field and biome grid.
    expect(map).toMatchObject({ source: 'greenhollow.tmj', width_m: 1024, depth_m: 1536 });
    expect(map?.nav).toMatchObject({ cols: 2048, rows: 3072, cell_size_m: 0.5 });
    expect(map?.height).toMatchObject({ cols: 257, rows: 385, spacing_m: 4 });
    expect(map?.biome).toMatchObject({ cols: 128, rows: 192, cell_size_m: 8 });
    expect(map?.props.length).toBeGreaterThan(100);
  });
});

describe('checkContent on the broken fixture', () => {
  it('reports schema, reference and i18n errors with file, line and path', async () => {
    const issues = await issuesOf(BROKEN_FIXTURE);
    const expected: [file: string, path: string | undefined, message: string][] = [
      ['classes/ghost_class.yaml', 'starting_zone', 'unknown zones reference "zone.missing"'],
      [
        'drop_tables/ghost_hound.yaml',
        'groups.0.items.1.item',
        'unknown items reference "item.missing_item"',
      ],
      ['i18n/cs.yaml', undefined, 'missing required key "ui.version"'],
      ['i18n/cs.yaml', 'ui.players_online', 'must have an "other" branch'],
      ['i18n/cs.yaml', 'item.Bad_Key', 'key must be dotted snake_case'],
      ['i18n/cs.yaml', 'error.unauthorized', 'gendered wording "Nejsi přihlášen"'],
      ['i18n/cs.yaml', 'touch.mob.nobody.name', 'stands in for "mob.nobody.name"'],
      ['mobs/ghost_hound.yaml', 'name_key', 'i18n key "mob.ghost_hound.name" is missing'],
      ['mobs/ghost_hound.yaml', 'level', 'exceeds balance xp_curve.max_level (10)'],
      ['mobs/ghost_hound.yaml', 'drop_table', 'unknown drop_tables reference'],
      ['mobs/invalid_stats.yaml', 'colour', 'Unrecognized key'],
      ['mobs/invalid_stats.yaml', 'stats.hp', 'Too small'],
      ['mobs/misnamed.yaml', 'id', 'id "mob.other_name" must be "mob.misnamed" (file name)'],
      ['shops/ghost_shop.yaml', 'stock.0.item', 'unknown items reference'],
      ['classes/ghost_class.yaml', 'skills.1', 'unknown skills reference "skill.missing"'],
      ['zones/ghost_marsh.yaml', 'spawns.0.mob', 'unknown mobs reference "mob.missing"'],
      // M6 (docs/milestones/M6.md §4.2): checkNpcs.
      ['zones/ghost_marsh.yaml', 'npcs.0.npc', 'unknown npcs reference "npc.missing"'],
      ['npcs/ghost_trader.yaml', 'name_key', 'i18n key "npc.ghost_trader.name" is missing'],
      ['npcs/ghost_trader.yaml', 'dialogue', 'unknown dialogues reference "dialogue.missing"'],
      ['npcs/ghost_trader.yaml', 'shop', 'unknown shops reference "shop.missing"'],
      ['npcs/ghost_trader.yaml', 'id', 'npc.ghost_trader is not placed in any zone'],
      ['maps/broken_field.tmj', 'properties', 'map property "cell_size_m" must be 0.5 (got 1)'],
      ['maps/broken_field.tmj', 'layers.collision', 'water cell not blocked in 1 cell(s)'],
      ['maps/broken_field.tmj', 'objects.2', 'area name "Bad Area" must be snake_case'],
      ['maps/broken_field.tmj', 'objects.3', 'unknown prop model "watchtower"'],
      ['maps/broken_field.tmj', 'objects.4', 'signpost needs a "label_key" string property'],
      // M5.1 (docs/milestones/M5.1.md §5.3): checkEvents.
      ['events.yaml', 'invasions.0.area', 'zone "zone.ghost_marsh" has no area "gate"'],
      [
        'events.yaml',
        'invasions.0.waves.0.mobs.0.mob',
        'invasion mob must not have a drop_table (no loot from events)',
      ],
      ['events.yaml', 'invasions.0.max_alive', 'max_alive 1 < the largest wave (2 mobs)'],
      ['events.yaml', 'schedule.invasions.0.event', 'unknown invasion "event.missing"'],
    ];
    expect(issues).toHaveLength(expected.length);
    for (const [file, path, message] of expected) {
      const match = issues.find(
        (issue) => issue.file === file && issue.path === path && issue.message.includes(message),
      );
      expect(match, `${file} @ ${path}: ${message}`).toBeDefined();
    }
  });

  it('points at the source line', async () => {
    const issues = await issuesOf(BROKEN_FIXTURE);
    const lineOf = (file: string, path: string) =>
      issues.find((issue) => issue.file === file && issue.path === path)?.line;
    expect(lineOf('mobs/invalid_stats.yaml', 'colour')).toBe(5);
    expect(lineOf('mobs/invalid_stats.yaml', 'stats.hp')).toBe(7);
    expect(lineOf('drop_tables/ghost_hound.yaml', 'groups.0.items.1.item')).toBe(6);
  });

  it('formats issues as readable lines', async () => {
    const output = formatIssues(await issuesOf(BROKEN_FIXTURE));
    expect(output).toContain(
      'mobs/invalid_stats.yaml:7 @ stats.hp: Too small: expected number to be >0',
    );
    expect(output).toContain('i18n/cs.yaml: missing required key "ui.version"');
  });
});

describe('checkContent edge cases', () => {
  it('reports YAML syntax errors and duplicate keys with a line', async () => {
    const dir = await contentWith('items/boar_hide.yaml', 'id: item.boar_hide\nid: again\n');
    expect(await issuesOf(dir)).toEqual([
      {
        file: 'items/boar_hide.yaml',
        line: 2,
        message: 'YAML syntax error: Map keys must be unique',
      },
    ]);
    const broken = await contentWith('items/boar_hide.yaml', 'id: [unclosed\n');
    // The drop table referencing the broken item is not reported again.
    const issues = await issuesOf(broken);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/^YAML syntax error/);
  });

  it('reports zone <-> map problems against the real map', async () => {
    const zone = await readFile(join(REAL_CONTENT, 'zones/greenhollow.yaml'), 'utf8');
    const blocked = zone
      .replace('spawn_point: { x: 60, z: 140 }', 'spawn_point: { x: 36, z: 111 }')
      .replace('herbalist_vesna, x: 54.5, z: 118,', 'herbalist_vesna, x: 122, z: 60,')
      .replace('area: honey_meadow }', 'area: no_such_area }');
    // M6.2: with the spawn point blocked, nothing is reachable any more (world rules report the
    // waystones, respawn points and discoveries too); count only the classic zone <-> map issues.
    const issues = (await issuesOf(await contentWith('zones/greenhollow.yaml', blocked))).filter(
      // R2.4: nor can anybody come near a portal or stand at the fire of an encounter.
      ({ file, message }) =>
        !/reachable|nobody can come near|no portal without/.test(message) &&
        !file.startsWith('encounters/'),
    );
    const at = (path: string) =>
      issues.filter((issue) => issue.path === path).map((i) => i.message);
    expect(at('spawn_point')).toEqual([
      'spawn point (36, 111) is not walkable in map.greenhollow',
      'spawn point (36, 111) is not within 0.5 m of a player_spawn object of map.greenhollow',
    ]);
    // The third person of the list; a merchant out there breaks a second rule (npcs.ts).
    expect(at('npcs.2')).toEqual([
      'NPC position (122, 60) is not walkable in map.greenhollow',
      expect.stringContaining('npc.herbalist_vesna has a shop and must stand inside a town area'),
    ]);
    expect(at('spawns.0.area')).toEqual([
      'unknown mob area "no_such_area" (not in the areas layer of map.greenhollow)',
    ]);
    expect(issues).toHaveLength(5);
    expect(issues[0]?.file).toBe('zones/greenhollow.yaml');
    expect(issues[0]?.line).toBeGreaterThan(1);

    // M6.2: a size mismatch is covered by maps/import.test.ts (the regions of the 1024 m zone
    // touch its edges, so a smaller zone here fails the schema before the map cross-check).

    const missing = zone.replace('map: map.greenhollow', 'map: map.missing');
    expect(await issuesOf(await contentWith('zones/greenhollow.yaml', missing))).toEqual([
      expect.objectContaining({ path: 'map', message: 'unknown maps reference "map.missing"' }),
    ]);
  });

  it('reports a zone area without walkable ground and a town without the spawn point (M4.5)', async () => {
    const zone = await readFile(join(REAL_CONTENT, 'zones/greenhollow.yaml'), 'utf8');
    const town = 'rect: { x: 24, z: 100, width: 72, depth: 72 }';
    const ford = 'rect: { x: 108, z: 88, width: 12, depth: 14 }';
    expect(zone).toContain(town);
    expect(zone).toContain(ford);
    const broken = zone
      .replace(town, 'rect: { x: 24, z: 150, width: 72, depth: 22 }')
      // Inside a town house: (36, 111) is blocked (see the test above).
      .replace(ford, 'rect: { x: 36, z: 111, width: 0.4, depth: 0.4 }');
    const all = await issuesOf(await contentWith('zones/greenhollow.yaml', broken));
    // M6: three merchants of Lipovec are now outside a settlement as well (npcs.test.ts), and so is the first stop of Květa; the smith
    // stays inside (M6.5).
    const issues = all.filter((issue) => !issue.path?.startsWith('npcs.'));
    expect(all.length - issues.length).toBe(4);
    expect(issues.map((issue) => [issue.file, issue.path, issue.message])).toEqual([
      // M5.1: both invasions defend the town and march to (60, 140), now outside it.
      ['events.yaml', 'invasions.0.target', 'target (60, 140) is outside area "town"'],
      ['events.yaml', 'invasions.1.target', 'target (60, 140) is outside area "town"'],
      // M6.1: „Vlci za brodem“ sends everybody there.
      [
        'quests/chapter_1.yaml',
        'quests.3.stages.0.objectives.0.area',
        'area "ford" has no reachable cell',
      ],
      // M6.5: Hedvika keeps the chests of Lipovec.
      ['zones/greenhollow.yaml', 'areas.0.id', 'town "town" has nobody who keeps the chests'],
      [
        'zones/greenhollow.yaml',
        'areas.0.rect',
        'town area "town" must contain the spawn point (60, 140)',
      ],
      [
        'zones/greenhollow.yaml',
        'areas.1.rect',
        'zone area "ford" has no walkable cell in map.greenhollow',
      ],
      // M6.2: the Lipovec respawn point (60, 140) must lie inside its town area.
      [
        'zones/greenhollow.yaml',
        'respawn_points.0.point',
        'respawn point "lipovec" lies outside its town area "town"',
      ],
    ]);
  });

  it('requires the M4.5 orientation and controls keys (nav-i18n-keys.ts)', async () => {
    expect(NAV_I18N_KEYS.length).toBeGreaterThan(50);
    expect(NAV_I18N_KEYS.some((key) => key.startsWith('area.'))).toBe(false);
    for (const key of ['ui.nav.compass_label', 'ui.run.locked', 'ui.keybind.action.map']) {
      expect(NAV_I18N_KEYS).toContain(key);
    }
    const catalog = await readFile(join(REAL_CONTENT, 'i18n/cs.yaml'), 'utf8');
    expect(catalog).toContain('  locked: V boji jen chůze\n');
    const dir = await contentWith(
      'i18n/cs.yaml',
      catalog.replace('  locked: V boji jen chůze\n', ''),
    );
    expect(await issuesOf(dir)).toEqual([
      expect.objectContaining({
        file: 'i18n/cs.yaml',
        message: 'missing required key "ui.run.locked" (used by code)',
      }),
    ]);
  });

  it('reports map files with invalid JSON (with a line) or a bad name, and no zone issue for them', async () => {
    const dir = await contentWith('maps/greenhollow.tmj', '{\n  "type": "map",\n  oops\n}\n');
    const issues = await issuesOf(dir);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: 'maps/greenhollow.tmj', line: 3 });
    expect(issues[0]?.message).toMatch(/^JSON syntax error/);

    await writeFile(
      join(dir, 'maps/greenhollow.tmj'),
      await readFile(join(REAL_CONTENT, 'maps/greenhollow.tmj')),
    );
    await writeFile(join(dir, 'maps/Bad-Name.tmj'), '{}');
    expect(await issuesOf(dir)).toEqual([
      {
        file: 'maps/Bad-Name.tmj',
        message: 'map file name "Bad-Name" must be snake_case (id map.Bad-Name)',
      },
    ]);
  });

  it('requires every signpost label_key of a map in every catalog', async () => {
    const catalog = await readFile(join(REAL_CONTENT, 'i18n/cs.yaml'), 'utf8');
    expect(catalog).toContain('  to_rocky_slope: Ke Skalnatému svahu\n');
    const dir = await contentWith(
      'i18n/cs.yaml',
      catalog.replace('  to_rocky_slope: Ke Skalnatému svahu\n', ''),
    );
    const issues = await issuesOf(dir);
    // S1 and S4 each have one "Ke Skalnatému svahu" board.
    expect(issues).toHaveLength(2);
    for (const issue of issues) {
      expect(issue.file).toBe('maps/greenhollow.tmj');
      expect(issue.path).toMatch(/^objects\.\d+$/);
      expect(issue.message).toBe('i18n key "sign.to_rocky_slope" is missing in i18n/cs.yaml');
    }
  });

  it('rejects gendered wording in the catalog', async () => {
    const catalog = await readFile(join(REAL_CONTENT, 'i18n/cs.yaml'), 'utf8');
    const dir = await contentWith(
      'i18n/cs.yaml',
      catalog.replace('title: Tvoje postava padla', 'title: Padl jsi'),
    );
    expect(await issuesOf(dir)).toEqual([
      expect.objectContaining({
        file: 'i18n/cs.yaml',
        path: 'ui.death.title',
        message:
          'gendered wording "Padl jsi" (address the player neutrally, docs/milestones/M4.2.md §8.2)',
      }),
    ]);
  });

  it('checks max_waypoints against the protocol path limit', async () => {
    const balance = await readFile(join(REAL_CONTENT, 'balance.yaml'), 'utf8');
    const dir = await contentWith(
      'balance.yaml',
      balance.replace(/max_waypoints: \d+/, 'max_waypoints: 80'),
    );
    expect(await issuesOf(dir)).toEqual([
      expect.objectContaining({
        file: 'balance.yaml',
        path: 'movement.max_waypoints',
        message: '80 exceeds the protocol path limit (PROTOCOL_LIMITS.maxPathPoints = 64)',
      }),
    ]);
  });

  it('checks the long walk rules against the movement limits and the zones (M4.15)', async () => {
    const balance = await readFile(join(REAL_CONTENT, 'balance.yaml'), 'utf8');
    const pathsOf = async (from: RegExp, to: string) => {
      expect(balance).toMatch(from);
      const issues = await issuesOf(await contentWith('balance.yaml', balance.replace(from, to)));
      expect(issues.every((issue) => issue.file === 'balance.yaml')).toBe(true);
      return issues.map((issue) => issue.path);
    };
    expect(await pathsOf(/direct_length_m: \d+/, 'direct_length_m: 200')).toEqual([
      'movement.route.direct_length_m',
    ]);
    expect(await pathsOf(/overlap_m: \d+/, 'overlap_m: 24')).toEqual(['movement.route.overlap_m']);
    // 27 m/s in the super mode: 4.5 s ahead do not fit a leg of 160 m.
    expect(await pathsOf(/refill_s: [\d.]+/, 'refill_s: 4.5')).toEqual(['movement.route.refill_s']);
    expect(await pathsOf(/max_length_m: \d+/, 'max_length_m: 1200')).toEqual([
      'movement.route.max_length_m',
    ]);
  });

  it('requires max_search_nodes to cover the area of a max_detour_path_length_m search', async () => {
    const balance = await readFile(join(REAL_CONTENT, 'balance.yaml'), 'utf8');
    const dir = await contentWith(
      'balance.yaml',
      balance.replace(/max_search_nodes: \d+/, 'max_search_nodes: 16000'),
    );
    const issues = await issuesOf(dir);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: 'balance.yaml', path: 'movement.max_search_nodes' });
    expect(issues[0]?.message).toContain('16000 is below the area a 200 m path search can cover');
  });

  it('matches the tutorial step texts with their keys (M4.6 §6.3)', async () => {
    const tutorial = await readFile(join(REAL_CONTENT, 'tutorial.yaml'), 'utf8');
    // `{toggle}` of the run text is no longer listed; a `{map}` key nobody uses is added.
    const edited = tutorial
      .replace('keys: { toggle: run_toggle }', 'keys: {}')
      .replace('keys: { character: character }', 'keys: { character: character, map: map }');
    const issues = await issuesOf(await contentWith('tutorial.yaml', edited));
    expect(issues.map(({ file, path, message }) => ({ file, path, message }))).toEqual([
      {
        file: 'tutorial.yaml',
        path: 'steps.2.keys',
        message:
          'ui.tutorial.step.run.text in i18n/cs.yaml uses {toggle}, which step "run" does not list in keys',
      },
      {
        file: 'tutorial.yaml',
        path: 'steps.6.keys',
        message:
          'keys {map} of step "character" are not used by ui.tutorial.step.character.text in i18n/cs.yaml',
      },
    ]);
  });

  it('requires balance.yaml and i18n catalogs', async () => {
    const dir = await tempDir();
    expect(await issuesOf(dir)).toEqual([
      { file: 'appearance.yaml', message: 'required file is missing' },
      { file: 'assets.yaml', message: 'required file is missing' },
      { file: 'balance.yaml', message: 'required file is missing' },
      { file: 'i18n/cs.yaml', message: 'required file is missing' },
      { file: 'tutorial.yaml', message: 'required file is missing' },
      { file: 'visuals/characters.yaml', message: 'required file is missing' },
      { file: 'visuals/world.yaml', message: 'required file is missing' },
    ]);
  });
});

describe('buildContent', () => {
  it('writes a deterministic bundle that parses with the bundle schema', async () => {
    const dir = await tempDir();
    const outFile = join(dir, 'nested/content.bundle.json');
    await buildContent({ contentDir: REAL_CONTENT, outFile });
    const first = await readFile(outFile, 'utf8');
    await buildContent({ contentDir: REAL_CONTENT, outFile });
    expect(await readFile(outFile, 'utf8')).toBe(first);
    const bundle = parseContentBundle(JSON.parse(first));
    expect(Object.keys(bundle.items)).toEqual([...Object.keys(bundle.items)].sort());
  });

  it('does not write anything when the check fails', async () => {
    const dir = await tempDir();
    const outFile = join(dir, 'content.bundle.json');
    const result = await buildContent({ contentDir: BROKEN_FIXTURE, outFile });
    expect(result.ok).toBe(false);
    await expect(readFile(outFile)).rejects.toThrow();
  });
});

describe('i18n helpers', () => {
  const TAG = 'text in "<…>" is a tag for the client (write the character as "\'<\'")';

  it('flattens nested catalogs to dotted keys', () => {
    expect(flattenCatalog({ ui: { a: 'A', b: { c: 'C' } }, 'x.y': 'XY' })).toEqual([
      { key: 'ui.a', value: 'A', yamlPath: ['ui', 'a'] },
      { key: 'ui.b.c', value: 'C', yamlPath: ['ui', 'b', 'c'] },
      { key: 'x.y', value: 'XY', yamlPath: ['x.y'] },
    ]);
  });

  it.each([
    ['verze {version}', undefined],
    ['{count, plural, one {# hráč} few {# hráči} other {# hráčů}}', undefined],
    ["Use '{' braces", undefined],
    ['{count, plural, one {# hráč}}', 'plural/select argument must have an "other" branch'],
    ['missing {close', 'unclosed "{"'],
    [
      '{count, plural, one {# hráč} one {# hráči} other {#}}',
      'invalid ICU message (DUPLICATE_PLURAL_ARGUMENT_SELECTOR)',
    ],
    // The client reads `<…>` as a tag and prints the raw key instead of the text.
    ['/gm super <rychlost|vse> [on|off]', TAG],
    ['Napiš <b>jméno</b>', TAG],
    ['{count, plural, one {# <i>hráč</i>} other {#}}', TAG],
    ["/gm '<'co'>' a 3 < 4", undefined],
  ])('checkIcuMessage(%j)', (message, error) => {
    expect(checkIcuMessage(message)).toBe(error);
  });

  it.each([
    // 1. bracket / slash suffixes
    ['Potvrdil(a) jsem.', 'Potvrdil(a)'],
    ['Jsi přihlášen/a.', 'přihlášen/a'],
    ['Vítej, hráč(ka)!', 'hráč(ka)'],
    // 2. past tense + jsi
    ['Padl jsi.', 'Padl jsi'],
    ['Zabila jsi vlka.', 'Zabila jsi'],
    // 3. jsi / ses / sis + past tense
    ['Už jsi byl přihlášen.', 'jsi byl'],
    ['Právě ses přihlásila.', 'ses přihlásila'],
    // 4. jsi + adjective / passive participle
    ['Jsi mrtvý.', 'Jsi mrtvý'],
    ['Nejsi přihlášen.', 'Nejsi přihlášen'],
    ['Jsi připravena?', 'Jsi připravena'],
    // 5. -l tě / ti / tebe
    ['Zabil tě vlk.', 'Zabil tě'],
    ['ŘEKL TI TO.', 'ŘEKL TI'],
  ])('findGenderedWording flags %j', (message, match) => {
    expect(findGenderedWording(message)).toBe(match);
  });

  it.each([
    'Cíl už je mrtvý.',
    'Vrátíš se na tržiště.',
    'Spojení bylo přerušeno.',
    'Tvoje postava padla.',
    'Nepřítel poražen: {name}',
    'Na zadaný e-mail pošleme odkaz.',
    'Smrtelný úder: {name}.',
    'Už mám potvrzeno',
    '{count, plural, one {# hráč} few {# hráči} other {# hráčů}}',
    'Pokud registrace nebyla od tebe, tuto zprávu ignoruj.',
    'Zkus to prosím za chvíli.',
    'cesta a/b',
  ])('findGenderedWording accepts the neutral %j', (message) => {
    expect(findGenderedWording(message)).toBeUndefined();
  });

  it('has no gender-check exemptions and a clean real catalog', async () => {
    expect([...GENDER_CHECK_EXEMPT_KEYS]).toEqual([]);
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    const gendered = Object.entries(result.bundle.i18n.cs).filter(
      ([, message]) => findGenderedWording(message) !== undefined,
    );
    expect(gendered).toEqual([]);
  });
});

describe('catalog parts i18n/cs.<area>.yaml (M6.1 / M6.3)', () => {
  it('merges them into cs.yaml and reports a key defined in two files', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(result.bundle.i18n.cs['area.greenhollow.kotvin']).toBe('Přístavní město Kotvín');
    const dir = await contentWith(
      'i18n/cs.extra.yaml',
      'area:\n  greenhollow:\n    kotvin: Jinak\n',
    );
    const issues = await issuesOf(dir);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      file: 'i18n/cs.extra.yaml',
      path: 'area.greenhollow.kotvin',
      message: expect.stringContaining('duplicate key') as string,
    });
  });
});
