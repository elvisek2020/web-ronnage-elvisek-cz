/** Which creature is heard (docs/modules/client-creatures.md): a pack is no choir, the strong one goes first, nothing twice in a row. */
import { existsSync, readFileSync } from 'node:fs';
import {
  type ContentBundle,
  CREATURE_KINDS,
  type CreatureKindSounds,
  type CreatureSounds,
  CreatureSoundsSchema,
  creatureVoiceOf,
} from '@ronnage/content-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { type CreatureCall, CreatureVoices, type Speaker } from './creature-voices';
import type { FileSound, Point2 } from './types';

const files = (kind: string, moment: string) =>
  [1, 2, 3].map((n) => `creatures/${kind}_${moment}_${n}.m4a`);
const kindOf = (kind: string) => ({
  notice: files(kind, 'notice'),
  hurt: files(kind, 'hurt'),
  fall: files(kind, 'fall'),
  calm: files(kind, 'calm'),
  ...(kind === 'fox'
    ? {}
    : { strong_notice: files(kind, 'deep'), strong_fall: files(kind, 'end') }),
});
const moment = { volume: 0.7, chance: 1, kind_gap_ms: 380, again_s: 8, late_ms: 450 };
const SOUNDS: CreatureSounds = CreatureSoundsSchema.parse({
  rules: {
    ...{ ref_m: 5, max_m: 26, others_max_m: 16, others_volume: 0.5, load_m: 32 },
    ...{ max_voices: 3, others_voices: 2, strong_voices: 1, volume_by_scale: 0.25 },
    pitch: { by_scale: 0.5, strong_scale: 1.5, spread: 0.06, min: 0.6, max: 1.45 },
    notice: moment,
    hurt: { ...moment, volume: 0.5, kind_gap_ms: 500, again_s: 1.4, late_ms: 80 },
    fall: { ...moment, volume: 0.65, kind_gap_ms: 120, again_s: 0, late_ms: 260 },
    calm: { ...moment, volume: 0.3, late_ms: 80, radius_m: 14, every_s: [10, 28] },
  },
  kinds: Object.fromEntries(
    CREATURE_KINDS.map((kind): [string, CreatureKindSounds] => [kind, kindOf(kind)]),
  ),
});
const LASTS_MS = 800;
const HERE = { x: 0, z: 0 };

let heard: ({ readonly file: string; readonly at: Point2; readonly atMs: number } & FileSound)[];
let nowMs: number;
let voices: CreatureVoices;
let deaf: boolean;
beforeEach(() => {
  [heard, nowMs, deaf] = [[], 1000, false];
  let seed = 7;
  voices = new CreatureVoices({
    sounds: SOUNDS,
    loudest: 0.8,
    random: () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647,
    play(file, at, sound) {
      if (deaf) return null;
      heard.push({ file, at, atMs: nowMs, ...sound });
      return LASTS_MS;
    },
  });
});

const wolf = (id: number, over: Partial<Speaker> = {}): Speaker => ({
  ...{ id, kind: 'wolf', scale: 1, strong: false },
  ...over,
});
const wish = (call: CreatureCall, who: Speaker, { at = { x: 3, z: 0 }, own = true } = {}) =>
  voices.wish(call, who, at, own, nowMs);
const run = (ms: number) => {
  for (const until = nowMs + ms; nowMs < until; nowMs += 20) voices.step(nowMs, HERE);
};
const names = () => heard.map(({ file }) => file.slice(10, -6));

