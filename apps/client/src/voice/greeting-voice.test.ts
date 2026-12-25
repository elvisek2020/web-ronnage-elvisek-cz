/** The table „when a greeting plays“ of docs/modules/client-voice.md, with a clock and a sound that only note things down. */
import type { VoiceCatalog } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { GreetingVoice } from './greeting-voice';

const clip = (name: string) => `voices/${name}.m4a`;
const text = (name: string) => `npc_text.${name}`;
const CATALOG: VoiceCatalog = {
  rules: {
    repeat_s: 60,
    max_wait_ms: 400,
    fade_ms: 250,
    volume: 1,
    duck: { music: 0.5, ambient: 0.7, in_ms: 150, out_ms: 600 },
    keep_clips: 12,
  },
  people: {
    'npc.radim': {
      [text('radim.first')]: clip('radim_first'),
      [text('radim.again')]: clip('radim_again'),
    },
    'npc.vesna': { [text('vesna.again')]: clip('vesna_again') },
    'npc.kveta': {
      [text('kveta.again')]: clip('kveta_again'),
      [text('kveta.road')]: clip('kveta_road'),
    },
  },
};

function setup() {
  const clock = { ms: 0 };
  /** Whether the next voice comes out. */
  const sound = { heard: true, begun: true };
  const did: string[] = [];
  const voice = new GreetingVoice({
    catalog: CATALOG,
    now: () => clock.ms,
    audio: {
      prepareSpeech: (files) => void did.push(`prepare ${files.join(' ')}`.trim()),
      speak: (file) => {
        did.push(`speak ${file}`);
        return Promise.resolve(sound.heard);
      },
      hush: () => did.push('hush') > 0 && !sound.begun,
    },
  });
  /** One conversation; what it did. */
  const talk = async (npcId: string, textKey: string) => {
    did.length = 0;
    voice.greet(npcId, text(textKey));
    await Promise.resolve();
    voice.end();
    return did.splice(0);
  };
  return { voice, clock, sound, did, talk };
}

describe('greeting voice', () => {
  it('has the clips of the nearest person ready', () => {
    const { voice, did } = setup();
    voice.near('npc.radim');
    voice.near('npc.stranger');
    voice.near(null);
    expect(did).toEqual([
      'prepare voices/radim_first.m4a voices/radim_again.m4a',
      'prepare',
      'prepare',
    ]);
  });

  it('speaks the text on the screen, and is silent without a clip', async () => {
    const { talk } = setup();
    expect(await talk('npc.radim', 'radim.first')).toEqual([
      'speak voices/radim_first.m4a',
      'hush',
    ]);
    expect(await talk('npc.vesna', 'vesna.first')).toEqual(['hush']);
    expect(await talk('npc.stranger', 'stranger.first')).toEqual(['hush']);
    expect(await talk('toString', 'radim.first')).toEqual(['hush']);
  });

  it('greets again only after a minute, everybody for himself', async () => {
    const { talk, clock } = setup();
    await talk('npc.radim', 'radim.first');
    clock.ms = 59_999;
    expect(await talk('npc.radim', 'radim.again')).toEqual(['hush']);
    expect(await talk('npc.vesna', 'vesna.again')).toEqual([
      'speak voices/vesna_again.m4a',
      'hush',
    ]);
    clock.ms = 60_000;
    expect(await talk('npc.radim', 'radim.again')).toContain('speak voices/radim_again.m4a');
    // The minute runs from the last greeting.
    clock.ms = 119_999;
    expect(await talk('npc.radim', 'radim.again')).toEqual(['hush']);
  });

  it('greets on the road by the same rules: ready when near, once a minute, whatever the place', async () => {
    const { voice, talk, clock, did } = setup();
    voice.near('npc.kveta');
    expect(did).toEqual(['prepare voices/kveta_again.m4a voices/kveta_road.m4a']);
    expect(await talk('npc.kveta', 'kveta.road')).toEqual(['speak voices/kveta_road.m4a', 'hush']);
    // She has come to her stop meanwhile.
    clock.ms = 59_999;
    expect(await talk('npc.kveta', 'kveta.again')).toEqual(['hush']);
    clock.ms = 60_000;
    expect(await talk('npc.kveta', 'kveta.road')).toContain('speak voices/kveta_road.m4a');
  });

  it('counts only what was heard', async () => {
    const { talk, sound } = setup();
    sound.heard = false;
    await talk('npc.radim', 'radim.first');
    sound.heard = true;
    expect(await talk('npc.radim', 'radim.again')).toContain('speak voices/radim_again.m4a');
    expect(await talk('npc.radim', 'radim.again')).toEqual(['hush']);
  });

  it('greets again whoever was left before the first word', async () => {
    const { talk, sound } = setup();
    await talk('npc.radim', 'radim.first');
    sound.begun = false;
    await talk('npc.vesna', 'vesna.again');
    sound.begun = true;
    expect(await talk('npc.vesna', 'vesna.again')).toContain('speak voices/vesna_again.m4a');
    expect(await talk('npc.vesna', 'vesna.again')).toEqual(['hush']);
    expect(await talk('npc.radim', 'radim.again')).toEqual(['hush']);
  });
});
