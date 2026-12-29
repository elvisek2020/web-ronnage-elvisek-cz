/**
 * R2.2 (docs/milestones/R2.md §11): a creature that is a person: drawn like a character, in the pieces players wear. Content
 * only, nothing of it goes over the wire: the client finds it by `MobState.templateId`.
 */
import { z } from 'zod';
import { AppearanceId, AssetId } from './appearance';
import { ClassId, HexColor, I18nKey, ItemId } from './common';
import { LookId, WEAR_SLOTS } from './wardrobe';

/**
 * What the client shows when the person is beaten: runs off and is gone in smoke, or falls like a creature. R2.4 `fade`: kneels down
 * and goes out like a fire, for somebody who was never there.
 */
export const MOB_DEFEATS = ['flee', 'fall', 'fade'] as const;
export type MobDefeat = (typeof MOB_DEFEATS)[number];

const MobCallSchema = z.strictObject({
  /** `mob_call.<voice>.<call>`; its clip follows from the key (`voiceAssetId`), without one it is only read. */
  text_key: I18nKey,
});

export const MobPersonSchema = z.strictObject({
  /** Whose clips and wardrobe it uses (`attack_anim`, `visuals.wardrobe.classes`). */
  class: ClassId,
  /** Options of content/appearance.yaml. */
  body: AppearanceId,
  hair: AppearanceId,
  hair_color: AppearanceId,
  beard: AppearanceId.optional(),
  /** Free colour, not one of the options of the players: soot. */
  skin_color: HexColor,
  /** Armour by slot. An empty slot shows the simple clothes, an empty head the hair. */
  worn: z.partialRecord(z.enum(WEAR_SLOTS), ItemId),
  /**
   * Family of content/visuals/wardrobe.yaml that stands for the simple clothes (`plain`) below the neck, in an empty slot and as an item: those are the
   * first clothes of a player, a hero of a ballad, and somebody of the land wears what he works in. Absent = the simple clothes themselves.
   */
  simple: LookId.optional(),
  /** Right / left hand; both need a `gear` mount in content/visuals/characters.yaml. */
  weapon: AssetId.optional(),
  offhand: AssetId.optional(),
  /** Colour of the scarf over the mouth, absent = a bare face. Whoever flees throws it away. */
  scarf: HexColor.optional(),
  defeat: z.enum(MOB_DEFEATS).default('fall'),
  /** What it shouts: one of `fight` when it finds an enemy, `flee` when it is beaten. */
  calls: z
    .strictObject({
      fight: z.array(MobCallSchema).min(1).max(4),
      flee: MobCallSchema.optional(),
      /** R2.4: the last words of somebody who fades. */
      end: MobCallSchema.optional(),
      /** When it gives the character up … (`VoiceCallRules.moments`) */
      lost: MobCallSchema.optional(),
      /** … when it beat it; whoever has a private fight says it as gently as that. */
      won: MobCallSchema.optional(),
      /** … when the character put out a fire of its event in sight. */
      doused: MobCallSchema.optional(),
    })
    .optional(),
  /**
   * R3: looks like whoever fights it: his body and clothes, black with a thin turquoise edge. The fields above are what the client draws
   * until it knows him.
   */
  mirror: z.literal(true).optional(),
});
export type MobPerson = z.output<typeof MobPersonSchema>;