describe('voices of the creatures', () => {
  it('six wolves that turn at once are two growls one after the other, not six', () => {
    for (let id = 1; id <= 6; id += 1) wish('notice', wolf(id));
    run(2000);
    expect(names()).toEqual(['wolf_notice', 'wolf_notice']);
    expect(heard[1]!.atMs - heard[0]!.atMs).toBeGreaterThanOrEqual(380);
    expect(heard[0]!.file).not.toBe(heard[1]!.file);
  });

  it('never more than three at once, one more only for a strong one, and that one goes first', () => {
    const kinds = ['wolf', 'boar', 'fox', 'snake', 'deer'] as const;
    kinds.forEach((kind, id) => wish('notice', wolf(id, { kind })));
    run(20);
    expect(heard).toHaveLength(3);
    wish('notice', wolf(50, { kind: 'bull', scale: 1.7, strong: true }));
    run(20);
    expect(names().at(-1)).toBe('bull_deep');
    expect(heard).toHaveLength(4);

    voices.forget();
    nowMs += 10_000;
    heard.length = 0;
    wish('notice', wolf(1), { at: { x: 1, z: 0 } });
    wish('notice', wolf(2, { strong: true }), { at: { x: 20, z: 0 } });
    run(20);
    expect(names()[0]).toBe('wolf_deep');
  });

  it('the same clip is never heard twice in a row', () => {
    for (let id = 1; id <= 200; id += 1) {
      wish('fall', wolf(id));
      run(1000);
    }
    expect(heard).toHaveLength(200);
    heard.forEach(({ file }, i) => expect(file).not.toBe(heard[i - 1]?.file));
    expect(new Set(heard.map(({ file }) => file)).size).toBe(3);
  });

  it('small ones are higher and quieter, big ones deeper, and nobody is louder than a hit', () => {
    const one = (who: Speaker, call: CreatureCall = 'notice') => {
      nowMs += 10_000;
      wish(call, who);
      run(20);
      return heard.at(-1)!;
    };
    const [piglet, boar, big] = [0.75, 1, 1.2].map((scale, id) =>
      one(wolf(id, { kind: 'boar', scale })),
    );
    expect(piglet!.rate).toBeGreaterThan(boar!.rate);
    expect(boar!.rate).toBeGreaterThan(big!.rate * 0.99);
    expect(piglet!.volume).toBeLessThan(boar!.volume);
    // A strong one has deep clips of its own; without them the ordinary ones are only deeper.
    const lord = one(wolf(9, { scale: 1.8, strong: true }));
    expect(lord.file).toContain('wolf_deep');
    expect(lord.rate).toBeCloseTo((1.8 / 1.5) ** -0.5, 0);
    expect(one(wolf(10, { kind: 'fox', scale: 1.8, strong: true })).file).toContain('fox_notice');
    expect(one(wolf(11, { scale: 6, strong: true })).volume).toBe(0.8);
    for (const { rate } of heard) expect(rate).toBeGreaterThanOrEqual(0.6);
  });

  it('the fights of others are quiet and end sooner, and what is far away is not heard at all', () => {
    wish('hurt', wolf(1), { own: false });
    run(20);
    expect(heard[0]).toMatchObject({ volume: 0.25, maxM: 16 });
    nowMs += 5000;
    wish('hurt', wolf(2), { own: false, at: { x: 17, z: 0 } });
    wish('notice', wolf(3), { at: { x: 0, z: 27 } });
    run(500);
    expect(heard).toHaveLength(1);
    wish('hurt', wolf(2), { at: { x: 17, z: 0 } });
    run(20);
    expect(heard).toHaveLength(2);
  });

  it('the fights of others leave a place for the own one', () => {
    const kinds = ['wolf', 'boar', 'fox'] as const;
    kinds.forEach((kind, id) => wish('fall', wolf(id, { kind }), { own: false }));
    run(20);
    expect(heard).toHaveLength(2);
    wish('fall', wolf(9, { kind: 'snake' }));
    run(20);
    expect(names().at(-1)).toBe('snake_fall');
  });

  it('one throat has one voice, only the last one breaks into another; who is beaten says no more', () => {
    wish('notice', wolf(1));
    run(20);
    wish('hurt', wolf(1));
    run(200);
    expect(names()).toEqual(['wolf_notice']);
    wish('hurt', wolf(1));
    wish('fall', wolf(1));
    run(1500);
    expect(names()).toEqual(['wolf_notice', 'wolf_fall']);
  });

  it('nothing piles up while no frame is drawn, and what nobody could hear is not made up for', () => {
    for (let id = 1; id <= 500; id += 1) {
      wish('notice', wolf(id));
      nowMs += 100;
    }
    nowMs += 1000;
    run(1000);
    expect(heard).toEqual([]);
    deaf = true;
    wish('notice', wolf(1));
    run(100);
    deaf = false;
    run(500);
    expect(heard).toEqual([]);
    voices.step(nowMs, null);
  });

  it('a creature that turns again and again is heard once in a while, until it was out of sight', () => {
    const turn = () => {
      wish('notice', wolf(1));
      run(1000);
      return heard.length;
    };
    expect([turn(), turn(), turn()]).toEqual([1, 1, 1]);
    voices.gone(1);
    expect(turn()).toBe(2);
  });
});

