import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ContentBundleSchema,
  LAMP_LIMITS,
  type ContentBundle,
  type EventsContent,
  type Zone,
} from '@ronnage/content-schema';
import { LAMP_WIRE_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { checkShoals } from './shoals';
import type { YamlFile } from './yaml-file';

/** The real content: everything below breaks one thing in it (`content/dist`, `pnpm content:build` first). */
const bundle: ContentBundle = ContentBundleSchema.parse(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url)),
      'utf8',
    ),
  ),
);
const ZONE = 'zone.greenhollow';
const zone = bundle.zones[ZONE]!;
const source: YamlFile = { file: 'zones/greenhollow.yaml', data: null, lineOf: () => undefined };
const loaded = <T>(value: T) => ({ value, source });

function problems({
  own = {},
  events = bundle.events,
}: { own?: Partial<Zone>; events?: EventsContent | undefined } = {}) {
  return checkShoals({
    zones: new Map([[ZONE, loaded({ ...zone, ...own })]]),
    maps: new Map(Object.entries(bundle.maps)),
    mobs: new Map(Object.entries(bundle.mobs).map(([id, mob]) => [id, loaded(mob)])),
    balance: bundle.balance,
    quests: bundle.quests,
    events: events && loaded(events),
    catalogs: [{ catalog: bundle.i18n.cs, file: 'cs.yaml' }],
  }).map(({ message }) => message);
}
const chainWith = (change: object): EventsContent => ({
  ...bundle.events!,
  chains: bundle.events!.chains!.map((chain) =>
    chain.id === 'event.high_water' ? { ...chain, ...change } : chain,
  ),
});

it('keeps the limits of the lamps in step with the wire', () => {
  expect(LAMP_LIMITS).toEqual(LAMP_WIRE_LIMITS);
});

describe('what comes and goes with the sea (P2 to P5)', () => {
  it('accepts the real shoals', () => {
    expect(problems()).toEqual([]);
  });

  it('wants a sea for whatever waits for one', () => {
    const { tide: _tide, ...dry } = zone;
    const found = problems({ own: { ...dry, tide: undefined } });
    expect(found.filter((message) => message === 'the zone has no tide')).toHaveLength(4);
    expect(found).toContain('object "pearl_oyster" point 0: high water never stands over it');
  });

  it('knows the quests, the creatures and the ground behind lights, lamps and people', () => {
    const [light] = zone.tide!.lights!;
    const [lamp] = zone.lamps!;
    const stray = {
      ...light!,
      id: 'nobody',
      quest: 'quest.nobody' as never,
      at: { x: 5, z: 1700 },
    };
    expect(problems({ own: { tide: { ...zone.tide!, lights: [stray] } } })).toEqual([
      '(5, 1700) is not walkable or not reachable',
      'unknown quest reference "quest.nobody"',
      'i18n key "light.nobody.name" is missing in cs.yaml',
    ]);
    const wrong = { mob: 'mob.landlord' as never, skill: 'skill.word_wave' as never };
    expect(problems({ own: { lamps: [{ ...lamp!, id: 'pearl_oyster', quiets: wrong }] } })).toEqual(
      [
        'duplicate object id "pearl_oyster"',
        '"mob.landlord" does not have the skill "skill.word_wave"',
      ],
    );
    const early = zone.npcs.map<Zone['npcs'][number]>((row) =>
      row.when?.quest_done ? { ...row, when: { quest_done: 'quest.one_word' } } : row,
    );
    expect(problems({ own: { npcs: early } })[0]).toContain('would stand twice');
  });

  it('wants a window somebody can meet and an end inside its part of the tide', () => {
    const window = { phase: 'ebb', from_s: 700, to_s: 800 };
    expect(problems({ events: chainWith({ start_tide: window }) })).toEqual(['ebb lasts 750 s']);
    const { steps } = bundle.events!.chains!.find(({ id }) => id === 'event.high_water')!;
    const until = { phase: 'rising', after_s: 150 };
    const late = {
      ...steps,
      stranded: { ...steps.stranded, until },
      lamps: { ...steps.lamps, until },
    };
    expect(problems({ events: chainWith({ steps: late }) })).toEqual([
      'rising lasts 150 s',
      'fires and lamps do not end with the sea',
      'rising lasts 150 s',
    ]);
  });
});
