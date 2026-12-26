import { describe, expect, it } from 'vitest';
import { parseChatInput, type ChatInputContext } from './slash-commands';

const say: ChatInputContext = { sticky: { channel: 'say' }, lastWhisperFrom: null };
const parse = (raw: string, context: Partial<ChatInputContext> = {}) =>
  parseChatInput(raw, { ...say, ...context });

describe('parseChatInput: plain text', () => {
  it('ignores empty input', () => {
    expect(parse('')).toEqual({ kind: 'empty' });
    expect(parse('   ')).toEqual({ kind: 'empty' });
  });

  it('sends plain text to the sticky channel (trimmed)', () => {
    expect(parse('  Ahoj všem ')).toEqual({
      kind: 'send',
      payload: { channel: 'say', text: 'Ahoj všem' },
    });
    expect(parse('Ahoj', { sticky: { channel: 'zone' } })).toEqual({
      kind: 'send',
      payload: { channel: 'zone', text: 'Ahoj' },
    });
    expect(parse('Ahoj', { sticky: { channel: 'whisper', to: 'Ája' } })).toEqual({
      kind: 'send',
      payload: { channel: 'whisper', to: 'Ája', text: 'Ahoj' },
    });
  });

  it('refuses text the protocol would refuse (control characters)', () => {
    expect(parse('a\u202Eb')).toEqual({ kind: 'notice', i18nKey: 'error.invalid_message' });
  });
});

describe('parseChatInput: channels', () => {
  it('/s and /o send to Okolí, alone they make it sticky', () => {
    expect(parse('/s ahoj')).toEqual({ kind: 'send', payload: { channel: 'say', text: 'ahoj' } });
    expect(parse('/O ahoj', { sticky: { channel: 'zone' } })).toEqual({
      kind: 'send',
      payload: { channel: 'say', text: 'ahoj' },
    });
    expect(parse('/s')).toEqual({ kind: 'sticky', sticky: { channel: 'say' } });
    expect(parse('/o  ')).toEqual({ kind: 'sticky', sticky: { channel: 'say' } });
  });

  it('/z sends to the zone, alone makes it sticky', () => {
    expect(parse('/z Kdo jde na vlky?')).toEqual({
      kind: 'send',
      payload: { channel: 'zone', text: 'Kdo jde na vlky?' },
    });
    expect(parse('/Z')).toEqual({ kind: 'sticky', sticky: { channel: 'zone' } });
  });

  it('/w Jméno text whispers, /w Jméno makes the whisper sticky, /w alone shows the usage', () => {
    expect(parse('/w Ája  tajná zpráva')).toEqual({
      kind: 'send',
      payload: { channel: 'whisper', to: 'Ája', text: 'tajná zpráva' },
    });
    expect(parse('/W Ája')).toEqual({ kind: 'sticky', sticky: { channel: 'whisper', to: 'Ája' } });
    expect(parse('/w')).toEqual({ kind: 'notice', i18nKey: 'ui.chat.whisper_usage' });
    expect(parse('/w B0rek ahoj')).toEqual({ kind: 'notice', i18nKey: 'ui.chat.whisper_usage' });
  });

  it('/r answers the last whisperer or says nobody whispered', () => {
    expect(parse('/r jo, jdu', { lastWhisperFrom: 'Borek' })).toEqual({
      kind: 'send',
      payload: { channel: 'whisper', to: 'Borek', text: 'jo, jdu' },
    });
    expect(parse('/r', { lastWhisperFrom: 'Borek' })).toEqual({
      kind: 'sticky',
      sticky: { channel: 'whisper', to: 'Borek' },
    });
    expect(parse('/r ahoj')).toEqual({ kind: 'notice', i18nKey: 'ui.chat.reply_none' });
  });
});

