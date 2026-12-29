import type { CombatEventMessage } from '@ronnage/protocol';
import { Color, Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { qualityProfile } from '../../settings/quality';
import { ActionEffects, justBegan, type ActionWorld } from './action-effects';
import { looksFixture, person } from './fx-fixture';
import type { ReadyLook } from './looks';
import { throwThing } from './pebble';

const ME = 1;
const FRIEND = 2;
const WOLF = 100;
const FAR_WOLF = 101;
const MAGE = 3;
/** Creatures that are people: one with a weapon, one with spells, one that has just been beaten. */
const STOKER = 110;
const BRANDER = 111;
const RUNNER = 112;

/** Every look has its own name here, so the test reads what was played. */
const named = (() => {
  const { looks, moments, families } = looksFixture();
  const layer = [{ as: 'mark', draw: 'flash', radius_m: 1 }];
  const own = (names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, { palette: 'one', layers: layer }]));
  return looksFixture({
    looks: {
      ...looks,
      ...own([...Object.keys(moments), 'arc_hit', 'arc_fly', 'arc_cast', 'arc_heal', 'arc_tick']),
      ...own(['chain_fly', 'chain_hop', 'smother_gain']),
      ...own(['wound_hop', 'throw_hop', 'light_tick', 'bolt_hop', 'bolt_small', 'dazed', 'breaks']),
      ...own(['ward_gain', 'ward_aura', 'phys_release', 'phys_hit', 'stomp_land', 'stomp_hit']),
    },
    moments: Object.fromEntries(Object.keys(moments).map((name) => [name, name])),
    families: {
      ...families,
      physical: { release: 'phys_release', hit: 'phys_hit' },
      arcane: {
        cast: 'arc_cast',
        fly: 'arc_fly',
        hit: 'arc_hit',
        heal: 'arc_heal',
        tick: 'arc_tick',
      },
    },
    pebble: { fly: 'arc_fly', hit: 'arc_hit' },
    food: { bun: { fly: 'arc_fly', hit: 'arc_heal' }, loaf: { fly: 'arc_fly', hit: 'arc_heal' } },
    skills: {
      'skill.ward': { gain: 'ward_gain', aura: 'ward_aura' },
      'skill.stomp': { land: 'stomp_land', hit: 'stomp_hit' },
      'skill.chain': { fly: 'chain_fly', hop: 'chain_hop' },
      'skill.smother': { gain: 'smother_gain' },
      'skill.wound': { hop: 'wound_hop' },
      'skill.blow': { hop: 'throw_hop' },
      'skill.light': { tick: 'light_tick', gain: 'smother_gain' },
      'skill.lend': { land: 'breaks', gain: 'ward_gain', aura: 'ward_aura' },
      'skill.lightning': { hop: 'bolt_hop', tick: 'bolt_small' },
    },
  });
})();

const blow = (over: Partial<CombatEventMessage>): CombatEventMessage => ({
  src: ME,
  dst: WOLF,
  dmg: 5,
  crit: false,
  miss: false,
  killed: false,
  ...over,
});

let nowMs = 0;
let effects: ActionEffects;
let scene: Scene;
let log: string[];
let headings: (number | undefined)[];

