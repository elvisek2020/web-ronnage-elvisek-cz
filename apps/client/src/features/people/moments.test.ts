/** Words that have their moment beside a fight: it gave the character up, it beat it, its fire was put out; and those of creatures that are no people. */
import type { MobPerson, MobTenant } from '@ronnage/content-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EncounterStore } from '../../encounters/encounter-store';
import { encounterState } from '../../encounters/summit-fixture';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { Signal } from '../../host/signal';
import type { MobSnapshot } from '../../net';
import { ENCOUNTERS } from '../encounters/public';
import { EVENT_WORK } from '../event-chains/public';
import { FIGHTS } from '../fights/public';
import { SEEN } from '../seen/public';
import { peopleFeature } from './feature';

const ME = 7;
const word = (of: string) => ({ text_key: `mob_call.${of}` });
const RAIDER = {
  defeat: 'flee',
  calls: {
    fight: [word('raider.call1')],
    flee: word('raider.flee'),
    lost: word('raider.lost'),
    won: word('raider.won'),
    doused: word('raider.doused'),
  },
} as unknown as MobPerson;
/** The other one of a pair: another voice, as many words. */
const RAIDER_F = {
  defeat: 'flee',
  calls: {
    fight: [word('raider_f.call1')],
    flee: word('raider_f.flee'),
    lost: word('raider_f.lost'),
    won: word('raider_f.won'),
    doused: word('raider_f.doused'),
  },
} as unknown as MobPerson;
const GUARDIAN = {
  defeat: 'fade',
  calls: { fight: [word('guardian.call2')], end: word('guardian.end'), won: word('guardian.won') },
} as unknown as MobPerson;
const STONE = {
  calls: {
    fight: [word('stone.call1'), word('stone.call2')],
    phases: [word('stone.call1'), word('stone.call1')],
    cast: { 'skill.flood': word('stone.call2') },
    used: { stone_word: word('stone.come') },
  },
} as unknown as MobTenant;
/** V5: as the content may write him once he is awake; his words are recorded already. */
const DONKEY = {
  calls: {
    fight: [word('pack_donkey.call1'), word('pack_donkey.call2'), word('pack_donkey.call3')],
    phases: [word('pack_donkey.call1'), word('pack_donkey.call2'), word('pack_donkey.call3')],
    end: word('pack_donkey.end'),
  },
} as unknown as MobTenant;

vi.mock('../../render/assets/catalog', () => ({
  renderCatalog: () => ({
    people: { 'mob.raider': RAIDER, 'mob.raider_f': RAIDER_F, 'mob.guardian': GUARDIAN },
    tenants: { 'mob.stone': STONE, 'mob.donkey': DONKEY },
    visuals: { characters: { rules: { character_height_m: 1.8 }, people: {} } },
  }),
}));
vi.mock('../../voice/catalog', () => ({
  bakedVoiceCatalog: () => ({
    calls: {
      rules: {
        ...{ radius_m: 20, chance: 0, gap_s: 6, show_s: 3 },
        moments: {
          ...{ radius_m: 34, pause_s: 120, show_s: 4 },
          chance: { lost: 1, won: 1, doused: 1 },
        },
      },
      // Whatever is asked for has a clip of its own name.
      clips: new Proxy(
        {},
        {
          get: (_, key) => String(key).replace('mob_call.', ''),
          getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true, value: '' }),
        },
      ),
    },
  }),
}));

let now: number;
let said: string[];
let shown: string[];
let prepared: (readonly string[])[];
let part: ClientFeaturePart;
let bodies: Map<number, MobSnapshot>;
let encounters: EncounterStore;
let doused: Signal<[]>;
let used: Signal<[objectId: string]>;
let danger: boolean;
const me = { id: ME, dead: false, pose: () => ({ x: 0, z: 0, heading: 0 }) };
const audio = {
  speaking: false,
  prepareSpeech: (files: readonly string[]) => void prepared.push(files),
  speak: (file: string) => {
    said.push(file);
    return Promise.resolve(true);
  },
  soundAt: () => {},
};

