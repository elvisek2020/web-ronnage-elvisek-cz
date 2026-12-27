/**
 * M4.7 chat service (docs/milestones/M4.7.md §6.1, §12.1): every rejection, both rate profiles,
 * the zone double bucket, the repeat window, collapse, routing, blocks, staff tag and ids. Manual
 * clock (no real time), TEST_MODERATION rules, a fake directory.
 */
import type { ChatPayload } from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  type ChatDirectory,
  type ChatOutcome,
  type ChatParticipant,
  type ChatSender,
  ChatService,
} from '../src/chat';
import { TEST_MODERATION } from './fixtures';

const T0 = Date.UTC(2026, 11, 21, 12, 0, 0);
const OLD = T0 - 365 * 24 * 3_600_000;

class Clock {
  constructor(public ms = T0) {}
  readonly now = () => this.ms;
  advance(s: number) {
    this.ms += s * 1000;
  }
}

let entityCounter = 0;
function participant(name: string, overrides: Partial<ChatSender> = {}): ChatSender {
  entityCounter += 1;
  return {
    entity: entityCounter,
    characterId: `char-${name}`,
    accountId: `acct-${name}`,
    name,
    nameKey: characterNameKey(name),
    role: 'player',
    blocks: new Set(),
    blockedNameKeys: new Set(),
    createdAtMs: OLD,
    mute: null,
    ...overrides,
  };
}

/** Everybody in `all`; `near` lists who is within say range of whom. */
function directory(all: ChatParticipant[], near: Record<number, ChatParticipant[]> = {}) {
  const calls: Array<{ entity: number; radius: number }> = [];
  const dir: ChatDirectory = {
    byNameKey: (key) => all.find((p) => p.nameKey === key),
    nearby: (entity, radius) => {
      calls.push({ entity, radius });
      return near[entity] ?? [];
    },
    everyone: () => all,
  };
  return { dir, calls };
}

function setup() {
  const clock = new Clock();
  const service = new ChatService(TEST_MODERATION, clock.now);
  return { clock, service };
}

const say = (text: string): ChatPayload => ({ channel: 'say', text });
const zone = (text: string): ChatPayload => ({ channel: 'zone', text });
const whisper = (to: string, text: string): ChatPayload => ({ channel: 'whisper', to, text });

function delivered(outcome: ChatOutcome) {
  if (outcome.kind !== 'delivered') throw new Error(`rejected: ${JSON.stringify(outcome.message)}`);
  return outcome;
}
function rejectedWith(outcome: ChatOutcome) {
  if (outcome.kind !== 'rejected') throw new Error('expected a rejection');
  return outcome.message;
}

