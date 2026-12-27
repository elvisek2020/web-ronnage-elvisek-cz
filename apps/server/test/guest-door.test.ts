/** G1 (ADR 0098): the door for guests without a room or a database (src/guests/door.ts). */
import { ERROR_CODES } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { createGuestDoor } from '../src/guests/door';
import { TEST_GUESTS } from './support-guests';

const NOW = new Date('2026-12-27T20:00:00Z');

describe('the door for guests', () => {
  it('counts places only for guests, and a closed door goes before a full world', async () => {
    const door = createGuestDoor({ content: TEST_GUESTS, max: 2 });
    door.note('guest', 'guest');
    door.note('player', 'player');
    door.note('bot', 'bot');
    expect(door.refusal('guest', 1)).toBeNull();
    expect(door.refusal('guest', 2)).toBe(ERROR_CODES.guest_full);
    for (const other of ['player', 'bot', 'nobody']) {
      expect([door.refusal(other, 99), door.isGuest(other)]).toEqual([null, false]);
    }
    await door.setOpen(false, 'gm:Dozorce', NOW);
    expect(door.refusal('guest', 2)).toBe(ERROR_CODES.guest_closed);
    expect(door.refusal('player', 2)).toBeNull();
  });

  it('a server without guests is closed, not full', () => {
    const door = createGuestDoor({ content: TEST_GUESTS });
    door.note('guest', 'guest');
    expect([door.open, door.max]).toEqual([true, 0]);
    expect(door.refusal('guest', 0)).toBe(ERROR_CODES.guest_closed);
  });

  it('is silent: whoever joined as a guest, and whoever has a given name', () => {
    const door = createGuestDoor({ content: TEST_GUESTS, max: 1 });
    door.note('a', 'guest');
    expect(door.isSilent('a', 'Bořivoj')).toBe(true);
    expect(door.isSilent('b', 'HostTichýRys')).toBe(true);
    expect(door.isSilent('b', 'Hostivít')).toBe(false);
    // He registered: the next join says so, and he has a name of his own by then.
    door.note('a', 'player');
    expect([door.isGuest('a'), door.isSilent('a', 'Bořivoj')]).toEqual([false, false]);
    expect(door.isSilent('a', 'HostTichýRys')).toBe(true);
    expect(createGuestDoor().isSilent('a', 'HostTichýRys')).toBe(false);
  });

  it('moves only when the switch was stored, and tells what the database counts', async () => {
    let works = false;
    const stored: unknown[] = [];
    const door = createGuestDoor({
      content: TEST_GUESTS,
      max: 1,
      perDay: 200,
      open: false,
      saveOpen: (...change) => {
        if (!works) return Promise.reject(new Error('no database'));
        stored.push(change);
        return Promise.resolve();
      },
      counts: {
        countToday: (now) => Promise.resolve(now === NOW ? 3 : -1),
        countKept: () => Promise.resolve(41),
      },
    });
    expect(door.open).toBe(false);
    await expect(door.setOpen(true, 'gm:Dozorce', NOW)).rejects.toThrow('no database');
    expect(door.open).toBe(false);
    works = true;
    await door.setOpen(true, 'gm:Dozorce', NOW);
    expect([door.open, stored]).toEqual([true, [[true, 'gm:Dozorce', NOW]]]);
    expect(await door.numbers(NOW)).toEqual({ today: 3, perDay: 200, kept: 41 });
    expect([door.idleMs, createGuestDoor().idleMs]).toEqual([900_000, Infinity]);
  });
});