describe('parseChatInput: social commands', () => {
  it('/block, /unblock and /report take a name', () => {
    expect(parse('/block Borek')).toEqual({ kind: 'block', name: 'Borek' });
    expect(parse('/UNBLOCK Borek')).toEqual({ kind: 'unblock', name: 'Borek' });
    expect(parse('/report Borek')).toEqual({ kind: 'report', name: 'Borek' });
  });

  it('shows the usage with the typed command when the name is missing or invalid', () => {
    expect(parse('/block')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.chat.name_usage',
      params: { command: '/block' },
    });
    expect(parse('/Report 123')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.chat.name_usage',
      params: { command: '/Report' },
    });
  });

  it('/help, /? and /pomoc show the help', () => {
    expect(parse('/help')).toEqual({ kind: 'help' });
    expect(parse('/?')).toEqual({ kind: 'help' });
    expect(parse('/Pomoc')).toEqual({ kind: 'help' });
  });

  it('M4.8: /sednout and /sit toggle sitting, /vstat stands up', () => {
    expect(parse('/sednout')).toEqual({ kind: 'sit', sit: null });
    expect(parse('/Sednout')).toEqual({ kind: 'sit', sit: null });
    expect(parse('/sit')).toEqual({ kind: 'sit', sit: null });
    expect(parse('/vstat')).toEqual({ kind: 'sit', sit: false });
    expect(parse('/VSTÁT')).toEqual({ kind: 'sit', sit: false });
  });

  it("M7: /assist Jméno takes another player's target; without a name shows the usage", () => {
    expect(parse('/assist Bořek')).toEqual({ kind: 'assist', name: 'Bořek' });
    expect(parse('/ASSIST Ála navíc')).toEqual({ kind: 'assist', name: 'Ála' });
    expect(parse('/assist')).toEqual({ kind: 'notice', i18nKey: 'ui.skills.assist_help' });
    expect(parse('/assist 123')).toEqual({ kind: 'notice', i18nKey: 'ui.skills.assist_help' });
  });

  it('names unknown commands', () => {
    expect(parse('/dance')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.chat.unknown_command',
      params: { command: '/dance' },
    });
    expect(parse('/')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.chat.unknown_command',
      params: { command: '/' },
    });
  });
});

describe('parseChatInput: /gm', () => {
  it('/gm and /gm help show the GM help', () => {
    expect(parse('/gm')).toEqual({ kind: 'gm_help' });
    expect(parse('/GM Help')).toEqual({ kind: 'gm_help' });
  });

  it('kick with and without a reason', () => {
    expect(parse('/gm kick Borek')).toEqual({
      kind: 'gm',
      payload: { cmd: 'kick', target: 'Borek' },
    });
    expect(parse('/gm kick Borek spam v zóně')).toEqual({
      kind: 'gm',
      payload: { cmd: 'kick', target: 'Borek', reason: 'spam v zóně' },
    });
  });

  it('mute needs whole minutes in range', () => {
    expect(parse('/gm mute Borek 15')).toEqual({
      kind: 'gm',
      payload: { cmd: 'mute', target: 'Borek', minutes: 15 },
    });
    expect(parse('/gm mute Borek 60 nadávky')).toEqual({
      kind: 'gm',
      payload: { cmd: 'mute', target: 'Borek', minutes: 60, reason: 'nadávky' },
    });
    const usage = { kind: 'notice', i18nKey: 'ui.gm.usage', usageKey: 'ui.gm.help_mute' };
    expect(parse('/gm mute Borek')).toEqual(usage);
    expect(parse('/gm mute Borek 0')).toEqual(usage);
    expect(parse('/gm mute Borek 1.5')).toEqual(usage);
    expect(parse('/gm mute Borek 10081')).toEqual(usage);
    expect(parse('/gm mute')).toEqual(usage);
  });

  it('unmute, tp/teleport and summon take only a name', () => {
    expect(parse('/gm unmute Borek')).toEqual({
      kind: 'gm',
      payload: { cmd: 'unmute', target: 'Borek' },
    });
    expect(parse('/gm tp Borek')).toEqual({
      kind: 'gm',
      payload: { cmd: 'teleport_to', target: 'Borek' },
    });
    expect(parse('/gm teleport Borek')).toEqual({
      kind: 'gm',
      payload: { cmd: 'teleport_to', target: 'Borek' },
    });
    expect(parse('/gm summon Borek')).toEqual({
      kind: 'gm',
      payload: { cmd: 'summon', target: 'Borek' },
    });
    expect(parse('/gm summon Borek hned')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.gm.usage',
      usageKey: 'ui.gm.help_summon',
    });
    expect(parse('/gm tp')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.gm.usage',
      usageKey: 'ui.gm.help_teleport',
    });
  });

  it('announce takes the rest as text', () => {
    expect(parse('/gm announce Za 5 minut restart serveru!')).toEqual({
      kind: 'gm',
      payload: { cmd: 'announce', text: 'Za 5 minut restart serveru!' },
    });
    expect(parse('/gm announce')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.gm.usage',
      usageKey: 'ui.gm.help_announce',
    });
  });

  it('names unknown GM commands', () => {
    expect(parse('/gm ban Borek')).toEqual({
      kind: 'notice',
      i18nKey: 'ui.gm.unknown',
      params: { command: 'ban' },
    });
  });
});