beforeEach(() => {
  now = 10_000;
  [said, shown, prepared] = [[], [], []];
  bodies = new Map<number, MobSnapshot>();
  danger = false;
  Object.assign(me, { dead: false });
  audio.speaking = false;
  encounters = new EncounterStore();
  doused = new Signal();
  used = new Signal();
  vi.stubGlobal('__ENCOUNTER_GUIDE__', [{ mob: 'mob.stone', object: { x: 5, z: 6 } }]);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const tokens = new Map<unknown, unknown>([
    [ENCOUNTERS, encounters],
    [EVENT_WORK, { doused: doused.on }],
    [SEEN, { used: used.on }],
    [FIGHTS, { inDanger: () => danger, casts: { broken: () => () => {} } }],
  ]);
  part = peopleFeature.create({
    around: { mob: (id: number) => bodies.get(id) ?? null, player: () => null },
    audio,
    find: (token: unknown) => tokens.get(token) ?? null,
    me,
    t: (key: string) => key,
    use: () => ({ onGreeting: () => () => {}, onEnd: () => () => {} }),
    walk: { grid: () => null },
    world: {
      addLayer: () => ({
        show: (id: number, text: string, _: number, over: { at?: { x: number } }) =>
          shown.push(`${id} ${text}${over.at ? ` at ${over.at.x}` : ''}`),
      }),
      removeLayer: () => {},
    },
  } as unknown as WorldContext);
  part.selfReady!();
  pass(5000);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function pass(ms: number): void {
  now += ms;
  part.frame!(now);
}
function body(id: number, over: Partial<MobSnapshot> = {}): void {
  const base = { id, templateId: 'mob.raider', x: 10, z: 0, targetId: 0, dead: false, casting: '' };
  const next = { ...(bodies.get(id) ?? base), scale: 1, ...over } as MobSnapshot;
  bodies.set(id, next);
  part.bodyChanged!(next);
}
const dies = (killerId: number | null) => {
  me.dead = true;
  part.hears!.died!({ killerId });
};

describe('it gave the character up', () => {
  it('says so once it looked round, the nearest one alone', () => {
    body(1, { x: 25 });
    body(2, { x: 15 });
    for (const id of [1, 2]) body(id, { targetId: ME });
    for (const id of [1, 2]) body(id, { targetId: 0 });
    expect(said).toEqual([]);
    pass(1200);
    pass(1200);
    expect(said).toEqual(['raider.lost']);
    expect(shown).toEqual(['2 mob_call.raider.lost']);
  });

  it('says nothing while somebody else is at the character, whatever that is', () => {
    body(1);
    body(3, { templateId: 'mob.wolf', targetId: ME });
    body(1, { targetId: ME });
    body(1, { targetId: 0 });
    pass(1200);
    expect(said).toEqual([]);
  });

  it('nor when it turned to somebody else, went on, is beaten, or the character fell', () => {
    const letsGo = () => {
      body(1, { targetId: ME });
      body(1, { targetId: 0 });
    };
    body(1, { targetId: ME });
    body(1, { targetId: 8 });
    pass(1200);
    letsGo();
    body(1, { targetId: ME });
    pass(1200);
    letsGo();
    me.dead = true;
    pass(1200);
    me.dead = false;
    body(1, { targetId: ME });
    body(1, { targetId: 0, dead: true });
    pass(1200);
    expect(said).toEqual(['raider.flee']);
  });

  it('after a hidden page it is old news', () => {
    body(1, { targetId: ME });
    body(1, { targetId: 0 });
    pass(60_000);
    pass(16);
    expect(shown).toEqual([]);
  });
});

describe('it beat the character', () => {
  it('one sentence of whoever did it, after the blow', () => {
    body(1);
    body(2, { x: 3 });
    dies(1);
    expect(said).toEqual([]);
    pass(1200);
    expect(shown).toEqual(['1 mob_call.raider.won']);
    expect(said).toEqual(['raider.won']);
  });

  it('nothing of the ground, of whoever is back on the feet, nor of the same death told again', () => {
    body(1);
    dies(null);
    pass(1200);
    dies(1);
    me.dead = false;
    pass(1200);
    part.selfReady!();
    dies(1);
    pass(1200);
    expect(said).toEqual([]);
  });

  it('the guardian says it from where he stood, for he is gone at once; not when the fight ends in another way', () => {
    body(900, { templateId: 'mob.guardian', x: 12 });
    encounters.state(encounterState(), now);
    pass(1600);
    expect(said.splice(0)).toEqual(['guardian.call2']);
    encounters.state(encounterState({ result: 'left' }), now);
    pass(1200);
    expect(said).toEqual([]);
    encounters.state(encounterState(), now);
    pass(1600);
    said.length = 0;
    pass(5000);
    dies(900);
    encounters.state(encounterState({ result: 'died' }), now);
    bodies.delete(900);
    part.bodyGone!(900);
    pass(1200);
    expect(said).toEqual(['guardian.won']);
    expect(shown.at(-1)).toBe('900 mob_call.guardian.won at 12');
  });
});

describe('the character put out their fire', () => {
  it('the nearest one in sight shouts, and only once in a long while', () => {
    body(1, { x: 30 });
    body(2, { x: 26, dead: true });
    doused.emit();
    doused.emit();
    expect(shown).toEqual(['1 mob_call.raider.doused']);
    pass(121_000);
    body(1, { x: 40 });
    doused.emit();
    expect(shown).toHaveLength(1);
  });

  it('is only read while the ground burns under the character or somebody else speaks', () => {
    body(1);
    danger = true;
    doused.emit();
    pass(121_000);
    danger = false;
    audio.speaking = true;
    doused.emit();
    expect(shown).toHaveLength(2);
    expect(said).toEqual([]);
  });
});

describe('creatures of a private fight that are no people', () => {
  const fight = (id: number, over = {}) =>
    encounters.state(encounterState({ mob: id, ...over }), now);

  it('the stone: its word with the first two phases, louder when it floods everything, never by chance', () => {
    body(5, { templateId: 'mob.stone' });
    fight(5);
    body(5, { targetId: ME });
    pass(1600);
    expect(said.splice(0)).toEqual(['stone.call1']);
    pass(9000);
    fight(5, { phase: 2 });
    expect(said.splice(0)).toEqual(['stone.call1']);
    pass(9000);
    fight(5, { phase: 3 });
    expect(said).toEqual([]);
    body(5, { casting: 'skill.wave' });
    expect(said).toEqual([]);
    body(5, { casting: 'skill.flood' });
    expect(said.splice(0)).toEqual(['stone.call2']);
    pass(9000);
    body(5, { dead: true });
    fight(5, { phase: 3, result: 'won' });
    expect(said).toEqual([]);
  });

  it('the stone says again what it was taught, where its fight begins, though no creature stands there', () => {
    used.emit('milestone');
    pass(1000);
    expect(shown).toEqual([]);
    used.emit('stone_word');
    pass(1000);
    expect(said).toEqual(['stone.come']);
    expect(shown).toEqual(['-1 mob_call.stone.come at 5']);
  });

  it('V5: the donkey speaks with every phase and lies down with a last word, as soon as the content has him', () => {
    body(6, { templateId: 'mob.donkey' });
    fight(6);
    pass(1600);
    pass(9000);
    fight(6, { phase: 2 });
    pass(9000);
    fight(6, { phase: 3 });
    pass(500);
    fight(6, { phase: 3, result: 'won' });
    expect(said).toEqual(['call1', 'call2', 'call3', 'end'].map((call) => `pack_donkey.${call}`));
  });
});

describe('voices side by side', () => {
  const RAIDER_CLIPS = ['call1', 'flee', 'lost', 'won', 'doused'];
  const clipsOf = (voice: string) => RAIDER_CLIPS.map((call) => `${voice}.${call}`);

  it('are asked for once, all of them together, however long the fight lasts', () => {
    body(1);
    body(2, { templateId: 'mob.raider_f' });
    for (let turn = 0; turn < 100; turn += 1) for (const id of [1, 2]) body(id, { x: turn % 9 });
    expect(prepared.map((files) => [...files].sort())).toEqual([
      clipsOf('raider').sort(),
      [...clipsOf('raider'), ...clipsOf('raider_f')].sort(),
    ]);
  });

  it('one that left the sight is asked for again, unless another one has the same voice', () => {
    const goes = (id: number) => {
      bodies.delete(id);
      part.bodyGone!(id);
    };
    const comes = (id: number) => {
      body(id);
      body(id, { x: 9 });
    };
    comes(1);
    comes(2);
    goes(1);
    comes(1);
    expect(prepared).toHaveLength(1);
    goes(1);
    goes(2);
    comes(3);
    expect(prepared).toHaveLength(2);
  });
});
