/** ADR 0062: when the atlas of staff asks for everybody, and where they are drawn. */
import type { GmCommandPayload, GmMapEntry } from '@ronnage/protocol';
import { STAFF_MAP_INTERVAL_MS } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkEntity } from '../ui/nav/marks';
import { ADMIN_SEND_GAP_MS } from './admin-model';
import { STAFF_MAP_JUMP_M, STAFF_MAP_SILENCE_MS, StaffMap } from './staff-map';

let sent: GmCommandPayload[];
let refused: string[];
let map: StaffMap;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  refused = [];
  map = new StaffMap({
    send: (payload) => sent.push(payload) > 0,
    refused: (key) => void refused.push(key),
    now: Date.now,
  });
});
afterEach(() => void vi.useRealTimers());

function newRoom() {
  const handlers = new Map<string, (payload: unknown) => void>();
  return {
    onMessage: (type: string, handler: (payload: never) => void) =>
      handlers.set(type, handler as (payload: unknown) => void),
    emit: (type: string, payload: unknown) => handlers.get(type)?.(payload),
  };
}
/** What happens on every connection: the room, `self`, `chat_status`. */
function connect(role: 'player' | 'gm' | 'admin') {
  const room = newRoom();
  map.setRoom(room);
  map.entered();
  map.setRole(role);
  return room;
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const wishes = () => sent.map((payload) => (payload.cmd === 'map_watch' ? payload.on : payload));
const entry = (id: number, over: Partial<GmMapEntry> = {}): GmMapEntry => ({
  id,
  name: `Postava ${id}`,
  level: 4,
  x: 100,
  z: 100,
  ...over,
});
const list = (...entries: GmMapEntry[]) => ({ zoneId: 'zone.test', entries });

describe('asking', () => {
  it('asks when staff open the atlas and stops when they close it', () => {
    connect('gm');
    wait(60_000);
    expect(sent).toEqual([]);
    map.setOpen(true);
    expect(wishes()).toEqual([true]);
    wait(ADMIN_SEND_GAP_MS);
    map.setOpen(false);
    expect(wishes()).toEqual([true, false]);
    wait(60_000);
    expect(sent).toHaveLength(2);
  });

  it('a player never asks', () => {
    connect('player');
    map.setOpen(true);
    wait(60_000);
    expect(sent).toEqual([]);
  });

  it('a quick open and close keeps the pace of the GM commands and ends with the last wish', () => {
    connect('admin');
    map.setOpen(true);
    map.setOpen(false);
    map.setOpen(true);
    map.setOpen(false);
    expect(wishes()).toEqual([true]);
    wait(ADMIN_SEND_GAP_MS);
    expect(wishes()).toEqual([true, false]);
    map.setOpen(true);
    wait(ADMIN_SEND_GAP_MS);
    expect(wishes()).toEqual([true, false, true]);
  });

  it('asks again on a new connection while the atlas is open, once', () => {
    connect('gm');
    map.setOpen(true);
    wait(1000);
    // The same room is resumed: the role is known again only after `self`.
    map.entered();
    expect(sent).toHaveLength(1);
    map.setRole('gm');
    expect(sent).toHaveLength(2);
    map.setRole('gm'); // a mute changes `chat_status`, too
    expect(sent).toHaveLength(2);
    wait(1000);
    map.setRoom(null);
    expect(sent).toHaveLength(2);
    connect('gm');
    expect(wishes()).toEqual([true, true, true]);
  });

  it('forgets everybody and asks no more once the role is gone', () => {
    const room = connect('gm');
    map.setOpen(true);
    room.emit('gm_map', list(entry(1)));
    map.setRole('player');
    room.emit('gm_map', list(entry(1)));
    room.emit('gm_result', {
      cmd: 'map_watch',
      ok: false,
      reason: 'forbidden',
      i18nKey: 'ui.gm.result.forbidden',
    });
    wait(60_000);
    expect(wishes()).toEqual([true]);
    expect(refused).toEqual([]);
    expect(map.characters([], { showBots: true, targetId: null }).characters).toEqual([]);
  });

  it('asks again when the question got lost, but not after a refusal', () => {
    const room = connect('gm');
    map.setOpen(true);
    wait(STAFF_MAP_SILENCE_MS - 1);
    room.emit('gm_map', list());
    wait(STAFF_MAP_SILENCE_MS - 1);
    expect(sent).toHaveLength(1);
    wait(1);
    expect(sent).toHaveLength(2);
    const answer = { cmd: 'map_watch', ok: false, reason: 'error', i18nKey: 'error.server_error' };
    room.emit('gm_result', answer);
    expect(refused).toEqual(['error.server_error']);
    wait(60_000);
    expect(sent).toHaveLength(2);
    map.setOpen(false);
    map.setOpen(true);
    expect(sent).toHaveLength(3);
  });

  it('an old room and a destroyed map are silent', () => {
    const old = connect('gm');
    map.setOpen(true);
    connect('gm');
    old.emit('gm_map', list(entry(1)));
    expect(map.characters([], { showBots: true, targetId: null }).characters).toEqual([]);
    const count = sent.length;
    map.destroy();
    wait(60_000);
    expect(sent.length).toBe(count);
  });
});

describe('marks', () => {
  const seen = (id: number, over: Partial<MarkEntity> = {}): MarkEntity => ({
    id,
    kind: 'player',
    x: 0,
    z: 0,
    dead: false,
    level: 4,
    aggressive: false,
    ...over,
  });
  const ALL = { showBots: true, targetId: null };
  let room: ReturnType<typeof newRoom>;
  beforeEach(() => {
    room = connect('gm');
    map.setOpen(true);
  });
  const at = (id: number, entities: MarkEntity[] = []) => {
    const { x, z } = map.characters(entities, ALL).characters.find((c) => c.id === id) ?? {};
    return [x, z];
  };

  it('glide from message to message; a jump is no walk', () => {
    room.emit('gm_map', list(entry(1), entry(2)));
    expect(at(1)).toEqual([100, 100]);
    wait(STAFF_MAP_INTERVAL_MS);
    room.emit('gm_map', list(entry(1, { x: 120 }), entry(2, { x: 101 + STAFF_MAP_JUMP_M })));
    expect(at(1)).toEqual([100, 100]);
    expect(at(2)).toEqual([101 + STAFF_MAP_JUMP_M, 100]);
    wait(STAFF_MAP_INTERVAL_MS / 2);
    expect(at(1)).toEqual([110, 100]);
    // A message that comes early: on from where the mark is drawn.
    room.emit('gm_map', list(entry(1, { x: 130 })));
    expect(at(1)).toEqual([110, 100]);
    expect(at(2)).toEqual([undefined, undefined]);
    wait(STAFF_MAP_INTERVAL_MS * 3);
    expect(at(1)).toEqual([130, 100]);
  });

  it('draws who is in sight once, where the world has it, and goes on from there', () => {
    room.emit('gm_map', list(entry(1), entry(2)));
    const entities = [
      seen(1, { x: 97, z: 99 }),
      seen(3, { x: 90, z: 90 }),
      seen(4, { kind: 'mob' }),
    ];
    const { characters, taken } = map.characters(entities, { showBots: true, targetId: 1 });
    expect(characters.map(({ id, x, z, ring }) => [id, x, z, ring])).toEqual([
      [1, 97, 99, true],
      [2, 100, 100, false],
    ]);
    // Somebody the list does not know yet stays an ordinary dot, like the creatures.
    expect([...taken]).toEqual([1]);
    wait(100);
    expect(at(1)).toEqual([97, 99]); // out of sight now
    room.emit('gm_map', list(entry(1, { x: 107, z: 99 })));
    wait(STAFF_MAP_INTERVAL_MS / 2);
    expect(at(1)).toEqual([102, 99]);
  });

  it('hides the bots, also those in sight, and draws players last', () => {
    room.emit('gm_map', list(entry(1, { dead: true }), entry(2, { bot: true })));
    const entities = [seen(2, { bot: true }), seen(5, { bot: true })];
    const all = map.characters(entities, ALL);
    expect(all.characters.map(({ id, bot, dead }) => [id, bot, dead])).toEqual([
      [2, true, false],
      [1, false, true],
    ]);
    const some = map.characters(entities, { showBots: false, targetId: null });
    expect(some.characters.map(({ id }) => id)).toEqual([1]);
    expect([...some.taken]).toEqual([2, 5]);
  });

  it('ignores a malformed message', () => {
    room.emit('gm_map', list(entry(1)));
    for (const broken of [
      null,
      {},
      list({ ...entry(2), x: Number.NaN }),
      { zoneId: 'z', entries: 3 },
    ])
      room.emit('gm_map', broken);
    expect(map.characters([], ALL).characters).toHaveLength(1);
  });
});
