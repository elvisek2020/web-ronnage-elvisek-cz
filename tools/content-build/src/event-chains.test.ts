/**
 * R2.3 (docs/modules/events.md, "Kontroly obsahu"): chains of events on the real map, every rule of `checkChains` with one broken
 * copy, and the references of quests and dialogues to them. The chain here is a stand-in: the places are those of the design.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CHAIN_LIMITS, eventGuideOf, questCatalogOf } from '@ronnage/content-schema';
import { EVENT_LIMITS } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

const REWARD =
  '{ min_share: 0.02, threshold_cap: 20, hold_s: 600, xp: 10, sp: 1, currency: 5, item_chance: 0 }';
/** Behind the chains of the content (`OWN`), so none of theirs is touched. */
const CHAIN = `
  - id: event.test_fire
    name_key: event.test_fire.name
    zone: zone.greenhollow
    start: smoke
    presence: { area: ash_waste, stay_s: 120 }
    min_level: 15
    pause_s: 5400
    contract_pause_s: 300
    resume: { announce_s: 60, max_age_s: 1800 }
    result_s: 20
    max_alive: 12
    scale: { per_fighter: 0.7, max_fighters: 5, radius_m: 60 }
    contribution: { heal_weight: 1, first_hit_points: 6, support_points: 8, object_points: 20 }
    failure_share: 0.4
    steps:
      smoke:
        kind: douse
        name_key: event.test_fire.name
        notice_key: event.test_fire.name
        place: { center: { x: 801, z: 655 }, radius: 20 }
        announce_s: 60
        duration_s: 360
        object:
          { id: test_fire, model: foreign_fire, points: [{ x: 801, z: 655 }, { x: 806, z: 660 }, { x: 796, z: 660 }], use_s: 3, use_radius_m: 3 }
        guards: { mobs: [{ mob: mob.ashen_whelp, count: 2 }], radius: 2 }
        relief: { after: 2, mobs: [{ mob: mob.ashen_whelp, count: 2 }] }
        on_success: { step: trail }
        on_failure: { step: store }
        reward: ${REWARD}
      trail:
        kind: hunt
        name_key: event.test_fire.name
        notice_key: event.test_fire.name
        place: { center: { x: 672, z: 656 }, radius: 20 }
        announce_s: 60
        duration_s: 480
        target: mob.ashen_packleader
        companions: [{ mob: mob.ashen_whelp, count: 2 }]
        spawn: { center: { x: 676, z: 661 }, radius: 3 }
        on_success: { aftermath: quiet }
        on_failure: {}
        reward: ${REWARD}
      store:
        kind: defend
        name_key: event.test_fire.name
        notice_key: event.test_fire.name
        place: { center: { x: 814, z: 742 }, radius: 25 }
        announce_s: 60
        duration_s: 360
        target: { x: 814, z: 742 }
        spawn: { center: { x: 801, z: 700 }, radius: 3 }
        waves:
          - { mobs: [{ mob: mob.ashen_whelp, count: 2 }] }
          - { mobs: [{ mob: mob.ashen_whelp, count: 3 }] }
        wave_gap_s: 10
        wave_interval_s: 90
        breach: { mobs: 3, radius_m: 6, hold_s: 20 }
        on_success: { step: trail }
        on_failure: { aftermath: smother }
        reward: ${REWARD}
    aftermaths:
      quiet:
        name_key: event.test_fire.name
        notice_key: event.test_fire.name
        duration_s: 2700
        look: calm
        places: [{ center: { x: 672, z: 656 }, radius: 40 }]
        respawn: { band: ash_people, keep_every: 2 }
      smother:
        name_key: event.test_fire.name
        notice_key: event.test_fire.name
        duration_s: 1800
        look: smoke
        places: [{ center: { x: 814, z: 742 }, radius: 60 }]
        patrols: [{ mobs: [{ mob: mob.ashen_whelp, count: 2 }], spawn: { center: { x: 801, z: 655 }, radius: 3 } }]
`;
/** Place of the stand-in among all chains. */
const OWN = 3;
const QUEST = `
quests:
  - id: quest.test_event
    category: side
    min_level: 15
    giver: npc.guard_hynek
    stages:
      - objectives: [{ id: a, kind: event, event: event.test_fire, step: trail, outcome: success }]
    rewards: { xp: 0, sp: 0, currency: 5 }
`;
const TEXTS = `
event.test_fire.name: Zkušební oheň
quest.test_event:
  name: Zkušební úkol
  summary: Shrnutí.
  offer: Nabídka.
  progress: Postup.
  complete: Hotovo.
  obj: { a: Pomoz u stopy }
`;

let dir = '';
let copies = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-chains-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

type Edit = readonly [from: string, to: string];
const edited = (text: string, edits: readonly Edit[]) =>
  edits.reduce((result, [from, to]) => {
    expect(result).toContain(from);
    return result.replace(from, () => to);
  }, text);

