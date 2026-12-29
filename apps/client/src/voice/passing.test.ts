/** The rules of docs/modules/client-voice.md „Hlášky lidí“ on a straight road; whole walks over the real map are in passing-walks.test.ts. */
import type { VoicePassingRules } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import type { GroundPoint } from '../npc/contracts';
import { Passing } from './passing';

const RULES: VoicePassingRules = {
  ...{ radius_m: 6, again_m: 14, chance: 0.5, chance_of: { guard: 1 }, show_s: 4 },
  ...{ gap_s: 25, person_s: 300, words_s: 1800, calm_s: 12 },
};
const HOMES: Record<string, GroundPoint> = {
  'npc.bara': { x: 100, z: 0 },
  'npc.vesna': { x: 110, z: 0 },
  'npc.radim': { x: 200, z: 0 },
};
const line = (name: string, n = 1) => ({ [`npc_text.${name}.pass${n}`]: `${name}_pass${n}.m4a` });
const moment = (name: string, kind: string) => ({
  [`npc_text.${name}.${kind}`]: `${name}_${kind}.m4a`,
});

function setup({
  chance = 0,
  bara = line('bara'),
  reach,
}: { chance?: number; bara?: object; reach?: VoicePassingRules['radius_of'] } = {}) {
  const hidden = new Set<string>();
  const prepared: string[] = [];
  /** Endings of the lines that are true now. */
  const now = new Set(['pass1', 'pass2']);
  let nowMs = 0;
  let x = 0;
  const people = new Passing({
    rules: { ...RULES, ...(reach && { radius_of: reach }) },
    people: { 'npc.bara': { ...bara }, 'npc.vesna': line('vesna'), 'npc.radim': line('radim') },
    roleOf: (npcId) => (npcId === 'npc.bara' ? 'guard' : 'trader'),
    random: () => chance,
    prepare: ({ clip }) => void prepared.push(clip),
    world: {
      positionOf: (npcId) => HOMES[npcId] ?? null,
      seen: (npcId) => !hidden.has(npcId),
      holds: (textKey) => now.has(textKey.split('.')[2]!),
      nearest: (atX, atZ, radiusM) =>
        Object.entries(HOMES)
          .map(([id, home]) => ({ id, d: Math.hypot(home.x - atX, home.z - atZ) }))
          .filter(({ d }) => d <= radiusM)
          .sort((a, b) => a.d - b.d)[0]?.id ?? null,
    },
  });
  /** Runs to `toX` at 9 m/s; who said something. */
  const run = (toX: number, busy = false) => {
    const said: string[] = [];
    while (x !== toX) {
      x += Math.sign(toX - x) * Math.min(1.8, Math.abs(toX - x));
      const remark = people.step({ x, z: 0 }, busy, (nowMs += 200));
      if (remark) said.push(remark.clip);
    }
    return said;
  };
  /** Stands there. */
  const wait = (s: number, busy = false) => {
    const said: string[] = [];
    for (let ms = 0; ms < s * 1000; ms += 200)
      if (people.step({ x, z: 0 }, busy, (nowMs += 200))) said.push('?');
    return said;
  };
  return { run, wait, now, prepared, hidden, jump: (toX: number) => void (x = toX), people };
}

it('one at a time: the next one waits for his turn, and only the clip that will be heard is fetched', () => {
  const { run, prepared } = setup();
  expect(run(180)).toEqual(['bara_pass1.m4a']);
  // Vesna stands ten metres behind: her moment came within the pause, so nothing of hers was fetched.
  expect(prepared).toEqual(['bara_pass1.m4a']);
});

it('the dice are thrown once per visit, the watch at a gate speaks more often', () => {
  const { run, prepared } = setup({ chance: 0.9 });
  expect(run(260)).toEqual(['bara_pass1.m4a']);
  expect(run(150)).toEqual([]);
  expect(prepared).toEqual(['bara_pass1.m4a']);
});

it('says nothing to somebody who stands, comes to life at the next step', () => {
  const { run, wait, jump } = setup();
  jump(96);
  expect(wait(600)).toEqual([]);
  expect(run(98)).toEqual(['bara_pass1.m4a']);
  expect(wait(600)).toEqual([]);
});

it('the watch calls from beside the road, others wait until somebody is close', () => {
  const { run, wait } = setup({ reach: { guard: 9 } });
  expect(run(92)).toEqual(['bara_pass1.m4a']);
  run(130);
  wait(30);
  expect(run(192)).toEqual([]);
  expect(run(196)).toEqual(['radim_pass1.m4a']);
});

it('a jump is no walk', () => {
  const { jump, wait } = setup();
  wait(1);
  jump(99);
  expect(wait(1)).toEqual([]);
});

it('the same words only after half an hour, however often somebody walks by', () => {
  const { run, wait } = setup();
  run(130);
  let more = 0;
  for (let i = 0; i < 20; i++)
    more += run(i % 2 ? 130 : 70).filter((f) => f.startsWith('b')).length;
  expect(more).toBe(0);
  run(20);
  wait(1800);
  expect(run(98)).toEqual(['bara_pass1.m4a']);
});