describe('ChatService routing', () => {
  it('G1: a whisper to somebody who cannot answer is refused, also when one of the two blocked the other', () => {
    const { service } = setup();
    const a = participant('Alda');
    const guest = participant('HostTichýRys', { silent: true, blocks: new Set([a.accountId]) });
    const { dir } = directory([a, guest], { [a.entity]: [guest] });
    expect(rejectedWith(service.send(a, whisper('hosttichýrys', 'Jsi tu?'), dir))).toEqual({
      reason: 'guest',
      i18nKey: 'ui.guest.whisper',
      params: { name: 'HostTichýRys' },
    });
    // He hears everybody else.
    const b = participant('Bára');
    const near = directory([b, guest], { [b.entity]: [guest] }).dir;
    expect(delivered(service.send(b, say('Ahoj'), near)).recipients).toEqual([guest]);
  });

  it('sends say to the nearby participants with the configured radius and echoes it', () => {
    const { service } = setup();
    const a = participant('Alda');
    const b = participant('Bára');
    const { dir, calls } = directory([a, b], { [a.entity]: [b] });
    const out = delivered(service.send(a, say('Ahoj'), dir));
    expect(calls).toEqual([{ entity: a.entity, radius: TEST_MODERATION.chat.say_radius_m }]);
    expect(out.recipients).toEqual([b]);
    expect(out.message).toEqual({
      id: 1,
      channel: 'say',
      fromEntityId: a.entity,
      fromName: 'Alda',
      text: 'Ahoj',
      ts: T0,
    });
    expect(out.echo).toBe(out.message);
  });

  it('sends zone to everybody but the sender', () => {
    const { service } = setup();
    const [a, b, c] = [participant('Alda'), participant('Bára'), participant('Cyril')];
    const out = delivered(service.send(a, zone('Kdo jde na vlky?'), directory([a, b, c]).dir));
    expect(out.recipients).toEqual([b, c]);
    expect(out.message.channel).toBe('zone');
  });

  it('whispers by case-insensitive name and puts toName only on the echo', () => {
    const { service } = setup();
    const a = participant('Alda');
    const b = participant('Bořivoj');
    const out = delivered(service.send(a, whisper('BOŘIVOJ', 'psst'), directory([a, b]).dir));
    expect(out.recipients).toEqual([b]);
    expect(out.message.toName).toBeUndefined();
    expect(out.echo).toEqual({ ...out.message, toName: 'Bořivoj' });
  });

  it('refuses whispers to unknown names, to oneself and to blocked accounts', () => {
    const { service } = setup();
    const b = participant('Bára');
    const a = participant('Alda', {
      blocks: new Set([b.accountId]),
      blockedNameKeys: new Set([b.nameKey]),
    });
    const { dir } = directory([a, b]);
    expect(rejectedWith(service.send(a, whisper('Nikdo', 'x'), dir))).toEqual({
      reason: 'not_found',
      i18nKey: 'chat.rejected.not_found',
      params: { name: 'Nikdo' },
    });
    expect(rejectedWith(service.send(a, whisper('alda', 'y'), dir))).toEqual({
      reason: 'self',
      i18nKey: 'chat.rejected.self',
    });
    expect(rejectedWith(service.send(a, whisper('bára', 'z'), dir))).toEqual({
      reason: 'you_blocked',
      i18nKey: 'chat.rejected.you_blocked',
      params: { name: 'Bára' },
    });
  });

  it('drops a whisper to another character of a blocked account without saying why', () => {
    const { service } = setup();
    const main = participant('Bára');
    // A second character of Bára's account (blocks are per account, the list keeps "Bára").
    const alt = participant('Božena', { accountId: main.accountId });
    const a = participant('Alda', {
      blocks: new Set([main.accountId]),
      blockedNameKeys: new Set([main.nameKey]),
    });
    const { dir } = directory([a, main, alt]);
    const out = delivered(service.send(a, whisper('Božena', 'ahoj'), dir));
    expect(out.recipients).toEqual([]);
    expect(out.echo.toName).toBe('Božena');
    // Exactly the shape of a whisper to an unblocked character the recipient never answers.
    const free = participant('Cyril');
    const control = delivered(
      service.send(a, whisper('Cyril', 'nazdar'), directory([a, free]).dir),
    );
    expect(Object.keys(out.echo).sort()).toEqual(Object.keys(control.echo).sort());
    expect(rejectedWith(service.send(a, whisper('bára', 'ještě'), dir))).toMatchObject({
      reason: 'you_blocked',
    });
  });

  it('drops recipients who blocked the sender account', () => {
    const { service } = setup();
    const a = participant('Alda');
    const b = participant('Bára', { blocks: new Set([a.accountId]) });
    const c = participant('Cyril');
    const { dir } = directory([a, b, c], { [a.entity]: [b, c] });
    expect(delivered(service.send(a, say('Ahoj'), dir)).recipients).toEqual([c]);
    expect(delivered(service.send(a, zone('Ahoj všichni'), dir)).recipients).toEqual([c]);
  });

  it('delivers a whisper to a blocker to nobody but still echoes and records it', () => {
    const { service } = setup();
    const a = participant('Alda');
    const b = participant('Bára', { blocks: new Set([a.accountId]) });
    const out = delivered(service.send(a, whisper('Bára', 'slyšíš?'), directory([a, b]).dir));
    expect(out.recipients).toEqual([]);
    expect(out.echo.toName).toBe('Bára');
    expect(service.ring.all()).toHaveLength(1);
    expect(service.ring.all()[0]).toMatchObject({
      channel: 'whisper',
      toCharacterId: b.characterId,
    });
  });

  it('never delivers to the sender itself even if the directory lists it', () => {
    const { service } = setup();
    const a = participant('Alda');
    const { dir } = directory([a], { [a.entity]: [a] });
    expect(delivered(service.send(a, say('ozvěna'), dir)).recipients).toEqual([]);
  });

  it('tags staff senders and increases ids per zone', () => {
    const { service } = setup();
    const gm = participant('Správka', { role: 'gm' });
    const admin = participant('Vrchní', { role: 'admin' });
    const { dir } = directory([gm, admin]);
    const first = delivered(service.send(gm, zone('Restart za 5 minut'), dir)).message;
    const second = delivered(service.send(admin, say('Díky'), dir)).message;
    expect(first).toMatchObject({ id: 1, staff: 'gm' });
    expect(second).toMatchObject({ id: 2, staff: 'admin' });
    const player = participant('Hráč');
    expect(delivered(service.send(player, say('Ahoj'), dir)).message).not.toHaveProperty('staff');
  });

  it('records delivered lines in the ring buffer (not rejected ones)', () => {
    const { service } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    service.send(a, say('jedna'), dir);
    service.send(a, say('zlobr'), dir);
    expect(service.ring.all().map((l) => l.text)).toEqual(['jedna']);
    expect(service.ring.all()[0]).toMatchObject({
      fromAccountId: a.accountId,
      fromCharacterId: a.characterId,
      fromName: 'Alda',
      fromNameKey: 'alda',
      ts: T0,
    });
  });
});