async function check({ chain = [], quest = [] }: { chain?: Edit[]; quest?: Edit[] } = {}) {
  const copy = join(dir, String(copies++));
  await cp(REAL_CONTENT, copy, { recursive: true, filter: (src) => !src.includes('/dist') });
  const events = await readFile(join(copy, 'events.yaml'), 'utf8');
  const all = events.replace(/\n+xp_boost:\n/, (next) => edited(CHAIN, chain) + next);
  expect(all).not.toBe(events);
  await writeFile(join(copy, 'events.yaml'), all);
  await writeFile(join(copy, 'quests/zz_test.yaml'), edited(QUEST, quest));
  await writeFile(join(copy, 'i18n/cs.zz_test.yaml'), TEXTS);
  return checkContent(copy);
}
const issues = async (edits: Parameters<typeof check>[0]) =>
  (await check(edits)).issues.map(({ path, message }) => `${path}: ${message}`);

describe('chains of events in the content', () => {
  it('has the same bounds as the wire', () => {
    expect(CHAIN_LIMITS.maxPoints).toBe(EVENT_LIMITS.maxPoints);
    expect(CHAIN_LIMITS.maxIdLength).toBe(EVENT_LIMITS.maxStepIdLength);
  });

  it('compiles into the bundle, the guide of the client and the places of its quest', async () => {
    const result = await check();
    if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 1));
    const { bundle } = result;
    expect(eventGuideOf(bundle.events).map(({ id, steps }) => [id, steps.length])).toEqual([
      ['event.foreign_fire', 3],
      ['event.high_water', 3], // P5
      ['event.fire_drill', 1],
      ['event.test_fire', 3],
    ]);
    expect(questCatalogOf(bundle)?.hints['quest.test_event']).toEqual({
      a: [{ shape: 'circle', zone: 'zone.greenhollow', x: 672, z: 656, radius: 20 }],
    });
  });

  it('checks references, ids and numbers', async () => {
    const found = await issues({
      chain: [
        ['id: event.test_fire', 'id: event.ashen_raid'],
        ['area: ash_waste', 'area: nowhere'],
        ['contract_pause_s: 300', 'contract_pause_s: 6000'],
        ['object_points: 20', 'object_points: 19'],
        ['id: test_fire,', 'id: cold_fire,'],
        [
          'mob: mob.ashen_whelp, count: 2 }], radius: 2',
          'mob: mob.ash_stoker, count: 5 }], radius: 2',
        ],
        ['after: 2', 'after: 3'],
        ['target: mob.ashen_packleader', 'target: mob.no_such_mob'],
        ['breach: { mobs: 3', 'breach: { mobs: 4'],
        ['band: ash_people', 'band: nobody'],
        ['duration_s: 1800', 'duration_s: 5401'],
      ],
    });
    const at = (path: string) => found.find((issue) => issue.startsWith(`chains.${OWN}.${path}: `));
    expect(at('id')).toContain('duplicate event id');
    expect(at('presence.area')).toContain('has no area "nowhere"');
    expect(at('contract_pause_s')).toContain('must not be longer than pause_s');
    expect(at('contribution.object_points')).toContain('at least reward.threshold_cap');
    expect(at('steps.smoke.guards.mobs.0.mob')).toContain('must not have a drop_table');
    expect(at('steps.smoke.guards.mobs')).toContain('15 at once, more than max_alive (12)');
    expect(at('steps.smoke.relief.after')).toContain('must be below the 3 points');
    expect(at('steps.trail.target')).toContain('unknown mobs reference "mob.no_such_mob"');
    expect(at('steps.store.breach.mobs')).toContain('more than any wave');
    expect(at('aftermaths.quiet.respawn.band')).toContain('"nobody"');
    expect(at('aftermaths.smother.duration_s')).toContain('lasts longer than pause_s');
    // The quest asks for a chain that is not there any more.
    expect(found).toContain(
      'quests.0.stages.0.objectives.0.event: unknown event "event.test_fire"',
    );
  });

  it('checks the ground: the hearth of the camp, a march that is too long', async () => {
    const found = await issues({
      chain: [
        ['points: [{ x: 801, z: 655 }', 'points: [{ x: 672, z: 656 }'],
        ['spawn: { center: { x: 801, z: 700 }', 'spawn: { center: { x: 801, z: 655 }'],
      ],
    });
    expect(
      found.some((issue) => /steps\.smoke\.object\.points\.0: .*not walkable/.test(issue)),
    ).toBe(true);
    expect(found.some((issue) => /steps\.store\.target: .*max_target_distance_m/.test(issue))).toBe(
      true,
    );
  });

  it('the main story never waits for an event, and a step must exist', async () => {
    expect(await issues({ quest: [['step: trail', 'step: fog']] })).toEqual([
      'quests.0.stages.0.objectives.0.step: "event.test_fire" has no step "fog"',
    ]);
    const found = await issues({
      quest: [['category: side', 'category: main\n    chapter: who_fed_the_fire']],
    });
    expect(found).toContain(
      'quests.0.stages.0.objectives.0.kind: the main line must not wait for an event',
    );
  });
});
