/** The own skills for the core and the other features (docs/modules/client-skills.md). */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';
import type { Timer } from '../../skills/skill-state';
import type { DragPayload } from '../../ui/drag';

/** The bar, by its places (0-based): page × 10 + key (`skills/bar-pages.ts`). */
export interface SkillBar {
  /** A key `hotbar_1`…`hotbar_10`: the place under it on the page that is shown (0-9). */
  press(key: number): void;
  /** A click on a place: a skill, a thing, a draught. */
  use(slot: number): void;
  clear(slot: number): void;
  /** A row of the book, a thing of the bag or another place is let go over it. */
  drop(slot: number, payload: DragPayload): void;
  /** „Na lištu“: the first free place; on a phone the player picks one (`ui/touch/phone/place-picker.ts`). */
  add(entry: HotbarEntry): void;
}

export interface Skills {
  /** Null = the build has none. */
  readonly catalog: SkillCatalog | null;
  readonly bar: SkillBar;
  /** R3: as its place on the bar would, also when it lies on none. */
  use(skillId: string): void;
  toggleBook(): void;
  /** The cooldown of the button at this place, null = it is ready. */
  cooldown(skillId: string): Timer | null;
  /** Speed of the own character by its effects, 1 = as usual. */
  readonly moveFactor: number;
  /** He casts something for himself or a friend: an attack would break it off. */
  helping(): boolean;
  /** The server ended the movement keys, nobody can walk now: held keys go on once a root is lifted. */
  steeringHeld(): void;
  /** A skill is cast or walked to, or a root holds the character: a stick that rests in the hand waits for the end of it. */
  obeying(nowMs: number): boolean;
}
export const SKILLS = serviceToken<Skills>('skills.own');
