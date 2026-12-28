/**
 * M6 (docs/milestones/M6.md §4.2): people, dialogues and shops. Each rule has a broken copy of the
 * real content; the shared limits of content, sim and protocol stay equal.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { NPC_CONTENT_LIMITS } from '@ronnage/content-schema';
import { NPC_LIMITS } from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { buildContent, checkContent, formatIssues } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Edit = readonly [file: string, from: string, to: string];

/** Issues of the real content with one text replaced in one file, as `path: message`. */
function issuesWith(file: string, from: string, to: string): Promise<string[]> {
  return issuesOf([file, from, to]);
}

async function issuesOf(...edits: readonly Edit[]): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-npcs-'));
  tempDirs.push(dir);
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  for (const [file, from, to] of edits) {
    const source = await readFile(join(dir, file), 'utf8');
    expect(source).toContain(from);
    await writeFile(
      join(dir, file),
      source.replace(from, () => to),
      'utf8',
    );
  }
  const result = await checkContent(dir);
  return result.issues.map((issue) => `${issue.file} ${issue.path}: ${issue.message}`);
}

describe('people, dialogues and shops (M6)', () => {
  it('keeps the content limits equal to the wire limits', () => {
    expect(NPC_CONTENT_LIMITS).toEqual(NPC_LIMITS);
  });

  it('compiles the real people into the bundle', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    const vesna = result.bundle.npcs['npc.herbalist_vesna'];
    expect(vesna).toMatchObject({ role: 'alchemist', shop: 'shop.lipovec_potions' });
    expect(result.bundle.dialogues[vesna!.dialogue]?.start.at(-1)?.when).toBeUndefined();
  });

  it('reports unknown references with file and path (rule 1)', async () => {
    const npc = 'npcs/herbalist_vesna.yaml';
    expect(await issuesWith(npc, 'dialogue: dialogue.herbalist_vesna', 'dialogue: dialogue.x'))
      // The dialogue itself stays valid, only the reference is wrong.
      .toEqual([`${npc} dialogue: unknown dialogues reference "dialogue.x"`]);
    expect(await issuesWith(npc, 'outfit: peasant', 'outfit: king')).toEqual([
      `${npc} look.outfit: unknown outfit "king"`,
    ]);
    expect(await issuesWith(npc, 'hair: long', 'hair: crown')).toEqual([
      `${npc} look.appearance.hair: unknown option "crown" of slot "hair"`,
    ]);
    expect(await issuesWith(npc, 'beard: none', 'beard: full')).toEqual([
      `${npc} look.appearance.beard: "full" does not go with the body "slender"`,
    ]);
    expect(await issuesWith(npc, 'idle: stand', 'idle: lantern')).toEqual([]);
    expect(
      await issuesWith(npc, "color: '#6f9448'", "color: '#6f9448'\n  weapon: asset.stall"),
    ).toEqual([`${npc} look.weapon: "asset.stall" has no gear mount in visuals/characters.yaml`]);
    expect(
      await issuesWith('shops/lipovec_potions.yaml', 'item.mana_tonic', 'item.moon_tonic'),
    ).toEqual([
      'shops/lipovec_potions.yaml stock.1.item: unknown items reference "item.moon_tonic"',
    ]);
  });

  it('checks the arrival views and the townsfolk of the client (M6.3)', async () => {
    const file = 'visuals/world.yaml';
    expect(await issuesWith(file, 'kotvin: { look_deg', 'atlantis: { look_deg')).toEqual([
      `${file} arrivals.atlantis: unknown waystone "atlantis"`,
    ]);
    expect(await issuesWith(file, 'talks_to: sailor', 'talks_to: nobody')).toEqual([
      expect.stringMatching(/^visuals\/world\.yaml townsfolk\.\d+\.talks_to: unknown townsman/u),
    ]);
    expect(await issuesWith(file, 'id: baker', 'id: potter')).toEqual([
      `${file} townsfolk.1.id: duplicate id "potter"`,
    ]);
    expect(await issuesWith(file, 'hair_color: blond', 'hair_color: green')).toEqual([
      `${file} townsfolk.1.look.appearance.hair_color: unknown option "green" of slot "hair_color"`,
    ]);
  });

  it('has the people of M6 (20), M6.1 (4), the coast (13 and 4 of M6.4), the camp in the alder wood (1) M6.5 (nine of the watch, five who walk), R2.2 (Ignác and Blanka), P1 (three on the shoals), D2 (Toník) and H1 (Kunhuta and Lampert), thirty with a shop', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    const { bundle } = result;
    expect(Object.keys(bundle.npcs)).toHaveLength(64);
    // P4: Kašpar stands at the stone before his story and beside his brother after it.
    expect(bundle.zones['zone.greenhollow']?.npcs).toHaveLength(64 + 1);
    const shops = Object.values(bundle.npcs).flatMap((npc) => npc.shop ?? []);
    expect([...new Set(shops)].sort()).toEqual(Object.keys(bundle.shops).sort());
    // M4.17: Kramářka Salomena sells the same as Zvěd Vít (`shop.ferry_trader`), P1: Háta the same as Blažena (`shop.salt_trader`).
    expect(shops).toHaveLength(30);
    expect(new Set(shops).size).toBe(29); // P1: Háta has her own chest
    // The beacon tier has one shop (ADR 0050).
    const beacon = Object.values(bundle.shops).filter((shop) =>
      shop.stock.some((entry) => entry.item.startsWith('item.beacon_')),
    );
    expect(beacon.map((shop) => shop.id)).toEqual(['shop.beacon_arms']);
    for (const shop of Object.values(bundle.shops)) {
      expect(bundle.i18n.cs[shop.name_key]?.length).toBeLessThanOrEqual(28);
    }
  });

  it('refuses broken dialogue graphs (rule 2)', async () => {
    const file = 'dialogues/smith_radim.yaml';
    const goto = '- { id: edge, kind: goto, node: edge, text_key: npc_text.smith_radim.q_edge }';
    const shop = '- { id: shop, kind: shop, text_key: ui.npc.option.shop_weapons }';
    const bye = '- { id: bye, kind: end, text_key: ui.npc.option.bye }';

    const target = await issuesWith(file, 'kind: goto, node: edge', 'kind: goto, node: nowhere');
    expect(target).toContain(`${file} nodes.first.options.1.node: unknown node "nowhere"`);
    expect(target).toContain(`${file} nodes.edge: node "edge" can never be reached`);

    const noEnd = await issuesWith(
      file,
      bye,
      bye.replace('{ id: bye,', '{ id: bye, when: { level_min: 2 },'),
    );
    expect(noEnd).toContain(
      `${file} nodes.again.options: node "again" needs an end option without a condition`,
    );

    const order = await issuesOf(
      [file, shop, '- PLACE'],
      [file, goto, shop],
      [file, '- PLACE', goto],
    );
    expect(order).toContain(`${file} nodes.first.options.1: the shop option must be the first one`);
    expect(await issuesWith(file, 'id: edge, kind', 'id: shop, kind')).toContain(
      `${file} nodes.first.options.1.id: duplicate option id "shop"`,
    );

    expect(
      await issuesWith(file, '- { node: again }', '- { when: { level_min: 2 }, node: again }'),
    ).toEqual([`${file} start.1.when: the last start entry must not have a condition`]);
    expect(
      await issuesWith(file, '- { when: { first_visit: true }, node: first }', '- { node: first }'),
    ).toEqual([`${file} start.0: without a condition the start entries after it can never win`]);
    expect(await issuesWith(file, '- { node: again }', '- { node: gone }')).toContain(
      `${file} start.1.node: unknown node "gone"`,
    );
  });

  it('refuses conditions nobody can meet (rule 1)', async () => {
    const file = 'dialogues/smith_radim.yaml';
    const startWith = (when: string) =>
      issuesWith(
        file,
        '- { when: { first_visit: true }, node: first }',
        `- { ${when}, node: first }`,
      );
    expect(await startWith('when: { class: class.nobody, level_min: 9, level_max: 3 }')).toEqual([
      `${file} start.0.when.class: unknown classes reference "class.nobody"`,
      `${file} start.0.when.level_min: level_min 9 is above level_max 3: never true`,
    ]);
    expect(await startWith('when: { level_min: 24 }')).toEqual([
      `${file} start.0.when.level_min: level_min 24 is above the level cap 23: never true`,
    ]);
    expect(await startWith('when: { class: class.warden, level_min: 3, level_max: 3 }')).toEqual(
      [],
    );
    expect(
      await issuesWith(
        file,
        'id: edge, kind: goto,',
        'id: edge, when: { class: class.x }, kind: goto,',
      ),
    ).toContain(`${file} nodes.first.options.1.when.class: unknown classes reference "class.x"`);
  });

  it('ties the shop option to the shop and limits the spoken line (rule 2)', async () => {
    expect(await issuesWith('npcs/smith_radim.yaml', 'shop: shop.lipovec_weapons\n', '')).toEqual([
      'npcs/smith_radim.yaml dialogue: dialogue.smith_radim has a shop option, but the NPC has no shop',
    ]);
    expect(
      await issuesWith(
        'dialogues/smith_radim.yaml',
        '- { id: shop, kind: shop, text_key: ui.npc.option.shop_weapons }\n',
        '\n',
      ),
    ).toEqual(['npcs/smith_radim.yaml shop: no option of dialogue.smith_radim opens the shop']);
    // An answer, not a greeting: those are recorded and may not change without a new recording (M6.5).
    const line =
      'Nedívej se na lesk. Podívej se na útok a na úroveň, od které se dá zbraň unést. Věci, které najdeš u zvěře na pasekách, bývají lepší než moje. Jenže moje jsou tady hned.';
    expect(await issuesWith('i18n/cs.yaml', line, 'á'.repeat(240))).toEqual([]);
    expect(await issuesWith('i18n/cs.yaml', line, 'á'.repeat(241))).toEqual([
      'dialogues/smith_radim.yaml nodes.edge.text_key: "npc_text.smith_radim.a_edge" has 241 characters in i18n/cs.yaml (max 240)',
    ]);
  });

  it('checks where people stand (rule 3)', async () => {
    const zone = 'zones/greenhollow.yaml';
    const move = async (npc: string, from: string, to: string) =>
      (await issuesWith(zone, `npc.${npc}, ${from},`, `npc.${npc}, ${to},`)).map((issue) =>
        issue.replace(/^zones\/greenhollow\.yaml npcs\.\d+: /, ''),
      );
    // Next to the waystone of Lipovec (70, 128), next to the spawn (60, 140), next to Vesna.
    expect(await move('keeper_alzbeta', 'x: 75, z: 125.5', 'x: 73, z: 129')).toEqual([
      'npc.keeper_alzbeta is 3.2 m from waystone "lipovec" (min 4.5 m)',
    ]);
    expect(await move('keeper_alzbeta', 'x: 75, z: 125.5', 'x: 62, z: 140')).toEqual([
      'npc.keeper_alzbeta is 2.0 m from the spawn point (min 3 m)',
      'npc.keeper_alzbeta is 2.0 m from respawn point "lipovec" (min 3 m)',
    ]);
    // The later of the two in the list gets the message (Vesna comes after Radim).
    expect(await move('smith_radim', 'x: 43.5, z: 153', 'x: 52, z: 118')).toEqual([
      'npc.herbalist_vesna is 2.5 m from npc.smith_radim (min 4 m)',
    ]);
    // A merchant in the wild, a keeper too close to aggressive mobs.
    expect(await move('shepherd_zdena', 'x: 204, z: 315', 'x: 204, z: 330')).toEqual([
      'npc.shepherd_zdena has a shop and must stand inside a town area or within 10 m of a waystone',
    ]);
    const wild = await move('keeper_alzbeta', 'x: 75, z: 125.5', 'x: 180, z: 60');
    expect(wild).toHaveLength(1);
    expect(wild[0]).toMatch(
      /^npc\.keeper_alzbeta is [\d.]+ m from the aggro range of mob\.\w+ \(min 30 m outside a settlement\)$/,
    );
  });

  it('wants everybody placed exactly once and somebody in every settlement (rules 3 and 4)', async () => {
    const zone = 'zones/greenhollow.yaml';
    const otylie = '- { npc: npc.mirewife_otylie, x: 154, z: 603, face: { x: 153.5, z: 609 } }';
    expect(await issuesWith(zone, otylie, '')).toEqual([
      'npcs/mirewife_otylie.yaml id: npc.mirewife_otylie is not placed in any zone',
      expect.stringMatching(/waystones\.4: waystone "blata" has no NPC within 40 m$/),
    ]);
    const vit = '- { npc: npc.scout_vit, x: 466, z: 594, face: { x: 470, z: 600 } }';
    expect(await issuesWith(zone, vit, '')).toContainEqual(
      expect.stringMatching(/areas\.\d+\.id: town "rakosna_south" has no NPC within 40 m$/),
    );
    expect(
      await issuesWith(zone, otylie, otylie.replace('mirewife_otylie', 'scout_vit')),
    ).toContainEqual(expect.stringContaining('npc.scout_vit stands twice'));
  });

  it('keeps shops honest (rule 5)', async () => {
    const shop = 'shops/lipovec_inn.yaml';
    const tea = 'item.herb_tea';
    const swap = async (item: string) =>
      (await issuesWith(shop, tea, item)).map((issue) =>
        issue.replace(`${shop} stock.1.item: `, ''),
      );
    expect(await swap('item.road_bread')).toEqual(['duplicate stock entry "item.road_bread"']);
    expect(await swap('item.glade_mace')).toEqual([
      'item.glade_mace belongs to a tier that only drops',
    ]);
    expect(await swap('item.stoneshell_maul')).toEqual([
      'item.stoneshell_maul is epic and must not be for sale',
    ]);
    expect(await swap('item.wolf_pelt')).toEqual([
      'item.wolf_pelt is a material and must not be for sale',
      'item.wolf_pelt costs 6 and sells for 6: must cost more than twice as much',
    ]);
    expect(await issuesWith('balance.yaml', 'consumable: 0.25 }', 'consumable: 0.5 }')).toContain(
      `${shop} stock.0.item: item.road_bread costs 22 and sells for 11: must cost more than twice as much`,
    );
  });

  it('builds identical bytes twice (the content hash of the join depends on it)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ronnage-npcs-'));
    tempDirs.push(dir);
    const files = ['a.json', 'b.json'].map((name) => join(dir, name));
    for (const outFile of files) await buildContent({ contentDir: REAL_CONTENT, outFile });
    const [a, b] = await Promise.all(files.map((file) => readFile(file)));
    expect(a!.equals(b!)).toBe(true);
  });
});
