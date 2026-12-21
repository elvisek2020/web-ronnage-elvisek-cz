/**
 * M4.3 (spec §6.4, ADR 0015 §5): `PlayerState.appearance` is the encoded, resolved appearance of
 * the character record, set once on entry and visible to every client whose AOI contains it.
 */
import { decodeAppearance, encodeAppearance, type SelfMessage } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RICH_DEFAULTS, testContent, testDeps, withRichAppearance } from './fixtures';
import { eventually, joinAs, playerOf, type RoomHarness, startRoomServer } from './support-room';

const ORDER = ['body', 'skin', 'hair'];
let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, content: withRichAppearance(testContent()) }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

describe('ZoneRoom PlayerState.appearance (M4.3)', () => {
  it('projects the stored appearance and shows it to a second client', async () => {
    const stored = { hair: 'long', body: 'sturdy', skin: 'fair' };
    const first = harness.characters.add({ appearance: stored, x: 10, z: 20 });
    const second = harness.characters.add({ x: 12, z: 20 });
    const a = await joinAs(harness, first);
    const selfA = await a.log.next<SelfMessage>('self');
    const b = await joinAs(harness, second);
    const selfB = await b.log.next<SelfMessage>('self');

    const expected = encodeAppearance(stored, ORDER);
    expect(expected).toBe('body=sturdy;skin=fair;hair=long');
    await eventually(() => {
      expect(playerOf(a.room, selfA.entityId)?.appearance).toBe(expected);
      expect(playerOf(b.room, selfA.entityId)?.appearance).toBe(expected);
    });
    // `{}` (a character created before M4.3) is drawn with the class defaults.
    const defaults = encodeAppearance(RICH_DEFAULTS['class.test_fighter'], ORDER);
    await eventually(() => {
      expect(playerOf(a.room, selfB.entityId)?.appearance).toBe(defaults);
      expect(playerOf(b.room, selfB.entityId)?.appearance).toBe(defaults);
    });
    expect(decodeAppearance(defaults)).toEqual(RICH_DEFAULTS['class.test_fighter']);
    await a.room.leave();
    await b.room.leave();
  });

  it('resolves stale stored values (unknown slots and options) and keeps it after a rejoin', async () => {
    const character = harness.characters.add({
      appearance: { body: 'sturdy', skin: 'purple', cape: 'red', hair: 'crest' },
    });
    // `crest` is warden-only and the fighter's `purple` skin does not exist: class defaults.
    const expected = 'body=sturdy;skin=tan;hair=none';
    const first = await joinAs(harness, character);
    const self = await first.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(first.room, self.entityId)?.appearance).toBe(expected));
    await first.room.leave();

    const again = await joinAs(harness, character);
    const selfAgain = await again.log.next<SelfMessage>('self');
    await eventually(() =>
      expect(playerOf(again.room, selfAgain.entityId)?.appearance).toBe(expected),
    );
    await again.room.leave();
  });
});
