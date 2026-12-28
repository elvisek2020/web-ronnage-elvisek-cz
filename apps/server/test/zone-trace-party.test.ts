/**
 * D1 (ADR 0099): „Družina“ in the trace of the zone room. Asleep it says nothing of its own accord; whoever asks all the same, a guest too, learns that there is none. The
 * scenes of an awake one come with lane 2 (docs/milestones/D1.md §8) and get names of their own: this one stays as it is.
 */
import type { ClientMessage, ClientMessageType } from '@ronnage/protocol';
import { createGuestDoor } from '../src/guests/door';
import { TEST_GUESTS } from './support-guests';
import { scene } from './support-trace';
import { BETWEEN, TRACE_CONTENT } from './support-trace-world';

const content = { ...TRACE_CONTENT, guests: TEST_GUESTS };

const REQUESTS: { [K in ClientMessageType & `party_${string}`]: ClientMessage<K> } = {
  party_invite: { name: 'Beta' },
  party_answer: { id: 1, yes: true },
  party_leave: {},
  party_remove: { member: 1 },
  party_step: { member: null },
  party_meet: { member: 1 },
  party_call: { call: 'here' },
  party_people: {},
  party_again: { names: ['Beta'] },
};

scene(
  'party-asleep',
  'every request is answered with „unavailable“ to who asked; Beta, whom it names, hears nothing',
  async (t) => {
    const guest = t.character('HostTichýRys', BETWEEN);
    t.moderation.setGuest(guest.accountId);
    const a = await t.join(guest);
    await t.join(t.character('Beta', { x: 58, z: 51 }));
    await t.step(3);
    for (const [type, payload] of Object.entries(REQUESTS))
      t.say(a, type as keyof typeof REQUESTS, payload as never);
    await t.step(3);
  },
  {
    guests: createGuestDoor({ content: content.guests, max: 1, perDay: 200 }),
    deps: { content },
  },
);