describe('parseChatInput: /gm give (M5)', () => {
  it('gives one piece by default and a quantity when given', () => {
    expect(parse('/gm give Borek item.wolf_pelt')).toEqual({
      kind: 'gm',
      payload: { cmd: 'give', target: 'Borek', itemId: 'item.wolf_pelt', qty: 1 },
    });
    expect(parse('/gm give Borek Currency.Gold 250')).toEqual({
      kind: 'gm',
      payload: { cmd: 'give', target: 'Borek', itemId: 'currency.gold', qty: 250 },
    });
  });

  it('shows the usage for a missing item, a bad quantity or a malformed id', () => {
    const usage = { kind: 'notice', i18nKey: 'ui.gm.usage', usageKey: 'ui.gm.help_give' };
    expect(parse('/gm give Borek')).toEqual(usage);
    expect(parse('/gm give Borek item.wolf_pelt 0')).toEqual(usage);
    expect(parse('/gm give Borek item.wolf_pelt 1000')).toEqual(usage);
    expect(parse('/gm give Borek item.wolf_pelt pět')).toEqual(usage);
    expect(parse('/gm give Borek vlčí_kůže')).toEqual(usage);
    expect(parse('/gm give')).toEqual(usage);
  });
});

describe('parseChatInput: /gm event (M5.1)', () => {
  const usage = (sub: 'start' | 'stop' | 'xp') => ({
    kind: 'notice',
    i18nKey: 'ui.gm.usage',
    usageKey: `ui.gm.help_event_${sub}`,
  });

  it('starts an event, adding the event. prefix when missing', () => {
    expect(parse('/gm event start gate_drill')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_start', eventId: 'event.gate_drill' },
    });
    expect(parse('/GM Event START Event.Ashen_Raid')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_start', eventId: 'event.ashen_raid' },
    });
    expect(parse('/gm event start')).toEqual(usage('start'));
    expect(parse('/gm event start a b')).toEqual(usage('start'));
    expect(parse('/gm event start nájezd')).toEqual(usage('start'));
    expect(parse('/gm event start event.')).toEqual(usage('start'));
  });

  it('stops the running event', () => {
    expect(parse('/gm event stop')).toEqual({ kind: 'gm', payload: { cmd: 'event_stop' } });
    // R2.3: with an id that one.
    expect(parse('/gm event stop foreign_fire')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_stop', eventId: 'event.foreign_fire' },
    });
    expect(parse('/gm event stop a b')).toEqual(usage('stop'));
    expect(parse('/gm event stop nájezd')).toEqual(usage('stop'));
  });

  it('sets the XP factor with a comma or a dot, or switches it off', () => {
    expect(parse('/gm event xp 2')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_xp', factor: 2 },
    });
    expect(parse('/gm event xp 1,5')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_xp', factor: 1.5 },
    });
    expect(parse('/gm event xp 1.5')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_xp', factor: 1.5 },
    });
    expect(parse('/gm event xp 1')).toEqual({
      kind: 'gm',
      payload: { cmd: 'event_xp', factor: 1 },
    });
    for (const off of ['off', 'OFF', 'vyp']) {
      expect(parse(`/gm event xp ${off}`)).toEqual({
        kind: 'gm',
        payload: { cmd: 'event_xp', factor: null },
      });
    }
    for (const bad of ['', '0,5', '1,25', '11', 'x2', '2x', '-2', '1,']) {
      expect(parse(`/gm event xp ${bad}`), bad).toEqual(usage('xp'));
    }
  });

  it('shows the start usage for /gm event alone or an unknown sub-command', () => {
    expect(parse('/gm event')).toEqual(usage('start'));
    expect(parse('/gm event pause')).toEqual(usage('start'));
  });
});

describe('parseChatInput: /gm super (M4.15)', () => {
  const parse = (input: string) =>
    parseChatInput(input, { sticky: { channel: 'say' }, lastWhisperFrom: null });
  const intent = (target: string, on: boolean | null) => ({ kind: 'gm_super', target, on });

  it('names the switch with or without diacritics, on/off or a toggle', () => {
    expect(parse('/gm super rychlost on')).toEqual(intent('speed', true));
    expect(parse('/gm super zdraví OFF')).toEqual(intent('health', false));
    expect(parse('/gm super zdravi vyp')).toEqual(intent('health', false));
    expect(parse('/gm super rána')).toEqual(intent('oneHit', null));
    expect(parse('/gm super  Vše  zapnout ')).toEqual(intent('all', true));
    expect(parse('/gm super vse')).toEqual(intent('all', null));
    expect(parse('/gm super off')).toEqual(intent('all', false));
    expect(parse('/gm super on')).toEqual(intent('all', true));
  });

  it('anything else shows the usage', () => {
    for (const bad of ['', 'x', 'rychlost x', 'rychlost on on', 'on off', 'constructor']) {
      expect(parse(`/gm super ${bad}`), bad).toEqual({
        kind: 'notice',
        i18nKey: 'ui.gm.usage',
        usageKey: 'ui.gm.help_super',
      });
    }
  });
});