describe('ChatService text rules', () => {
  it('collapses long character runs before delivery', () => {
    const { service } = setup();
    const a = participant('Alda');
    const out = delivered(service.send(a, say('jóóóóóóóóó!!!!!!!!'), directory([a]).dir));
    expect(out.message.text).toBe('jóóóóó!!!!!');
  });

  it('refuses blocked words and links', () => {
    const { service, clock } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    expect(rejectedWith(service.send(a, say('ty zl0bře'), dir))).toEqual({
      reason: 'blocked_word',
      i18nKey: 'chat.rejected.blocked_word',
    });
    clock.advance(10);
    expect(rejectedWith(service.send(a, say('mrkni na www.priklad.cz'), dir))).toEqual({
      reason: 'link',
      i18nKey: 'chat.rejected.link',
    });
  });

  it("delivers profanity unchanged (masking is the client's job)", () => {
    const { service } = setup();
    const a = participant('Alda');
    expect(delivered(service.send(a, say('bubák!'), directory([a]).dir)).message.text).toBe(
      'bubák!',
    );
  });
});

describe('ChatService mutes', () => {
  it('refuses a muted sender with the end time', () => {
    const { service } = setup();
    const until = new Date(T0 + 60_000);
    const a = participant('Alda', { mute: { until } });
    expect(rejectedWith(service.send(a, say('ahoj'), directory([a]).dir))).toEqual({
      reason: 'muted',
      i18nKey: 'chat.rejected.muted',
      params: { until: until.getTime() },
    });
  });

  it('uses its own key for a permanent mute', () => {
    const { service } = setup();
    const a = participant('Alda', { mute: { until: null } });
    expect(rejectedWith(service.send(a, say('ahoj'), directory([a]).dir))).toEqual({
      reason: 'muted',
      i18nKey: 'chat.rejected.muted_permanent',
    });
  });

  it('ignores an expired mute and does not consume tokens while muted', () => {
    const { service, clock } = setup();
    const a = participant('Alda', { mute: { until: new Date(T0 + 1000) } });
    const { dir } = directory([a]);
    for (let i = 0; i < 5; i++) expect(service.send(a, say(`x${i}`), dir).kind).toBe('rejected');
    clock.advance(1);
    for (const text of ['a', 'b', 'c'])
      expect(service.send(a, say(text), dir).kind).toBe('delivered');
  });
});

