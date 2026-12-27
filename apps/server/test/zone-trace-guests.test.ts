/** G1 (ADR 0098, docs/modules/guests.md): guests in the trace of the zone room (docs/milestones/M4.20.md, „The trace of the server“). */
import { createGuestDoor } from '../src/guests/door';
import { TEST_GUESTS } from './support-guests';
import { scene } from './support-trace';
import { BETWEEN, TRACE_CONTENT } from './support-trace-world';

const content = { ...TRACE_CONTENT, guests: { ...TEST_GUESTS, idle_s: 3 } };

scene(
  'guests',
  'one place: silent, the second waits, the staff closes the door, who stands still makes room, who registered enters',
  async (t) => {
    const guest = t.character('HostTichýRys', BETWEEN);
    const next = t.character('HostRanníKos', { x: 58, z: 51 });
    const chief = t.character('Spravce', { x: 50, z: 50 });
    for (const { accountId } of [guest, next]) t.moderation.setGuest(accountId);
    t.moderation.setRole(chief.accountId, 'gm');
    const staff = await t.join(chief);
    const g = await t.join(guest);
    await t.step(3);
    t.say(g, 'chat', { channel: 'zone', text: 'Ahoj' });
    t.say(g, 'report_player', { name: 'Spravce', category: 'other' });
    t.say(staff, 'chat', { channel: 'whisper', to: 'HostTichýRys', text: 'Jsi tu?' });
    t.say(staff, 'chat', { channel: 'zone', text: 'Vítej' });
    await t.step(2);
    await t.joining(next);
    t.say(staff, 'gm_command', { cmd: 'guests', open: false });
    await t.step(6);
    // The poll of the room looks once a second.
    await t.until(g, 'error');
    await t.step(3);
    await t.joining(guest);
    t.say(staff, 'gm_command', { cmd: 'guests' });
    await t.step(6);
    t.moderation.setGuest(next.accountId, 'player');
    const turned = await t.join(next);
    await t.step(3);
    t.say(turned, 'chat', { channel: 'zone', text: 'Už smím?' });
    await t.step(2);
  },
  {
    guests: createGuestDoor({ content: content.guests, max: 1, perDay: 200 }),
    deps: { content, moderationPollIntervalS: 1 },
  },
);
