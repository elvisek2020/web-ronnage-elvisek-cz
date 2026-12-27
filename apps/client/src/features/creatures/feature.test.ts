import type { CreatureSounds } from '@ronnage/content-schema';
import type { CombatEventMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileSound, Point2 } from '../../audio/types';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import type { MobSnapshot, PlayerSnapshot } from '../../net';
import { creaturesFeature } from './feature';

const manifest = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock('../../audio', () => ({ bakedAudioManifest: () => manifest.value }));

const moment = { volume: 0.5, chance: 1, kind_gap_ms: 0, again_s: 0, late_ms: 100 };
const two = (what: string) => [1, 2].map((n) => `creatures/${what}_${n}.m4a`);
const kind = (name: string) => ({
  ...{ notice: two(`${name}_notice`), hurt: two(`${name}_hurt`) },
  ...{ fall: two(`${name}_fall`), calm: two(`${name}_calm`) },
});
const SOUNDS = {
  rules: {
    ...{ ref_m: 5, max_m: 26, others_max_m: 16, others_volume: 0.5, load_m: 32 },
    ...{ max_voices: 8, others_voices: 8, strong_voices: 1, volume_by_scale: 0 },
    pitch: { by_scale: 0, strong_scale: 1.5, spread: 0, min: 0.6, max: 1.45 },
    ...{ notice: moment, hurt: moment, fall: moment },
    calm: { ...moment, volume: 0.25, radius_m: 14, every_s: [5, 5] },
  },
  strong: ['mob.packleader'],
  silent: ['mob.dream'],
  kinds: {
    wolf: { ...kind('wolf'), strong_notice: two('wolf_deep'), strong_fall: two('wolf_end') },
    frog: kind('frog'),
  },
} as unknown as CreatureSounds;

const SELF = 1;
let nowMs: number;
let told: string[];
let part: ClientFeaturePart;
let mobs: Map<number, MobSnapshot>;
let me: { id: number; dead: boolean; fighting: boolean };
let sound: { on: boolean; speaking: boolean; saveBattery: boolean };

beforeEach(() => {
  [nowMs, told] = [1000, []];
  mobs = new Map<number, MobSnapshot>();
  me = { id: SELF, dead: false, fighting: false };
  sound = { on: true, speaking: false, saveBattery: false };
  manifest.value = {
    rules: { late_load_s: 6 },
    sfx: { hit: { volume: 0.8 } },
    creatures: SOUNDS,
  };
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  part = begin();
});
afterEach(() => void vi.restoreAllMocks());

const begin = () =>
  creaturesFeature.create({
    around: { mob: (id: number) => mobs.get(id) ?? null },
    audio: {
      get speaking() {
        return sound.speaking;
      },
      loadFiles(files: readonly string[]) {
        if (sound.on) told.push(`load ${files.length} ${files[0]!.slice(10, -4)}`);
        return sound.on;
      },
      fileAt(file: string, _at: Point2, { volume }: FileSound) {
        if (sound.on) told.push(`${file.slice(10, -6)} ${volume}`);
        return sound.on ? 100 : null;
      },
    },
    me: Object.assign(me, { pose: () => ({ x: 0, z: 0, heading: 0 }) }),
    settings: { get: () => ({ graphics: { quality: 'high', saveBattery: sound.saveBattery } }) },
  } as unknown as WorldContext);

const mob = (id: number, over: Partial<MobSnapshot> = {}) => {
  const body = {
    ...{ id, templateId: 'mob.grey_wolf', model: 'wolf', scale: 1, x: 6, z: 0 },
    ...{ dead: false, rare: false, targetId: 0 },
    ...mobs.get(id),
    ...over,
  } as MobSnapshot;
  mobs.set(id, body);
  part.bodyChanged!(body);
};
const wait = (ms: number) => {
  for (const until = nowMs + ms; nowMs < until;) part.frame!((nowMs += 50));
  return told.splice(0);
};
const blow = (over: Partial<CombatEventMessage>) => {
  const event = { src: SELF, dst: 7, dmg: 5, crit: false, miss: false, killed: false, ...over };
  void part.hears!.combat_events!({ tick: 1, events: [event] });
  return wait(150);
};

