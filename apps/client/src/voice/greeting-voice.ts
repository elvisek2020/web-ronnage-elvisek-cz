/**
 * When a greeting is spoken (M6.5, ADR 0086, docs/modules/client-voice.md). Clock and sound are handed in; what cannot be
 * heard now is up to the sound (`audio/speech.ts`).
 */
import type { VoiceCatalog } from '@ronnage/content-schema';
import type { GameAudio } from '../audio';

export interface GreetingVoiceOptions {
  readonly catalog: VoiceCatalog;
  readonly audio: Pick<GameAudio, 'prepareSpeech' | 'speak' | 'hush'>;
  /** Milliseconds. */
  readonly now: () => number;
}

export class GreetingVoice {
  /** When a person was last heard. */
  private readonly heardAt = new Map<string, number>();
  /** Who spoke last. */
  private last: string | null = null;

  constructor(private readonly options: GreetingVoiceOptions) {}

  /** Somebody else is the nearest now, null = nobody is near. */
  near(npcId: string | null): void {
    this.options.audio.prepareSpeech(npcId === null ? [] : Object.values(this.clipsOf(npcId)));
  }

  /** A conversation begins with this text. */
  greet(npcId: string, textKey: string): void {
    const { audio, catalog, now } = this.options;
    const file = this.clipsOf(npcId)[textKey];
    const heardAt = this.heardAt.get(npcId);
    if (file === undefined) return;
    if (heardAt !== undefined && now() - heardAt < catalog.rules.repeat_s * 1000) return;
    void audio.speak(file).then((heard) => {
      if (!heard) return;
      this.heardAt.set(npcId, now());
      this.last = npcId;
    });
  }

  /** The conversation is over, or the world is left. */
  end(): void {
    // Somebody clicked past before the first word: the next talk may greet.
    if (this.options.audio.hush() && this.last !== null) this.heardAt.delete(this.last);
  }

  private clipsOf(npcId: string): Readonly<Record<string, string>> {
    const { people } = this.options.catalog;
    return Object.hasOwn(people, npcId) ? (people[npcId] ?? {}) : {};
  }
}
