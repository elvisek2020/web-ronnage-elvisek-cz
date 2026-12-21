/**
 * M4.7 chat through the zone room (docs/milestones/M4.7.md §6.3, §12.1): status after `self`,
 * say within/outside 30 m (OPEN_ZONE, AOI cells of 32 m), zone to all, whispers, refusals, block
 * and unblock (also across a relog), and reports with ring-buffer context.
 */
import type {
  BlockListMessage,
  ChatMessage,
  ChatRejectedMessage,
  ChatStatusMessage,
  SelfMessage,
  SocialResultMessage,
  SystemMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { OPEN_ZONE, TEST_MODERATION, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = OPEN_ZONE.id;
let harness: RoomHarness;
let moderation: MemoryModerationRepository;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: zoneContent(OPEN_ZONE), moderation }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let counter = 0;
/** Unique letters-only names (whisper targets must match `^\p{L}+$`). */
function uniqueName(base: string): string {
  counter += 1;
  let n = counter;
  let suffix = '';
  while (n > 0) {
    suffix = String.fromCharCode(97 + ((n - 1) % 26)) + suffix;
    n = Math.floor((n - 1) / 26);
  }
  return `${base}${suffix}`;
}

type Joined = Player & { self: number; character: CharacterRecord };

async function joinAt(base: string, x: number, z: number, accountId?: string): Promise<Joined> {
  const character = harness.characters.add({
    name: uniqueName(base),
    zoneId: ZONE,
    x,
    z,
    heading: 0,
    ...(accountId ? { accountId } : {}),
  });
  return joinCharacter(character);
}

async function joinCharacter(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

const chats = (p: Player) => p.log.all<ChatMessage>('chat_message');

describe('ZoneRoom chat status', () => {
  it('sends chat_status, block_list and the welcome line after self', async () => {
    const a = await joinAt('Uvitany', 150, 150);
    expect(await a.log.next<ChatStatusMessage>('chat_status')).toEqual({
      role: 'player',
      mutedUntil: null,
    });
    expect(await a.log.next<BlockListMessage>('block_list')).toEqual({
      entries: [],
      max: TEST_MODERATION.blocks.max_per_account,
    });
    expect(await a.log.next<SystemMessage>('system_msg')).toEqual({ i18nKey: 'system.welcome' });
    const order = a.log.messages.map((m) => m.type);
    expect(order.indexOf('self')).toBeLessThan(order.indexOf('chat_status'));
  });

  it('reports the role and a mute loaded at join', async () => {
    const character = harness.characters.add({ name: uniqueName('Spravce'), zoneId: ZONE });
    moderation.setRole(character.accountId, 'gm');
    const until = new Date(Date.now() + 600_000);
    await moderation.mute(
      {
        accountId: character.accountId,
        kind: 'mute',
        reason: null,
        expiresAt: until,
        by: { accountId: null, label: 'cli' },
      },
      {
        source: 'cli',
        actorAccountId: null,
        actorLabel: 'cli',
        actorRole: null,
        command: 'mute',
        targetAccountId: character.accountId,
        targetLabel: character.name,
        params: {},
        result: 'ok',
        applied: true,
      },
      new Date(),
    );
    const gm = await joinCharacter(character);
    expect(await gm.log.next<ChatStatusMessage>('chat_status')).toEqual({
      role: 'gm',
      mutedUntil: until.getTime(),
    });
    gm.room.send('chat', { channel: 'say', text: 'smím?' });
    expect(await gm.log.next<ChatRejectedMessage>('chat_rejected')).toEqual({
      reason: 'muted',
      i18nKey: 'chat.rejected.muted',
      params: { until: until.getTime() },
    });
  });
});

describe('ZoneRoom say and zone', () => {
  it('delivers say within 30 m only, zone to everybody, and echoes both', async () => {
    const before = await counterValue(harness.deps.metrics.chatMessages, { channel: 'say' });
    const a = await joinAt('Mluvka', 100, 100);
    const near = await joinAt('Soused', 120, 100); // 20 m
    const edge = await joinAt('Daleky', 135, 100); // 35 m, still in the AOI (next cell)
    const far = await joinAt('Poustevnik', 250, 250); // outside the AOI
    await eventually(() => expect(playerOf(a.room, edge.self)).toBeDefined());

    a.room.send('chat', { channel: 'say', text: 'Ahoj okolí' });
    const echo = await a.log.next<ChatMessage>('chat_message');
    expect(echo).toEqual({
      id: expect.any(Number) as unknown,
      channel: 'say',
      fromEntityId: a.self,
      fromName: a.character.name,
      text: 'Ahoj okolí',
      ts: expect.any(Number) as unknown,
    });
    expect(await near.log.next<ChatMessage>('chat_message')).toEqual(echo);
    await sleep(300);
    expect(chats(edge)).toEqual([]);
    expect(chats(far)).toEqual([]);
    expect(await counterValue(harness.deps.metrics.chatMessages, { channel: 'say' })).toBe(
      before + 1,
    );

    a.room.send('chat', { channel: 'zone', text: 'Ahoj zóno' });
    const zoneEcho = await a.log.next<ChatMessage>('chat_message', 2);
    expect(zoneEcho).toMatchObject({ channel: 'zone', text: 'Ahoj zóno' });
    expect(zoneEcho.id).toBeGreaterThan(echo.id);
    for (const p of [near, edge, far]) {
      await eventually(() => expect(chats(p).at(-1)).toEqual(zoneEcho));
    }
  });

  it('answers refusals only to the sender', async () => {
    const a = await joinAt('Hlucny', 50, 50);
    const b = await joinAt('Tichy', 52, 50);
    a.room.send('chat', { channel: 'say', text: 'www.priklad.cz' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'link',
    });
    a.room.send('chat', { channel: 'say', text: 'ty zlobře' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected', 2)).toMatchObject({
      reason: 'blocked_word',
    });
    // Refused texts still used a token: the third message empties the burst of 3.
    a.room.send('chat', { channel: 'say', text: 'třetí' });
    await b.log.next<ChatMessage>('chat_message');
    a.room.send('chat', { channel: 'say', text: 'čtvrtá' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected', 3)).toEqual({
      reason: 'rate_limited',
      i18nKey: 'chat.rejected.rate_limited',
      retryInS: 1,
      params: { seconds: 1 },
    });
    await sleep(200);
    expect(chats(b).map((m) => m.text)).toEqual(['třetí']);
    expect(chats(a).map((m) => m.text)).toEqual(['třetí']);
  });
});

describe('ZoneRoom whispers', () => {
  it('whispers by name (any case) with toName on the echo', async () => {
    const a = await joinAt('Septal', 20, 20);
    const b = await joinAt('Prijemce', 280, 280);
    a.room.send('chat', { channel: 'whisper', to: b.character.name.toUpperCase(), text: 'psst' });
    const received = await b.log.next<ChatMessage>('chat_message');
    expect(received).toMatchObject({
      channel: 'whisper',
      fromName: a.character.name,
      text: 'psst',
    });
    expect(received.toName).toBeUndefined();
    expect(await a.log.next<ChatMessage>('chat_message')).toEqual({
      ...received,
      toName: b.character.name,
    });
  });

  it('refuses unknown targets and oneself', async () => {
    const a = await joinAt('Osamely', 20, 20);
    a.room.send('chat', { channel: 'whisper', to: 'Nikdotakovy', text: 'haló' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected')).toEqual({
      reason: 'not_found',
      i18nKey: 'chat.rejected.not_found',
      params: { name: 'Nikdotakovy' },
    });
    a.room.send('chat', { channel: 'whisper', to: a.character.name, text: 'já' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected', 2)).toMatchObject({
      reason: 'self',
    });
  });
});

describe('ZoneRoom blocks', () => {
  it('hides say and whispers of a blocked account until unblocked', async () => {
    const a = await joinAt('Blokujici', 70, 70);
    const b = await joinAt('Otravny', 72, 70);
    await a.log.next('block_list');
    a.room.send('block', { name: b.character.name.toLowerCase() });
    expect(await a.log.next<SocialResultMessage>('social_result')).toEqual({
      action: 'block',
      ok: true,
      i18nKey: 'ui.moderation.result.blocked',
      params: { name: b.character.name },
    });
    expect(await a.log.next<BlockListMessage>('block_list', 2)).toEqual({
      entries: [{ name: b.character.name }],
      max: TEST_MODERATION.blocks.max_per_account,
    });

    b.room.send('chat', { channel: 'say', text: 'slyšíš mě?' });
    await b.log.next<ChatMessage>('chat_message');
    b.room.send('chat', { channel: 'whisper', to: a.character.name, text: 'a teď?' });
    const echo = await b.log.next<ChatMessage>('chat_message', 2);
    expect(echo).toMatchObject({ channel: 'whisper', toName: a.character.name });
    await sleep(300);
    expect(chats(a)).toEqual([]);

    // The blocker cannot whisper the blocked character either.
    a.room.send('chat', { channel: 'whisper', to: b.character.name, text: 'ahoj' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'you_blocked',
      params: { name: b.character.name },
    });

    a.room.send('block', { name: b.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      ok: false,
      reason: 'already',
    });

    a.room.send('unblock', { name: b.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 3)).toEqual({
      action: 'unblock',
      ok: true,
      i18nKey: 'ui.moderation.result.unblocked',
      params: { name: b.character.name },
    });
    expect(await a.log.next<BlockListMessage>('block_list', 3)).toMatchObject({ entries: [] });
    await sleep(1100);
    b.room.send('chat', { channel: 'say', text: 'už jo?' });
    expect(await a.log.next<ChatMessage>('chat_message')).toMatchObject({ text: 'už jo?' });

    a.room.send('unblock', { name: b.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 4)).toMatchObject({
      ok: false,
      reason: 'not_blocked',
      params: { name: b.character.name },
    });
  });

  it('keeps the block across a relog and refuses self and unknown names', async () => {
    const a = await joinAt('Pametlivy', 30, 30);
    const b = await joinAt('Zapomenuty', 32, 30);
    a.room.send('block', { name: a.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result')).toMatchObject({
      ok: false,
      reason: 'self',
    });
    a.room.send('block', { name: 'Nikdotakovy' });
    expect(await a.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      ok: false,
      reason: 'not_found',
      params: { name: 'Nikdotakovy' },
    });
    await sleep(1050); // transport limit of `block`: 2/s
    a.room.send('block', { name: b.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 3)).toMatchObject({ ok: true });
    await a.room.leave();

    const again = await joinCharacter(a.character);
    expect(await again.log.next<BlockListMessage>('block_list')).toMatchObject({
      entries: [{ name: b.character.name }],
    });
    b.room.send('chat', { channel: 'say', text: 'pořád nic?' });
    await b.log.next<ChatMessage>('chat_message');
    await sleep(300);
    expect(chats(again)).toEqual([]);
  });

  it('never reveals that two characters share a blocked account', async () => {
    const a = await joinAt('Opatrny', 50, 50);
    const main = await joinAt('Hlavni', 52, 50);
    const alt = await joinAt('Druhy', 54, 50, main.character.accountId);
    await a.log.next('block_list');
    a.room.send('block', { name: main.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result')).toMatchObject({ ok: true });
    const listAfterMain = await a.log.next<BlockListMessage>('block_list', 2);

    // The alt of the blocked account: the very answer of a fresh block, list re-sent.
    await sleep(550); // transport limit of `block`: 2/s
    a.room.send('block', { name: alt.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 2)).toEqual({
      action: 'block',
      ok: true,
      i18nKey: 'ui.moderation.result.blocked',
      params: { name: alt.character.name },
    });
    expect(await a.log.next<BlockListMessage>('block_list', 3)).toEqual(listAfterMain);
    await sleep(550);
    a.room.send('block', { name: alt.character.name.toUpperCase() });
    expect(await a.log.next<SocialResultMessage>('social_result', 3)).toMatchObject({
      ok: true,
      params: { name: alt.character.name },
    });
    // Only the blocked name itself is `already`.
    await sleep(550);
    a.room.send('block', { name: main.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 4)).toMatchObject({
      ok: false,
      reason: 'already',
      params: { name: main.character.name },
    });

    // A whisper to the alt: normal echo, no `you_blocked`, delivered to nobody.
    a.room.send('chat', { channel: 'whisper', to: alt.character.name, text: 'jsi to ty?' });
    expect(await a.log.next<ChatMessage>('chat_message')).toMatchObject({
      channel: 'whisper',
      toName: alt.character.name,
      text: 'jsi to ty?',
    });
    a.room.send('chat', { channel: 'whisper', to: main.character.name, text: 'a ty?' });
    expect(await a.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'you_blocked',
      params: { name: main.character.name },
    });
    await sleep(300);
    expect(a.log.all('chat_rejected')).toHaveLength(1);
    expect(chats(alt)).toEqual([]);
    expect(chats(main)).toEqual([]);
    expect(await moderation.listBlocks(a.character.accountId)).toHaveLength(1);
  });

  it('decides `already` by the stored name when the room missed the block', async () => {
    const a = await joinAt('Nevedomy', 60, 60);
    const main = await joinAt('Ulozeny', 62, 60);
    const alt = await joinAt('Dvojnik', 64, 60, main.character.accountId);
    await a.log.next('block_list');
    // Written behind the room's back (the binding's list does not know it).
    await moderation.block(
      {
        accountId: a.character.accountId,
        blockedAccountId: main.character.accountId,
        blockedName: main.character.name,
        blockedNameKey: main.character.name.toLowerCase(),
      },
      TEST_MODERATION.blocks.max_per_account,
      new Date(),
    );
    a.room.send('block', { name: alt.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result')).toMatchObject({
      ok: true,
      params: { name: alt.character.name },
    });
    expect(await a.log.next<BlockListMessage>('block_list', 2)).toMatchObject({
      entries: [{ name: main.character.name }],
    });
    await sleep(550);
    a.room.send('block', { name: main.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      ok: false,
      reason: 'already',
    });
  });

  it('answers `limit` on a full list for the alt of a blocked account, like for anybody', async () => {
    const max = TEST_MODERATION.blocks.max_per_account;
    const owner = harness.characters.add({
      name: uniqueName('Plny'),
      zoneId: ZONE,
      x: 70,
      z: 70,
      heading: 0,
    });
    const main = await joinAt('Zaplneny', 72, 70);
    const alt = await joinAt('Stinovy', 74, 70, main.character.accountId);
    const other = await joinAt('Cizinec', 76, 70);
    const block = (blockedAccountId: string, name: string) =>
      moderation.block(
        { accountId: owner.accountId, blockedAccountId, blockedName: name, blockedNameKey: name },
        max,
        new Date(),
      );
    await block(main.character.accountId, main.character.name.toLowerCase());
    for (let i = 1; i < max; i++) await block(`filler-${owner.accountId}-${i}`, `filler${i}`);
    const a = await joinCharacter(owner);
    expect((await a.log.next<BlockListMessage>('block_list')).entries).toHaveLength(max);

    const answer = async (name: string, nth: number) => {
      a.room.send('block', { name });
      return a.log.next<SocialResultMessage>('social_result', nth);
    };
    const unrelated = await answer(other.character.name, 1);
    expect(unrelated).toMatchObject({ ok: false, reason: 'limit' });
    await sleep(550); // transport limit of `block`: 2/s
    expect(await answer(alt.character.name, 2)).toEqual(unrelated);
    await sleep(550);
    expect(await answer(main.character.name, 3)).toMatchObject({ ok: false, reason: 'already' });
  });

  it('blocks a character that already left but wrote recently', async () => {
    const a = await joinAt('Pozdni', 40, 40);
    const b = await joinAt('Odesly', 42, 40);
    b.room.send('chat', { channel: 'zone', text: 'mizím' });
    await a.log.next<ChatMessage>('chat_message');
    await b.room.leave();
    await eventually(() => expect(playerOf(a.room, b.self)).toBeUndefined());
    a.room.send('block', { name: b.character.name });
    expect(await a.log.next<SocialResultMessage>('social_result')).toMatchObject({ ok: true });
    expect(
      (await moderation.listBlocks(a.character.accountId)).map((x) => x.blockedAccountId),
    ).toEqual([b.character.accountId]);
  });
});

describe('ZoneRoom reports', () => {
  it('stores a report with the target lines and no third-party whispers', async () => {
    const reporter = await joinAt('Hlasic', 200, 200);
    const target = await joinAt('Spamer', 202, 200);
    const third = await joinAt('Treti', 204, 200);
    target.room.send('chat', { channel: 'say', text: 'kupte zlato levně' });
    await reporter.log.next<ChatMessage>('chat_message');
    target.room.send('chat', { channel: 'whisper', to: third.character.name, text: 'tajné' });
    await third.log.next<ChatMessage>('chat_message');
    target.room.send('chat', { channel: 'whisper', to: reporter.character.name, text: 'pro tebe' });
    await reporter.log.next<ChatMessage>('chat_message', 2);

    reporter.room.send('report_player', {
      name: target.character.name,
      category: 'spam',
      note: 'prodává zlato',
    });
    expect(await reporter.log.next<SocialResultMessage>('social_result')).toEqual({
      action: 'report',
      ok: true,
      i18nKey: 'ui.moderation.result.reported',
      params: { name: target.character.name },
    });
    const stored = moderation
      .reports()
      .find((r) => r.targetAccountId === target.character.accountId);
    expect(stored).toMatchObject({
      reporterAccountId: reporter.character.accountId,
      reporterCharacterId: reporter.character.id,
      targetCharacterId: target.character.id,
      targetName: target.character.name,
      category: 'spam',
      note: 'prodává zlato',
      zoneId: ZONE,
      status: 'new',
    });
    expect(stored?.context.map((c) => [c.channel, c.text, c.to])).toEqual([
      ['say', 'kupte zlato levně', undefined],
      ['whisper', 'pro tebe', reporter.character.name],
    ]);
  });

  it('limits reports per hour and refuses self and unknown names', async () => {
    const reporter = await joinAt('Horlivy', 10, 10);
    const target = await joinAt('Terc', 12, 10);
    reporter.room.send('report_player', { name: reporter.character.name, category: 'other' });
    expect(await reporter.log.next<SocialResultMessage>('social_result')).toMatchObject({
      reason: 'self',
    });
    await sleep(1050);
    reporter.room.send('report_player', { name: 'Nikdotakovy', category: 'other' });
    expect(await reporter.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      reason: 'not_found',
    });
    for (let i = 0; i < TEST_MODERATION.reports.max_per_hour; i++) {
      await moderation.insertReport(
        {
          reporterAccountId: reporter.character.accountId,
          reporterCharacterId: null,
          targetAccountId: target.character.accountId,
          targetCharacterId: null,
          targetName: target.character.name,
          category: 'spam',
          note: null,
          zoneId: ZONE,
          context: [],
        },
        new Date(),
      );
    }
    await sleep(1050);
    reporter.room.send('report_player', { name: target.character.name, category: 'harassment' });
    expect(await reporter.log.next<SocialResultMessage>('social_result', 3)).toMatchObject({
      ok: false,
      reason: 'limit',
      i18nKey: 'ui.moderation.result.limit',
    });
  });

  it('answers social_result error on a database failure', async () => {
    const reporter = await joinAt('Smolar', 15, 15);
    const target = await joinAt('Kdosi', 17, 15);
    moderation.failMethod('insertReport');
    try {
      reporter.room.send('report_player', { name: target.character.name, category: 'name' });
      expect(await reporter.log.next<SocialResultMessage>('social_result')).toEqual({
        action: 'report',
        ok: false,
        reason: 'error',
        i18nKey: 'error.server_error',
      });
    } finally {
      moderation.failMethod('insertReport', false);
    }
  });
});
