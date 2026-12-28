/** D1 (ADR 0099, docs/milestones/D1.md §8): „Družina“ awake in the trace of the zone room (docs/milestones/M4.20.md, „The trace of the server“). Asleep: zone-trace-party.test.ts. */
import { bind, joinBot, NEXT_MESSAGE_STEPS, partyOptions } from './support-party';
import { type Link, scene, type Trace } from './support-trace';
import { AT_PREY, BETWEEN, PREY } from './support-trace-world';

const beside = ({ x, z }: { x: number; z: number }, n: number) => ({ x: x + n, z });
const memberOf = (t: Trace, link: Link): number =>
  t.last<{ own: { member: number } }>(link, 'party_state').own.member;

scene(
  'party-evening',
  'a guest asks from the list, both hunt, meet and step; Gama stands there and hears nothing of it',
  async (t) => {
    const guest = t.character('HostTichýRys', beside(AT_PREY, -1));
    t.moderation.setGuest(guest.accountId);
    const a = await t.join(guest);
    const b = await t.join(t.character('Beta', { ...beside(AT_PREY, 1), level: 4 }));
    await t.join(t.character('Gama', { x: 53, z: 78 }));
    await t.step(3);
    t.say(a, 'party_people', {});
    await bind(t, a, b);
    for (const link of [a, b]) t.say(link, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.step(20);
    t.say(b, 'party_call', { call: 'here' });
    await t.step(25);
    t.say(b, 'party_step', { member: memberOf(t, a) });
    await t.step(NEXT_MESSAGE_STEPS);
    t.say(b, 'party_step', { member: null });
    t.say(a, 'move_to', { ...BETWEEN, seq: 2 });
    await t.step(60);
    t.say(b, 'party_step', { member: memberOf(t, a) });
    await t.step(2);
    t.say(b, 'party_meet', { member: memberOf(t, a) });
    await t.step(14);
    t.say(b, 'party_meet', { member: memberOf(t, a) });
    await t.step(2);
    t.say(a, 'party_remove', { member: memberOf(t, b) });
    await t.step(3);
  },
  partyOptions(),
);

scene(
  'party-connection',
  'lost and back, another device, away and back, fled out of a fight, gone for good: the bond waits',
  async (t) => {
    const a = await t.join(t.character('Alfa', beside(AT_PREY, -1)));
    const beta = t.character('Beta', beside(AT_PREY, 1));
    let b = await t.join(beta);
    await t.step(3);
    await bind(t, a, b);
    await t.drop(b);
    await t.step(4);
    await t.back(b);
    await t.step(3);
    b = await t.join(beta);
    await t.step(3);
    await t.leave(b);
    await t.step(4);
    b = await t.join(beta);
    await t.step(4);
    t.say(b, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.step(2);
    await t.leave(b);
    await t.step(6);
    b = await t.join(beta);
    await t.step(3);
    t.say(b, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.step(45);
    await t.leave(b);
    await t.step(64);
  },
  partyOptions(),
);

scene(
  'party-refused',
  'nobody of that name, a bot, oneself, a block that looks like silence, twice „Teď ne“, a bot asks',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    const b = await t.join(t.character('Beta', beside(BETWEEN, 1)));
    const c = await t.join(t.character('Gama', beside(BETWEEN, 2)));
    const bot = await joinBot(t, 'Pocestny', { x: 50, z: 50 });
    await t.step(2);
    t.say(b, 'block', { name: 'Alfa' });
    await t.step(3);
    for (const name of ['Nikdo', 'Pocestny', 'Alfa', 'Beta', 'Beta', 'Gama']) {
      t.say(a, 'party_invite', { name });
      await t.step(NEXT_MESSAGE_STEPS);
    }
    for (let n = 0; n < 2; n++) {
      const { invite } = t.last<{ invite: { id: number } | null }>(c, 'party_invited');
      t.say(c, 'party_answer', { id: invite?.id ?? 99, yes: false });
      await t.step(NEXT_MESSAGE_STEPS);
      t.say(a, 'party_invite', { name: 'Gama' });
      await t.step(NEXT_MESSAGE_STEPS);
    }
    t.say(a, 'party_leave', {});
    t.say(a, 'party_step', { member: 1 });
    t.say(a, 'party_meet', { member: 1 });
    t.say(a, 'party_remove', { member: 1 });
    t.say(a, 'party_call', { call: 'go' });
    t.say(a, 'party_again', { names: ['Beta'] });
    t.say(bot, 'party_people', {});
    await t.step(2);
  },
  partyOptions(),
);

scene(
  'party-closing',
  'maintenance sends everybody away and nobody says so of the others',
  async (t) => {
    const a = await t.join(t.character('Alfa', BETWEEN));
    const b = await t.join(t.character('Beta', beside(BETWEEN, 1)));
    await t.step(2);
    await bind(t, a, b);
    t.announce(500);
    await t.step(12);
  },
  partyOptions(),
);