beforeEach(() => {
  nowMs = 1000;
  log = [];
  headings = [];
  const world: ActionWorld = {
    bodyOf: (id) =>
      ({
        [ME]: person(),
        [FRIEND]: person(3),
        [MAGE]: person(-1),
        [WOLF]: person(2),
        [FAR_WOLF]: person(9),
        [STOKER]: { ...person(2), fightsWith: 'weapon' as const },
        [BRANDER]: { ...person(2), fightsWith: 'spells' as const },
        [RUNNER]: { ...person(2), smoke: { dx: 5, dz: 0, afterS: 1.5 } },
      })[id] ?? null,
    heightAt: () => 0,
    headingOf: () => 0,
    isCreature: (id) => id >= WOLF,
    shoots: (id) => id === MAGE,
    familyOf: (skillId) => (skillId === 'skill.blow' ? 'physical' : 'arcane'),
    castOf: () => ({ skillId: 'skill.spark', castMs: 1500 }),
    playerNear: (x) => (x < 5 ? person() : null),
  };
  effects = new ActionEffects((scene = new Scene()), named, world, { now: () => nowMs });
  effects.setQuality(qualityProfile('medium'));
  const { stage } = effects;
  const say = (verb: string, look: ReadyLook | null, delayS = 0) => {
    if (look) log.push(`${verb} ${look.id}${delayS > 0 ? ` +${Math.round(delayS * 1000)}` : ''}`);
  };
  const play = stage.play.bind(stage);
  const fly = stage.fly.bind(stage);
  const begin = stage.begin.bind(stage);
  const end = stage.end.bind(stage);
  vi.spyOn(stage, 'play').mockImplementation((look, body, at, options) => {
    say('play', look, options?.delayS);
    headings.push(options?.heading);
    play(look, body, at, options);
  });
  vi.spyOn(stage, 'fly').mockImplementation((look, ...rest) => {
    say('fly', look);
    return fly(look, ...rest);
  });
  vi.spyOn(stage, 'begin').mockImplementation((key, look, ...rest) => {
    if (!stage.has(key)) say(`begin ${key}`, look);
    begin(key, look, ...rest);
  });
  vi.spyOn(stage, 'end').mockImplementation((key, at) => {
    if (stage.has(key)) log.push(`end ${key}`);
    end(key, at);
  });
});

afterEach(() => effects.dispose());

/** As the app tells one `combat_events`. */
function told(...events: CombatEventMessage[]): string[] {
  effects.strikes(events);
  for (const event of events) {
    if (event.heal !== true && event.periodic !== true)
      effects.swing(event.src, event.dst, event.miss);
    if (event.skill !== undefined && !event.miss && event.periodic !== true)
      effects.impact(event.dst, event.skill === 'skill.blow' ? 'physical' : 'arcane');
  }
  return log.splice(0);
}

describe('the rules behind the buttons (P6)', () => {
  it('a wound that goes on runs from the place of the fallen one, beside its tick', () => {
    const first = blow({ dst: FAR_WOLF, skill: 'skill.wound', periodic: true });
    expect(told({ ...first, passedFrom: { x: 2, z: 0 } } as CombatEventMessage)).toEqual([
      'fly wound_hop',
      'play arc_tick',
    ]);
    expect(told(first)).toEqual(['play arc_tick']);
  });

  it('what is thrown by hand goes on to the second one and comes back, a spell does not', () => {
    const lines = told(blow({ skill: 'skill.blow' }), blow({ dst: FAR_WOLF, skill: 'skill.blow' }));
    expect(lines.filter((line) => line.startsWith('fly'))).toEqual([
      'fly throw_hop',
      'fly throw_hop',
    ]);
    expect(told(blow({ skill: 'skill.blow' })).some((line) => line.startsWith('fly'))).toBe(false);
  });

  it('the jumps of a bolt are smaller than the bolt', () => {
    const lines = told(
      blow({ skill: 'skill.lightning' }),
      blow({ dst: FAR_WOLF, skill: 'skill.lightning' }),
    );
    expect(lines.map((line) => line.replace(/ \+.*/u, ''))).toEqual([
      ...['fly arc_fly', 'play arc_hit', 'fly bolt_hop', 'play bolt_small'],
    ]);
  });

  it('a ring of light goes along under whoever is lit, as long as the list says so or until the next strike', () => {
    const lit = { skillId: 'skill.light', kind: 'buff', lit: true, totalMs: 12_000 } as const;
    effects.effects({ entity: ME, list: [{ ...lit, remainingMs: 12_000 }] });
    // Told again with every strike: it does not begin again, and it is no new effect.
    nowMs += 2000;
    effects.effects({ entity: ME, list: [{ ...lit, remainingMs: 12_000 }] });
    expect(log.splice(0)).toEqual(['begin lit:1 light_tick']);
    effects.effects({ entity: ME, list: [] });
    expect(log.splice(0)).toEqual(['end lit:1']);

    const heal = { ...blow({ dst: FRIEND, skill: 'skill.light', heal: true }), litMs: 2200 };
    told(heal);
    nowMs += 2000;
    expect(told(heal)).not.toContain('begin lit:2 light_tick');
    effects.update((nowMs += 2100), false);
    expect(log.splice(0)).toEqual([]);
    effects.update((nowMs += 200), false);
    expect(log.splice(0)).toEqual(['end lit:2']);
    told(heal);
    effects.forget(FRIEND);
    expect(effects.stage.counts.lasting).toBe(0);
  });

  it('a light that breaks flashes round whoever wore it, and who broke it is dazed, not shielded', () => {
    const broken = { ...blow({ src: WOLF, dst: ME, absorbed: 3 }), breaks: 'skill.lend' };
    expect(told(broken)).toContain('play breaks +100');
    const stagger = { skillId: 'skill.lend', kind: 'debuff', stagger: true } as const;
    const list = [{ ...stagger, dazed: true as const, remainingMs: 1500, totalMs: 1500 }];
    effects.effects({ entity: WOLF, list });
    expect(log.splice(0)).toEqual(['begin aura:100:skill.lend dazed']);
  });

  it('a buff that begins again while it lasts shines up again (Ještě jeden)', () => {
    const ward = { skillId: 'skill.ward', kind: 'buff' as const, totalMs: 8000 };
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 8000 }] });
    log.length = 0;
    nowMs += 4000;
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 8000 }] });
    expect(log).toEqual(['play ward_gain']);
  });
});