const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
const content = existsSync(BUNDLE_URL)
  ? (JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as ContentBundle)
  : null;

/** Every creature of the real content (needs `pnpm content:build`). */
describe.skipIf(!content?.audio?.creatures)('the creatures of the content', () => {
  const sounds = content!.audio!.creatures!;
  const voiceOf = (id: string) => {
    const { appearance, rank } = content!.mobs[id]!;
    return creatureVoiceOf(sounds, { id, model: appearance.model, rare: rank === 'rare' });
  };
  /** How it turns against somebody, without the chance in the pitch. */
  const heardOf = (id: string) => {
    const played: ({ readonly file: string } & FileSound)[] = [];
    const one = new CreatureVoices({
      sounds,
      loudest: content!.audio!.sfx.hit.volume,
      random: () => 0.5,
      play: (file, _at, sound) => played.push({ file, ...sound }),
    });
    const { scale } = content!.mobs[id]!.appearance;
    one.wish('notice', { id: 1, scale, ...voiceOf(id)! }, HERE, true, 0);
    one.step(0, HERE);
    return played[0]!;
  };

  it('everybody sounds like its shape, but the people, who have words, and three who are silent', () => {
    const others = Object.entries(content!.mobs).filter(
      ([, { appearance }]) => appearance.model !== 'person',
    );
    const silent = others.filter(([id]) => !voiceOf(id)).map(([id]) => id);
    expect(silent).toEqual(['mob.dream_hlaska', 'mob.listener', 'mob.word_stone']);
    for (const [id, { appearance }] of others)
      if (!silent.includes(id)) expect(voiceOf(id)!.kind, id).toBe(appearance.model);
    for (const [id, { appearance }] of Object.entries(content!.mobs))
      if (appearance.model === 'person') expect(voiceOf(id), id).toBeNull();
  });

  it('the creatures of the tide: the crabs crack like beetles, deeper with the size of the house', () => {
    const tide = [
      'bucket_crab',
      'tenant_crab',
      'bucket_cousin',
      'landlord',
      'landlord_at_home',
      'salt_adder',
      'mud_toad',
      'bilge_rat',
      'dune_bull',
    ].map((name) => {
      const { file, rate } = heardOf(`mob.${name}`);
      return `${name}: ${file.slice(10, -6)} × ${rate.toFixed(2)}`;
    });
    expect(tide).toEqual([
      'bucket_crab: beetle_notice × 0.95',
      'tenant_crab: beetle_notice × 0.77',
      // Strong ones: their clips are deep already, for a creature of 1.5.
      'bucket_cousin: beetle_strong_notice × 0.97',
      'landlord: beetle_strong_notice × 0.61',
      'landlord_at_home: beetle_strong_notice × 0.66',
      'salt_adder: snake_notice × 0.86',
      'mud_toad: frog_notice × 0.82',
      'bilge_rat: critter_notice × 0.82',
      'dune_bull: bull_notice × 0.86',
    ]);
  });

  it('bigger is never higher, smaller never deeper, and nobody reaches the ends of the pitch when it turns', () => {
    const { max, min } = sounds.rules.pitch;
    const voiced = Object.keys(content!.mobs).filter((id) => voiceOf(id));
    const all = voiced.map((id) => {
      const { file, rate, volume } = heardOf(id);
      expect(volume, id).toBeLessThanOrEqual(content!.audio!.sfx.hit.volume);
      expect(rate, id).toBeGreaterThan(min);
      expect(rate, id).toBeLessThan(max);
      const of = file.slice(0, -6);
      return { id, of, rate, scale: content!.mobs[id]!.appearance.scale };
    });
    for (const one of all)
      for (const other of all)
        if (one.of === other.of && one.scale > other.scale)
          expect(one.rate, `${one.id}, ${other.id}`).toBeLessThan(other.rate);
  });
});