it('it turns against somebody, is hit and falls: louder when it is about the own character', () => {
  mob(7);
  mob(7, { targetId: SELF });
  expect(wait(150)).toEqual(['wolf_notice 0.5']);
  expect(blow({})).toEqual(['wolf_hurt 0.5']);
  expect(blow({ killed: true })).toEqual(['wolf_fall 0.5']);

  mob(8);
  mob(8, { targetId: 2 });
  expect(wait(150)).toEqual(['wolf_notice 0.25']);
  expect(blow({ src: 2, dst: 8 })).toEqual(['wolf_hurt 0.25']);
  // A companion strikes the one that fights the own character.
  expect(blow({ src: 2, dst: 7 })).toEqual(['wolf_hurt 0.5']);
});

it('no voice: a miss, a heal, a wound that goes on, a person, somebody never seen, one met in the middle of a fight', () => {
  mob(7);
  for (const over of [{ miss: true, dmg: 0 }, { heal: true }, { periodic: true }, { dst: 99 }])
    expect(blow(over)).toEqual([]);
  mob(9, { model: 'person', targetId: 0 });
  mob(9, { targetId: SELF });
  mob(10, { targetId: SELF });
  part.bodyChanged!({ id: 2, name: 'Bot' } as unknown as PlayerSnapshot);
  expect(wait(200)).toEqual([]);
  expect(blow({ dst: 9, killed: true })).toEqual([]);
});

it('whoever is silent by name is neither fetched nor heard, whatever its shape', () => {
  mob(7, { templateId: 'mob.dream' });
  expect(wait(12_000)).toEqual([]);
  mob(7, { targetId: SELF });
  expect(blow({})).toEqual([]);
  expect(blow({ killed: true })).toEqual([]);
});

it('a strong one has a voice of its own, by its rank or by name', () => {
  mob(7, { rare: true });
  mob(8, { templateId: 'mob.packleader' });
  mob(7, { targetId: SELF });
  mob(8, { targetId: SELF });
  expect(wait(150)).toEqual(['wolf_deep 0.5', 'wolf_deep 0.5']);
});

it('the voices of a kind are fetched once, some seconds after the entry, when one of it is near; never with the sound off', () => {
  mob(7, { targetId: SELF });
  mob(8, { model: 'frog', x: 60, targetId: SELF });
  expect(wait(5900)).toEqual([]);
  sound.on = false;
  expect(wait(3000)).toEqual([]);
  sound.on = true;
  expect(wait(3000)).toEqual(['load 12 wolf_notice_1']);
  mob(8, { x: 30 });
  expect(wait(3000)).toEqual(['load 8 frog_notice_1']);
  expect(wait(3000)).toEqual([]);
});

it('at peace one of those nearby is heard now and then, but not in a fight, in a talk, or while the battery is saved', () => {
  mob(7);
  mob(8, { x: 20 });
  const calm = () => wait(12_000).filter((line) => line.startsWith('wolf'));
  expect(calm()).toEqual(['wolf_calm 0.25', 'wolf_calm 0.25']);
  for (const [on, off] of [
    [() => (me.fighting = true), () => (me.fighting = false)],
    [() => (me.dead = true), () => (me.dead = false)],
    [() => (sound.speaking = true), () => (sound.speaking = false)],
    [() => (sound.saveBattery = true), () => (sound.saveBattery = false)],
    [() => mob(7, { x: 15 }), () => mob(7, { x: 5 })],
    [() => mob(7, { dead: true }), () => mob(7, { dead: false })],
  ]) {
    on!();
    expect(calm()).toEqual([]);
    off!();
  }
  expect(calm()).toHaveLength(2);
});

it('gone is gone; without voices in the build it does nothing', () => {
  mob(7);
  part.bodyGone!(7);
  mobs.delete(7);
  expect(blow({})).toEqual([]);
  mob(7, { targetId: SELF });
  expect(wait(150)).toEqual([]);
  part.roomChanged!(false);
  mob(7, { targetId: 0 });
  mob(7, { targetId: SELF });
  part.dispose!();
  expect(wait(150)).toEqual([]);
  manifest.value = null;
  expect(begin()).toEqual({});
});