describe('ActionEffects', () => {
  it('a weapon swings, claws tear, a mage lets a bolt fly; a miss leaves no mark', () => {
    expect(told(blow({}))).toEqual(['play strike', 'play hit +100']);
    expect(told(blow({ crit: true }))).toEqual(['play strike', 'play crit +100']);
    expect(told(blow({ miss: true }))).toEqual(['play strike']);
    expect(told(blow({ src: WOLF, dst: ME }))).toEqual(['play claws', 'play hit +100']);
    expect(told(blow({ src: WOLF, dst: ME, miss: true }))).toEqual([]);
    expect(told(blow({ src: MAGE, dst: FAR_WOLF }))).toEqual(['fly bolt', 'play bolt_hit +250']);
    expect(told(blow({ src: MAGE, dst: FAR_WOLF, miss: true }))).toEqual(['fly bolt']);
  });

  it('distance changes nobody: a mage at arm’s length shoots, a weapon that lags behind a runner swings', () => {
    expect(told(blow({ src: MAGE, dst: ME, crit: true }))).toEqual([
      'fly bolt',
      'play bolt_hit +100',
      'play crit +100',
    ]);
    expect(told(blow({ dst: FAR_WOLF }))).toEqual(['play strike', 'play hit +100']);
    expect(told(blow({ src: FAR_WOLF, dst: ME }))).toEqual(['play claws', 'play hit +100']);
  });

  it('a blow and a skill of one tick are told apart', () => {
    expect(told(blow({ crit: true }), blow({ skill: 'skill.blow' }))).toEqual([
      'play strike',
      'play crit +100',
      'play phys_release',
      'play phys_hit +100',
    ]);
  });

  it('one swing that hits three is one swing, through the middle of them (R2.1)', () => {
    const sweep = [WOLF, FAR_WOLF, FRIEND].map((dst) => blow({ dst, skill: 'skill.blow' }));
    expect(told(...sweep).filter((line) => line.includes('release'))).toHaveLength(1);
    expect(headings[0]).toBeCloseTo(Math.PI / 2);
  });

  it('a mark strikes out of the ground: at its place, and nobody swings (R2.1)', () => {
    effects.atPlace('skill.stomp', 4, 4, 1);
    expect(log.splice(0)).toEqual(['play stomp_land']);
    const struck = blow({ src: WOLF, dst: ME, skill: 'skill.stomp', mark: true });
    expect(told(struck)).toEqual(['play stomp_hit']);
    // A skill without a look of its own there shows nothing.
    effects.atPlace('skill.ward', 4, 4);
    expect(log).toEqual([]);
  });

  it('a shield shines where it took something, whoever carries it (R2.1)', () => {
    expect(told(blow({ src: WOLF, dst: ME, absorbed: 3 }))).toEqual([
      'play absorbed +100',
      'play claws',
      'play hit +100',
    ]);
    expect(told(blow({ dst: FRIEND, absorbed: 9, dmg: 0, hazard: 'ember' }))[0]).toBe(
      'play absorbed',
    );
  });

  it('a skill lands when its bolt is there', () => {
    expect(told(blow({ dst: FAR_WOLF, skill: 'skill.spark' }))).toEqual([
      'fly arc_fly',
      'play arc_hit +225',
    ]);
    // Beside the target it is short, never skipped.
    expect(told(blow({ skill: 'skill.spark' }))).toEqual(['fly arc_fly', 'play arc_hit +100']);
  });

  it('two blows of one message keep their own targets and strength', () => {
    expect(
      told(
        blow({ skill: 'skill.spark', crit: true }),
        blow({ src: WOLF, dst: ME }),
        blow({ src: FRIEND, dst: WOLF, skill: 'skill.spark' }),
      ),
    ).toEqual([
      'fly arc_fly',
      'play arc_hit +100',
      'play crit +100',
      'play claws',
      'play hit +100',
      'fly arc_fly',
      'play arc_hit +100',
    ]);
  });

  it('healing and poison have looks of their own', () => {
    expect(told(blow({ dst: FRIEND, skill: 'skill.mend', heal: true }))).toEqual([
      'fly arc_fly',
      'play arc_heal +100',
    ]);
    expect(told(blow({ dst: ME, skill: 'skill.mend', heal: true, periodic: true }))).toEqual([
      'play arc_tick',
    ]);
  });

  it('nobody in sight, nothing to draw; a blow from out of sight leaves only its mark', () => {
    expect(told(blow({ src: 555 }))).toEqual(['play hit']);
    expect(told(blow({ dst: 555, skill: 'skill.spark' }))).toEqual([]);
  });

  it('a cast lasts from its beginning to its end', () => {
    effects.cast(ME, 'arcane');
    effects.cast(ME, 'arcane');
    effects.cast(ME, null);
    expect(log).toEqual(['begin cast:1 arc_cast', 'end cast:1']);
  });

  it('an effect shines up once when it begins and keeps a quiet sign until it is gone', () => {
    const ward = { skillId: 'skill.ward', kind: 'buff' as const, totalMs: 30_000 };
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 30_000 }] });
    expect(log.splice(0)).toEqual(['play ward_gain', 'begin aura:1:skill.ward ward_aura']);
    // The list comes again because something else changed.
    nowMs += 200;
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 29_800 }] });
    nowMs += 5000;
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 24_800 }] });
    expect(log).toEqual([]);
    // Cast again.
    effects.effects({ entity: ME, list: [{ ...ward, remainingMs: 30_000 }] });
    effects.effects({ entity: ME, list: [] });
    expect(log).toEqual(['play ward_gain', 'end aura:1:skill.ward']);
  });

  it('a target that has worn an effect for long does not light up when it is chosen', () => {
    expect(justBegan({ remainingMs: 5000, totalMs: 30_000 })).toBe(false);
    expect(justBegan({ remainingMs: 29_900, totalMs: 30_000 })).toBe(true);
  });

  it('the level a quest brought plays after the celebration, any other at once', () => {
    effects.levelUp(ME);
    effects.questDone(ME);
    expect(log.splice(0)).toEqual(['play quest_done', 'play quest_done_second +180']);
    nowMs += 1000;
    effects.update(nowMs, false);
    expect(log).toEqual([]);
    nowMs += 200;
    effects.update(nowMs, false);
    expect(log.splice(0)).toEqual(['play level_up']);
    nowMs += 10_000;
    effects.levelUp(FRIEND);
    nowMs += 250;
    effects.update(nowMs, false);
    expect(log).toEqual(['play level_up']);
  });

  it('an arrival waits until the world is seen, a revival is not an arrival as well', () => {
    effects.arrived(ME, true);
    effects.arrived(ME, false);
    effects.update(nowMs, true);
    expect(log).toEqual([]);
    effects.update((nowMs += 900), false);
    effects.update((nowMs += 16), false);
    expect(log.splice(0)).toEqual(['play revive']);
    // The veil stood too long: nobody knows any more what it belongs to.
    effects.arrived(ME, false);
    effects.update((nowMs += 10_000), false);
    expect(log).toEqual([]);
  });

  it('a call of a stone lights both, the traveller and the stone', () => {
    effects.travelling(ME, 4000, { x: 1, z: 1 });
    effects.travelling(ME, null, null);
    expect(log).toEqual([
      'begin travel travel',
      'begin travel:stone travel_stone',
      'end travel:stone',
      'end travel',
    ]);
  });

  it('only a drop that fell just now shines up; whoever takes one gets its light', () => {
    const color = new Color('#ff00ff');
    effects.dropped(2, 0, color);
    effects.died(WOLF, true);
    effects.dropped(2, 1, color);
    expect(log.splice(0)).toEqual(['play mob_death', 'play drop']);
    effects.taken(2, 1, color);
    // It vanished on its own, nobody stands there.
    effects.taken(20, 1, color);
    expect(log[0]).toBe('fly pickup');
    expect(log).toHaveLength(2);
  });

  it('nothing goes on around the dead', () => {
    effects.cast(WOLF, 'arcane');
    effects.rooted(WOLF, true);
    effects.died(WOLF, true);
    expect(effects.stage.counts.lasting).toBe(0);
  });

  it('who leaves the view takes everything along', () => {
    effects.cast(WOLF, 'arcane');
    effects.rooted(WOLF, true);
    effects.effects({
      entity: WOLF,
      list: [{ skillId: 'skill.ward', kind: 'buff', remainingMs: 9, totalMs: 9000 }],
    });
    effects.forget(WOLF);
    expect(effects.stage.counts.lasting).toBe(0);
  });
});