it('with more lines never the same twice in a row, and the same person not before five minutes', () => {
  const { run, wait } = setup({ bara: { ...line('bara'), ...line('bara', 2) } });
  expect(run(98)).toEqual(['bara_pass1.m4a']);
  run(60);
  wait(60);
  expect(run(98)).toEqual([]);
  run(60);
  wait(300);
  expect(run(98)).toEqual(['bara_pass2.m4a']);
  run(60);
  wait(300);
  // Both were heard within the half hour.
  expect(run(98)).toEqual([]);
});

it('whatever matters more takes the moment away, and twelve seconds after it nobody jokes', () => {
  const { run, wait } = setup();
  run(80);
  expect(run(98, true)).toEqual([]);
  expect(run(103)).toEqual([]);
  // Away and back: the calm is over.
  run(60);
  wait(12);
  expect(run(98)).toEqual(['bara_pass1.m4a']);
});

it('waits until the words can be read', () => {
  const { run, hidden } = setup();
  hidden.add('npc.bara');
  expect(run(96)).toEqual([]);
  hidden.clear();
  expect(run(98)).toEqual(['bara_pass1.m4a']);
});

it('without a character there is nobody to talk to', () => {
  const { people } = setup();
  expect(people.step(null, false, 0)).toBeNull();
});

it('a line for the moment stands in the place of the ordinary one, what matters more goes first', () => {
  const bara = {
    ...line('bara'),
    ...moment('bara', 'evening'),
    ...moment('bara', 'rain'),
    ...moment('bara', 'event_won'),
  };
  const heard = (...kinds: string[]) => {
    const { now, run, prepared } = setup({ bara });
    kinds.forEach((kind) => now.add(kind));
    const said = run(98);
    expect(prepared).toEqual(said);
    return said;
  };
  expect(heard()).toEqual(['bara_pass1.m4a']);
  expect(heard('evening')).toEqual(['bara_evening.m4a']);
  expect(heard('evening', 'rain')).toEqual(['bara_rain.m4a']);
  expect(heard('evening', 'rain', 'event_won')).toEqual(['bara_event_won.m4a']);
});

it('it uses the turn of the ordinary one up: nobody speaks more often for having it', () => {
  const visits = (...kinds: string[]) => {
    const { now, run, wait } = setup({
      bara: { ...line('bara'), ...line('bara', 2), ...moment('bara', 'evening') },
    });
    kinds.forEach((kind) => now.add(kind));
    return Array.from({ length: 8 }, () => {
      const said = run(98);
      run(60);
      wait(301);
      return said[0] ?? '';
    });
  };
  const [plain, evening] = [visits(), visits('evening')];
  expect(plain.filter((said) => said !== '')).toHaveLength(4);
  // The same visits are silent, and the evening is said once in half an hour.
  expect(evening.map((said) => said !== '')).toEqual(plain.map((said) => said !== ''));
  expect(evening.slice(0, 2)).toEqual(['bara_evening.m4a', 'bara_pass2.m4a']);
});

it('words about an event take the next turn in advance: heard while it matters, and still never more in the long run', () => {
  const visits = (kind: string, from: number, bara: object = line('bara')) => {
    const { now, run, wait } = setup({ bara: { ...bara, ...moment('bara', kind) } });
    return Array.from({ length: 36 }, (_, i) => {
      if (i === from) now.add(kind);
      const said = run(98);
      run(60);
      wait(601);
      return said[0]?.replace(/^bara_|\.m4a$/g, '') ?? '';
    });
  };
  // One line, a visit every ten minutes and a bit; the event ends right after it was said.
  expect(visits('evening', 1).slice(0, 4)).toEqual(['pass1', '', '', 'evening']);
  const after = visits('event_won', 1);
  expect(after.slice(0, 4)).toEqual(['pass1', 'event_won', '', '']);
  const plain = visits('event_won', 99);
  const heard = (said: string[]) => said.filter((one) => one !== '').length;
  // Even if it lasted for six hours: at most the one turn ahead at any time.
  for (let n = 1; n <= 36; n++)
    expect(heard(after.slice(0, n)) - heard(plain.slice(0, n)), `${n}`).toBeLessThanOrEqual(1);
  const two = { ...line('bara'), ...line('bara', 2) };
  expect(visits('event_lost', 2, two).slice(0, 3)).toEqual(['pass1', 'pass2', 'event_lost']);
});

it('the event does not break the pause of the same person', () => {
  const { now, run, wait } = setup({ bara: { ...line('bara'), ...moment('bara', 'event_won') } });
  expect(run(98)).toEqual(['bara_pass1.m4a']);
  now.add('event_won');
  run(60);
  wait(200);
  expect(run(98)).toEqual([]);
  run(60);
  wait(100);
  expect(run(98)).toEqual(['bara_event_won.m4a']);
});

it('whoever has only a line for the moment says it then, and otherwise nothing', () => {
  const { now, run, wait } = setup({ bara: moment('bara', 'evening') });
  expect(run(98)).toEqual([]);
  run(60);
  now.add('evening');
  expect(run(98)).toEqual(['bara_evening.m4a']);
  run(60);
  wait(301);
  expect(run(98)).toEqual([]);
});

it('a line that stopped being true on the way there is not said any more', () => {
  const { now, run, prepared } = setup({ bara: { ...line('bara'), ...moment('bara', 'rain') } });
  now.add('rain');
  run(90);
  expect(prepared).toEqual(['bara_rain.m4a']);
  now.delete('rain');
  expect(run(98)).toEqual([]);
});
