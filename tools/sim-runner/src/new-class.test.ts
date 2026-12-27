/**
 * M7 acceptance (docs/milestones/M7.md §7.3, roadmap: "nová třída jen přes YAML"): a class that
 * exists only in YAML, with its own two skills, passes content-build, shows up in the client skill
 * catalog and plays in the real GAME_MODULES simulation. The overlay lives in
 * fixtures/new-class/ (class + skills + its weapon copied over a temporary copy of content/, i18n
 * lines appended to i18n/cs.yaml, the weapon added to every quest choice, M6.1, its two answers to branches.yaml, R3); no code anywhere knows `class.test_ranger`.
 */
import { appendFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkContent, formatIssues } from '@ronnage/content-build';
import { skillCatalogOf, type ContentBundle, type Zone } from '@ronnage/content-schema';
import { formOf, nextRankOf } from '@ronnage/shared';
import {
  BRANCHES_COMMANDS,
  type BranchLendPayload,
  findPlayerEntity,
  GAME_MODULES,
  hasLineOfSight,
  knownSkillsOf,
  Mob,
  navGridFor,
  nearestWalkable,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  SPAWN_COMMANDS,
  type EntityId,
  type NavGrid,
  type Point2,
  type PopulatePayload,
  type Simulation,
  type EmittedEvent,
  type SpawnPayload,
  type UseSkillPayload,
} from '@ronnage/sim';
import { contextOf, createTestSimulation } from '@ronnage/sim/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const FIXTURE_DIR = resolve(import.meta.dirname, '../fixtures/new-class');

const CLASS_ID = 'class.test_ranger';
const DAMAGE_SKILL = 'skill.test_volley';
const BUFF_SKILL = 'skill.test_focus';
/** A passive mob without flee (it neither runs away nor attacks first). */
const TARGET_MOB = 'mob.moss_beetle';
/** Distance between the player and the mob (inside the damage skill's range). */
const DISTANCE_M = 5;

let tempDir: string;
let content: ContentBundle;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'ronnage-new-class-'));
  await cp(CONTENT_DIR, tempDir, { recursive: true, filter: (src) => !src.includes('/dist') });
  for (const dir of ['classes', 'skills', 'items']) {
    await cp(join(FIXTURE_DIR, dir), join(tempDir, dir), { recursive: true });
  }
  await appendFile(
    join(tempDir, 'i18n/cs.yaml'),
    // Leading newline: the catalog may not end with one.
    `\n${await readFile(join(FIXTURE_DIR, 'i18n.cs.append.yaml'), 'utf8')}`,
    'utf8',
  );
  // M6.1: every choice of a quest holds a piece for every class, so the new one joins them all.
  const questDir = join(tempDir, 'quests');
  for (const file of await readdir(questDir)) {
    const yaml = await readFile(join(questDir, file), 'utf8');
    await writeFile(
      join(questDir, file),
      yaml.replaceAll('choice: [', 'choice: [item.test_crook, '),
    );
  }
  // R3: every class has two answers. `classes` is the last key of the file, its entries stand two spaces in.
  const answers = await readFile(join(FIXTURE_DIR, 'branches.append.yaml'), 'utf8');
  await appendFile(join(tempDir, 'branches.yaml'), answers.replaceAll(/^(?=.)/gm, '  '), 'utf8');
  // V3: every class has seven buckles. The numbers of the first class stand for those of the new one.
  const balance = await readFile(join(tempDir, 'balance.yaml'), 'utf8');
  const [, buckles] = /^ {2}bonus:\n {4}class\.warden:\n((?: {6}.*\n)+)/m.exec(balance)!;
  await writeFile(
    join(tempDir, 'balance.yaml'),
    balance.replace('    class.warden:\n' + buckles, (own) => `    ${CLASS_ID}:\n${buckles}${own}`),
    'utf8',
  );
  const result = await checkContent(tempDir);
  if (!result.ok)
    throw new Error(`content with the fixture class invalid:\n${formatIssues(result.issues)}`);
  content = result.bundle;
});

