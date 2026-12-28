/**
 * HN, PV1: what of a trial is remembered. For the character, on this device: in how many fights the rule was said, so that the fourth one is without words (the gate of the owner).
 * For staff, until the end of the fight: what broke each silence. Pure but for the storage it is given.
 */
import type { EncounterNoise } from '@ronnage/protocol';
import { DodgeWord } from '../../fights/dodge-word';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** So many fights of a character with Nikdo have the sentence, and so many silences „Ruce pryč.“. */
export const LAMP_FIGHTS = 3;
export const HANDS_WORDS = 3;

export class TrialWords {
  private readonly lamp: DodgeWord;
  private readonly hands: DodgeWord;
  private readonly tin: DodgeWord;

  constructor(store: Store | null, characterId: string) {
    this.lamp = new DodgeWord(store, `ronnage.lamp.v1.${characterId}`, LAMP_FIGHTS);
    this.hands = new DodgeWord(store, `ronnage.hands.v1.${characterId}`, HANDS_WORDS);
    this.tin = new DodgeWord(store, `ronnage.tin.v1.${characterId}`, 1);
  }

  /** Is the sentence still said in this fight (entity of its creature)? Being said does not use it up. */
  lampIn(mob: number): boolean {
    return this.lamp.wouldShow({ id: mob });
  }

  /** The first lamp of this fight has hit: the sentence has done its work once. */
  lampHit(mob: number): void {
    this.lamp.shows({ id: mob });
  }

  /** In this silence (a number of its own)? */
  handsIn(silence: number): boolean {
    return this.hands.shows({ id: silence });
  }

  /** „Do prázdného plechu se buší dlouho.“, once. */
  tinIn(mob: number): boolean {
    return this.tin.shows({ id: mob });
  }
}

export class SilenceRecord {
  private silences: (EncounterNoise | null)[] = [];
  private noise: EncounterNoise | null = null;

  /** The first noise of a silence, as it is told. */
  heard(noise: EncounterNoise | null): void {
    this.noise = noise;
  }

  /** One is over. */
  over(kept: boolean): void {
    this.silences.push(kept ? null : (this.noise ?? 'tap'));
    this.noise = null;
  }

  /** All of the fight, and forgets them. */
  take(): {
    readonly all: number;
    readonly kept: number;
    readonly broken: { n: number; noise: EncounterNoise }[];
  } {
    const { silences } = this;
    this.silences = [];
    this.noise = null;
    return {
      all: silences.length,
      kept: silences.filter((noise) => noise === null).length,
      broken: silences.flatMap((noise, i) => (noise === null ? [] : [{ n: i + 1, noise }])),
    };
  }
}