describe('creatures that are people, and the last skills (R2.2)', () => {
  it('they swing a weapon or throw embers, they have no claws', () => {
    expect(told(blow({ src: STOKER, dst: ME }))).toEqual(['play strike', 'play hit +100']);
    expect(told(blow({ src: BRANDER, dst: ME }))).toEqual([
      'fly foe_bolt',
      'play foe_bolt_hit +100',
    ]);
  });

  it('whoever runs off leaves smoke where it is gone, whoever falls lies there', () => {
    effects.died(RUNNER, true);
    effects.died(WOLF, true);
    expect(log.splice(0)).toEqual(['play smoke_out +1500', 'play mob_death']);
  });

  it('a spark goes on from body to body, each one after the one before', () => {
    const jumps = [WOLF, FRIEND, ME].map((dst) =>
      blow({ src: MAGE, dst, skill: 'skill.chain', crit: false }),
    );
    expect(told(...jumps)).toEqual([
      'fly chain_fly',
      'play arc_hit +100',
      'fly chain_hop',
      'play arc_hit +200',
      'fly chain_hop',
      'play arc_hit +300',
    ]);
  });

  it('a wound that strikes nobody shows how it begins, once; every other one came with its blow', () => {
    const list = (remainingMs: number) =>
      (['skill.smother', 'skill.other'] as const).map((skillId) => ({
        skillId,
        kind: 'dot' as const,
        remainingMs,
        totalMs: 6000,
      }));
    effects.effects({ entity: ME, list: list(6000) });
    effects.effects({ entity: ME, list: list(5900) });
    expect(log.splice(0)).toEqual(['play smother_gain']);
  });
});

it('what the companion throws lands when it says so: bread is caught later than a pebble (K1)', () => {
  expect(throwThing(scene, person(-3), ME, 'bun')).toBeCloseTo(0.45);
  expect(log.splice(0)).toEqual(['fly arc_fly', 'play arc_heal +450']);
  expect(throwThing(scene, person(-3), WOLF, 'pebble')).toBeCloseTo(0.3);
  expect(log.splice(0)).toEqual(['fly arc_fly', 'play arc_hit +300']);
  expect(throwThing(scene, person(-3), 999, 'loaf')).toBe(0);
  effects.dispose();
  expect([throwThing(scene, person(-3), ME, 'bun'), log]).toEqual([0, []]);
});