afterAll(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

/** First walkable spot `distance` m from `from` with a clear line (16 fixed directions). */
function placeAt(grid: NavGrid, from: Point2, distance: number): Point2 {
  for (let i = 0; i < 16; i++) {
    const angle = (2 * Math.PI * i) / 16;
    const p = { x: from.x + distance * Math.sin(angle), z: from.z + distance * Math.cos(angle) };
    if (nearestWalkable(grid, p.x, p.z, 0) && hasLineOfSight(grid, from, p)) return p;
  }
  throw new Error(`no walkable spot ${distance} m around (${from.x}, ${from.z})`);
}

type EventOf<T extends EmittedEvent['type']> = Extract<EmittedEvent, { type: T }>;
const eventsOf = <T extends EmittedEvent['type']>(events: readonly EmittedEvent[], type: T) =>
  events.filter((event): event is EventOf<T> => event.type === type);

describe('a new class purely from YAML (M7 §7.3)', () => {
  it('passes content-build with its own skills and i18n', () => {
    const cls = content.classes[CLASS_ID];
    expect(cls?.skills).toEqual([DAMAGE_SKILL, BUFF_SKILL]);
    expect(content.skills[DAMAGE_SKILL]?.effects[0]?.kind).toBe('damage');
    expect(content.skills[BUFF_SKILL]?.effects[0]?.kind).toBe('buff');
    expect(content.i18n.cs['class.test_ranger.name']).toBe('Zkušební stopař');
    expect(content.i18n.cs['skill.test_volley.name']).toBeDefined();
  });

  it('is listed in the client skill catalog', () => {
    const catalog = skillCatalogOf(content);
    expect(catalog.classes[CLASS_ID]).toEqual([DAMAGE_SKILL, BUFF_SKILL]);
    expect(catalog.skills[DAMAGE_SKILL]).toMatchObject({
      nameKey: 'skill.test_volley.name',
      target: 'enemy',
      rangeM: 12,
    });
    expect(catalog.skills[BUFF_SKILL]).toMatchObject({ target: 'self', icon: 'shout' });
    // The real classes are untouched.
    expect(catalog.classes['class.warden']?.length).toBeGreaterThan(0);
  });

  it('has two answers that change its own buttons (R3)', () => {
    const { branches } = content;
    const now = { answer: 'go', rank: 1 } as const;
    expect(formOf(branches, CLASS_ID, now, DAMAGE_SKILL)).toBe('skill.test_volley_dusk');
    expect(formOf(branches, CLASS_ID, now, BUFF_SKILL)).toBe(BUFF_SKILL);
    expect(nextRankOf(branches, CLASS_ID, now)).toEqual({ rank: 2, sp: 25_000 });
    expect(nextRankOf(branches, CLASS_ID, { ...now, rank: 2 })).toBeNull();
  });

  it('plays in the real simulation: skills.use hits and applies the buff', () => {
    const zoneId = content.classes[CLASS_ID]?.starting_zone as string;
    const zone = content.zones[zoneId] as Zone;
    const grid = navGridFor(content, zoneId);
    const spot = nearestWalkable(grid, zone.spawn_point.x, zone.spawn_point.z, 20);
    if (!spot) throw new Error('no walkable spot near the spawn point');
    const solo: Zone = {
      ...zone,
      spawns: [{ mob: TARGET_MOB, count: 1, center: { x: spot.x, z: spot.z }, radius: 0 }],
    };
    const sim: Simulation = createTestSimulation({
      modules: GAME_MODULES,
      seed: 7,
      content: { ...content, zones: { ...content.zones, [zoneId]: solo } },
    });
    const start = placeAt(grid, spot, DISTANCE_M);
    sim.enqueue({
      type: SPAWN_COMMANDS.populate,
      actor: null,
      payload: { zoneId } satisfies PopulatePayload,
    });
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'ranger-1',
        name: 'Zkousec',
        classId: CLASS_ID,
        zoneId,
        position: { x: start.x, z: start.z, heading: 0 },
      } satisfies SpawnPayload,
    });
    for (const c of sim.step().commands) expect(c.result, c.command.type).toEqual({ ok: true });
    const player = findPlayerEntity(sim.world, 'ranger-1') as EntityId;
    const [mob] = sim.world.query(Mob);
    expect(player).toBeDefined();
    expect(mob).toBeDefined();
    expect(knownSkillsOf(contextOf(sim), player)).toEqual([DAMAGE_SKILL, BUFF_SKILL]);

    sim.enqueue({
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: {
        skillId: DAMAGE_SKILL,
        targetId: mob as EntityId,
        seq: 1,
      } satisfies UseSkillPayload,
    });
    const used = sim.step();
    expect(used.commands[0]?.result).toEqual({ ok: true });
    const hits = eventsOf(used.events, 'skills.hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.payload).toMatchObject({ src: player, dst: mob, skillId: DAMAGE_SKILL });

    // Past the global cooldown, the self buff.
    const gcdTicks = Math.ceil((content.balance.skills.gcd_s * 1000) / sim.tickMs);
    for (let i = 0; i < gcdTicks; i++) sim.step();
    sim.enqueue({
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: BUFF_SKILL, seq: 2 } satisfies UseSkillPayload,
    });
    const buffed = sim.step();
    expect(buffed.commands[0]?.result).toEqual({ ok: true });
    const applied = eventsOf(buffed.events, 'effects.applied');
    expect(applied.map((event) => event.payload)).toEqual([
      expect.objectContaining({ entity: player, skillId: BUFF_SKILL, kind: 'buff' }),
    ]);

    // R3: with an answer the same button is another skill of the files, under its old name.
    const lent = { entity: player, answer: 'go', rank: 1 } satisfies BranchLendPayload;
    sim.enqueue({ type: BRANCHES_COMMANDS.lend, actor: null, payload: lent });
    const cooldownS = content.skills[DAMAGE_SKILL]!.cooldown_s;
    for (let i = 0; i < Math.ceil((cooldownS * 1000) / sim.tickMs); i++) sim.step();
    sim.enqueue({
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: DAMAGE_SKILL, targetId: mob as EntityId, seq: 3 },
    });
    const answered = sim.step();
    expect(answered.commands[0]?.result).toEqual({ ok: true });
    expect(eventsOf(answered.events, 'skills.hit')[0]?.payload).toMatchObject({
      skillId: 'skill.test_volley_dusk',
    });
  });
});
