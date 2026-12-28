/** The buttons of a scripted player, for duel.ts and answers-hands.ts. */

export interface Button {
  /** What it does; R3: with an answer the form of the branch. */
  skill: string;
  /** R3: the button it lies on, under whose id it is pressed (`pressedOf`); absent = `skill`. */
  place?: string;
  on: 'self' | 'mob';
  /** Pressed only below this share of the own health. */
  below?: number;
  /** R2.1: pressed only while at least this many enemies attack the player, */
  foes?: number;
  /** one of them within this distance (m), */
  near?: number;
  /** R2.2: a big moment: only against several or a strong creature, */
  big?: true;
  /** and with more than this share of the mana left: it is no bargain, only more damage; */
  mana?: number;
  /**
   * never against a named rare creature. For what it does it costs more mana than the old five, and such a fight lasts as
   * long as the mana does: against the ash lord a mage wins 9 of 50 with the old five and none when he presses all.
   */
  dear?: true;
  /** R3: only in such a moment. */
  when?: (moment: Moment) => boolean;
  /** P6: lit beside a friend, for whom he walks there first (`answers-fight.ts`). */
  besideFriend?: true;
}

/** The id the server gets. */
export const pressedOf = ({ skill, place }: Button): string => place ?? skill;

/** What a player sees when he thinks of a button of his branch (`Button.when`). */
export interface Moment {
  /** How many attack him. */
  foes: number;
  /** Health of the target, his own, and of the worst off of his people (0 to 1). */
  foeShare: number;
  ownShare: number;
  weakestShare: number;
  isStrong: boolean;
  /** He reads marks and casts (`dodge`). */
  reads: boolean;
  /** Points his shield took lately and `give_back` would add. */
  absorbed: number;
  /** Runes on the target. */
  runes: number;
  /** Since he struck with the lightning (ms). */
  sinceBoltMs: number;
  /** P6: the farthest of those who attack him (m), 0 without any. */
  farthestM: number;
  /** P6: his own wound is on the target. */
  bleeds: boolean;
  /** P6: mana points he has. */
  mp: number;
  /** P6: how many people beside him he looks after. */
  friends: number;
}
