/**
 * The looks of content/visuals/effects.yaml made ready for playing: names resolved, colours linear, angles in radians. Pure but
 * for three's `Color`.
 */
import type {
  EffectsVisuals,
  FxLayer,
  FxNamedMoment,
  FxSkill,
  SkillVfx,
} from '@ronnage/content-schema';
import { Color } from 'three';

export interface ReadyLayer {
  readonly layer: FxLayer;
  /** Colour the layer shines in, and the second one of marks and ribbons. */
  readonly color: Color;
  readonly deep: Color;
}

export interface ReadyLook {
  readonly id: string;
  readonly layers: readonly ReadyLayer[];
}

export type SkillPart = keyof FxSkill;

export class Looks {
  private readonly ready = new Map<string, ReadyLook>();

  constructor(readonly visuals: EffectsVisuals) {
    for (const [id, look] of Object.entries(visuals.looks)) {
      const palette = visuals.palettes[look.palette]!;
      this.ready.set(id, {
        id,
        layers: look.layers.map((layer) => ({
          layer,
          color: new Color(palette[layer.tint]),
          deep: new Color(palette[layer.tint === 'light' ? 'deep' : layer.tint]),
        })),
      });
    }
  }

  get(id: string | undefined): ReadyLook | null {
    return (id !== undefined && this.ready.get(id)) || null;
  }

  moment(moment: FxNamedMoment): ReadyLook | null {
    return this.get(this.visuals.moments[moment]);
  }

  /** R2.2: the skill says itself how its effect begins (`gain`), whatever kind it is. */
  beginsAlone(skillId: string): boolean {
    const skills: Readonly<Record<string, FxSkill>> = this.visuals.skills;
    return Object.hasOwn(skills, skillId) && skills[skillId]?.gain !== undefined;
  }

  /** What the skill says itself, nothing of its family. */
  own(skillId: string, part: SkillPart): ReadyLook | null {
    const skills: Readonly<Record<string, FxSkill>> = this.visuals.skills;
    return this.get(Object.hasOwn(skills, skillId) ? skills[skillId]?.[part] : undefined);
  }

  /** What a skill plays: its own look, else that of its family (an unknown family counts as a plain blow). */
  skill(skillId: string, vfx: string, part: SkillPart): ReadyLook | null {
    const { families } = this.visuals;
    const skills: Readonly<Record<string, FxSkill>> = this.visuals.skills;
    const own = Object.hasOwn(skills, skillId) ? skills[skillId] : null;
    const family = Object.hasOwn(families, vfx) ? families[vfx as SkillVfx] : families.physical;
    return this.get(own?.[part] ?? family[part]);
  }
}

/** Seconds a flying look needs for `metres`. */
export function flightSeconds(
  metres: number,
  { speed_mps, max_s }: EffectsVisuals['flight'],
): number {
  return Math.min(Math.max(metres, 0) / speed_mps, max_s);
}