describe('ChatService rate limits', () => {
  it('allows a burst of 3, then one message per second (established characters)', () => {
    const { service, clock } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    for (const text of ['jedna', 'dva', 'tři']) {
      expect(service.send(a, say(text), dir).kind).toBe('delivered');
    }
    expect(rejectedWith(service.send(a, say('čtyři'), dir))).toEqual({
      reason: 'rate_limited',
      i18nKey: 'chat.rejected.rate_limited',
      retryInS: 1,
      params: { seconds: 1 },
    });
    clock.advance(0.999);
    expect(service.send(a, say('pět'), dir).kind).toBe('rejected');
    clock.advance(0.001);
    expect(service.send(a, say('šest'), dir).kind).toBe('delivered');
    expect(service.send(a, say('sedm'), dir).kind).toBe('rejected');
  });

  it('keys the buckets by account, not by character', () => {
    const { service } = setup();
    const a = participant('Alda');
    const alt = participant('Alt', { accountId: a.accountId });
    const { dir } = directory([a, alt]);
    for (const text of ['1a', '2b', '3c']) service.send(a, say(text), dir);
    expect(rejectedWith(service.send(alt, say('jiná postava'), dir)).reason).toBe('rate_limited');
    const other = participant('Jiný');
    expect(service.send(other, say('ahoj'), dir).kind).toBe('delivered');
  });

  it('uses the stricter profile for characters younger than age_minutes', () => {
    const { service, clock } = setup();
    const ageMs = TEST_MODERATION.chat.new_character.age_minutes * 60_000;
    const young = participant('Nováček', { createdAtMs: T0 - ageMs + 10_000 });
    const { dir } = directory([young]);
    expect(service.send(young, say('a1'), dir).kind).toBe('delivered');
    expect(service.send(young, say('b2'), dir).kind).toBe('delivered');
    expect(rejectedWith(service.send(young, say('c3'), dir))).toMatchObject({
      reason: 'rate_limited',
      retryInS: 4,
      params: { seconds: 4 },
    });
    clock.advance(3);
    expect(rejectedWith(service.send(young, say('d4'), dir))).toMatchObject({ retryInS: 1 });
    clock.advance(1);
    expect(service.send(young, say('e5'), dir).kind).toBe('delivered');
  });

  it('switches to the normal profile exactly at the age boundary', () => {
    const { service, clock } = setup();
    const ageMs = TEST_MODERATION.chat.new_character.age_minutes * 60_000;
    const almost = participant('Hraniční', { createdAtMs: T0 - ageMs + 1 });
    expect(service.bucketsFor(almost, 'say').rate).toEqual(TEST_MODERATION.chat.new_character.rate);
    clock.advance(0.001);
    expect(service.bucketsFor(almost, 'say').rate).toEqual(TEST_MODERATION.chat.rate);
    expect(service.bucketsFor(almost, 'zone')).toEqual({
      rate: TEST_MODERATION.chat.rate,
      zoneRate: TEST_MODERATION.chat.zone_rate,
    });
  });

  it('takes zone messages from both buckets atomically', () => {
    const { service, clock } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    expect(service.send(a, zone('z1'), dir).kind).toBe('delivered');
    expect(service.send(a, zone('z2'), dir).kind).toBe('delivered');
    // Zone bucket (burst 2, 0.2/s) is empty: 5 s to the next token; the main bucket keeps 1.
    expect(rejectedWith(service.send(a, zone('z3'), dir))).toMatchObject({
      reason: 'rate_limited',
      retryInS: 5,
    });
    // The refused zone message consumed nothing: the main bucket still has its last token.
    expect(service.send(a, say('s1'), dir).kind).toBe('delivered');
    expect(service.send(a, say('s2'), dir).kind).toBe('rejected');
    clock.advance(5);
    expect(service.send(a, zone('z4'), dir).kind).toBe('delivered');
  });

  it('new characters get one zone message per 20 s', () => {
    const { service, clock } = setup();
    const young = participant('Nováček', { createdAtMs: T0 });
    const { dir } = directory([young]);
    expect(service.send(young, zone('z1'), dir).kind).toBe('delivered');
    clock.advance(4);
    expect(rejectedWith(service.send(young, zone('z2'), dir))).toMatchObject({ retryInS: 16 });
    clock.advance(16);
    expect(service.send(young, zone('z3'), dir).kind).toBe('delivered');
  });

  it('consumes a token for messages refused after the rate step', () => {
    const { service } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    service.send(a, say('zlobr'), dir);
    service.send(a, whisper('Nikdo', 'x'), dir);
    service.send(a, say('www.x.cz'), dir);
    expect(rejectedWith(service.send(a, say('ahoj'), dir)).reason).toBe('rate_limited');
  });
});

describe('ChatService repeated messages', () => {
  it('accepts the same text twice per window, then refuses it until the window passed', () => {
    const { service, clock } = setup();
    const a = participant('Alda');
    const { dir } = directory([a]);
    const window = TEST_MODERATION.chat.repeat.window_s;
    expect(service.send(a, say('Prodám meč'), dir).kind).toBe('delivered');
    clock.advance(2);
    expect(service.send(a, say('prodám  MEČ!!!'), dir).kind).toBe('delivered');
    clock.advance(2);
    expect(rejectedWith(service.send(a, say('PRODÁM meč'), dir))).toEqual({
      reason: 'repeated',
      i18nKey: 'chat.rejected.repeated',
    });
    clock.advance(1);
    expect(service.send(a, say('něco jiného'), dir).kind).toBe('delivered');
    // The first one leaves the window exactly `window` s after it was sent (t = 0).
    clock.ms = T0 + window * 1000 - 1;
    expect(service.send(a, say('Prodám meč'), dir).kind).toBe('rejected');
    clock.ms = T0 + window * 1000;
    expect(service.send(a, say('Prodám meč'), dir).kind).toBe('delivered');
  });

  it('counts repeats per account and only for accepted messages', () => {
    const { service, clock } = setup();
    const a = participant('Alda');
    const b = participant('Bára');
    const { dir } = directory([a, b]);
    service.send(a, say('stejně'), dir);
    clock.advance(2);
    service.send(a, say('stejně'), dir);
    clock.advance(2);
    expect(service.send(b, say('stejně'), dir).kind).toBe('delivered');
    // Rate-limited attempts are not recorded as repeats.
    const c = participant('Cyril');
    for (let i = 0; i < 5; i++) service.send(c, say('xyz'), dir);
    clock.advance(10);
    expect(rejectedWith(service.send(c, say('xyz'), dir)).reason).toBe('repeated');
  });
});
