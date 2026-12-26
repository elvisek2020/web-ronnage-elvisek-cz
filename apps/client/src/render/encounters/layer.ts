/**
 * R2.4 (docs/modules/client-encounters.md): what belongs to the private fights of a zone in the 3D world: the bowl with its fire and one
 * plate, the hem of the arena while the own fight runs, the shimmer round others who fight, warm light on the arena from dusk
 * to dawn, and what the fight does with the sky: it closes with every phase, and clears once he was let go (`release`). The creature is an ordinary one (`render/mobs.ts`), its marks lie in `render/ground-marks`. Added by `features/encounters`.
 */
import type { EncounterGuide } from '@ronnage/content-schema';
import { Group, Mesh, type BufferGeometry, type MeshLambertMaterial } from 'three';
import { BOWL_RIM_M } from '../../encounters/encounter-guide';
import type { PickCandidate } from '../../util/targeting';
import {
  atmosphereOf,
  registerCarriedLight,
  registerNightLight,
  type Air,
  type Atmosphere,
} from '../atmosphere';
import type { CarriedLight } from '../atmosphere/night-lights';
import { fxGainOf, fxLightNow } from '../fx/shared';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import { QUEST_SHAPE_LOOKS, questModelGeometry, questObjectMaterial } from '../quest-models';
import type { RenderQuality } from '../render-quality';
import { SpotPlate } from '../spot-plate';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import { ArenaHem, BowlFire } from './flames';
import { Shimmer, type Shimmering } from './shimmer';

/**
 * `low` = the old fire, nothing to do; `calling` = it wants this character; `empty` = the fire is out there in the shape of somebody;
 * `quiet` = it was let go.
 */
export type BowlLook = 'low' | 'calling' | 'empty' | 'quiet';

const POWER: Readonly<Record<BowlLook, number>> = {
  low: 0.34,
  calling: 1,
  empty: 0.05,
  quiet: 0.3,
};
const LAMP: Readonly<Record<BowlLook, { color: string; intensity: number } | null>> = {
  low: { color: '#ff8a3a', intensity: 7 },
  calling: { color: '#ff9a4a', intensity: 14 },
  empty: null,
  quiet: { color: '#5ff0dc', intensity: 7 },
};
/** The fire grows and sinks (1/s). */
const FIRE_RATE = 0.9;
const CALM_RATE = 0.4;
const HEM_RATE = 0.7;
/** The hem flares up when he comes, with every phase and at the end, and sinks again (s). */
const SURGE_S = { up: 0.35, down: 2.4 } as const;
/** At the end the bowl burns turquoise and this high for a while (`POWER`, s). */
const RELEASE = { power: 2.3, holdS: 6, rate: 2.6 } as const;
/** How much of the closing sky lies over the first and the last phase. */
const SKY = [0.45, 1] as const;
/** The light he throws on the ground around him, at the first and the last phase. */
const GLOW = { color: '#ff7a2c', height: 1.5, intensity: [9, 20] } as const;
const VIEW_M = 170;
/** The bowl says what to do from here (m). */
export const BOWL_LABEL_M = 12;
const PICK = { radius: 1.15, step: 1.3, parts: 2 } as const;
/** The light of the arena ends this far behind its edge (m): nothing of it lies on the land below. */
const LIGHT_EDGE_M = 8;
/** The drawn place of somebody else follows the one of the state (1/s), a leap is a leap (m). */
const FOLLOW_RATE = 9;
const LEAP_M = 6;

/** Where the state has somebody. */
interface Placed {
  readonly id: number;
  readonly x: number;
  readonly z: number;
}

export interface EncounterStageOptions {
  /** What the plate over a bowl that calls says. */
  readonly label: string;
  /** The bowl the key would take now. */
  atHand(): number | null;
  /** Others who fight, and where the state has them. */
  fighters(): readonly Placed[];
  /** The creature of the own fight, null = nobody is there (yet). */
  guardian(): Placed | null;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

interface Bowl {
  readonly guide: EncounterGuide;
  /** Place in the guide (`PICK_IDS.encounter`). */
  readonly index: number;
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  readonly fire: BowlFire;
  look: BowlLook;
  y: number;
  power: number;
  calm: number;
  darken: { readonly look: BowlLook; readonly remove: (() => void) | null } | null;
}

export class EncounterStage implements WorldLayer {
  readonly id = 'encounters';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      return index !== null && this.plate.contains(x, y) ? PICK_IDS.encounter.id(index) : null;
    },
    nameOf: (pickId) => (this.callingAt(pickId) ? this.options.label : null),
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly shimmer = new Shimmer('#5ff0dc');
  private readonly cloak = new Shimmer('#ff7a24', false);
  private readonly plate: SpotPlate;
  private readonly atmosphere: Atmosphere | null;
  private readonly look = questObjectMaterial();
  private geometry: BufferGeometry | null = null;
  private bowls: Bowl[] = [];
  /** Arenas of all fights of the zone, also of those without a bowl (R3, the old lamp). */
  private arenas: readonly EncounterGuide[] = [];
  private hem: { readonly arena: EncounterGuide['arena']; mesh: ArenaHem | null } | null = null;
  private hemOn = false;
  private hemCalm = false;
  private hemShown = 0;
  private heat = 0;
  /** Seconds since the hem flared up; Infinity = long ago. */
  private surgeS = Infinity;
  private released: { readonly bowl: Bowl; sinceS: number } | null = null;
  private glow: { readonly light: CarriedLight; readonly heat: number } | null = null;
  private readonly others = new Map<number, { x: number; y: number; z: number }>();
  private placed = false;
  private fresh = true;
  private timeS = 100;
  private gain: number;
  private hovered: number | null = null;
  private platesHidden = false;

  constructor(
    ctx: LayerContext,
    private readonly options: EncounterStageOptions,
  ) {
    this.group.name = 'encounters';
    this.gain = fxGainOf(ctx.quality());
    this.atmosphere = atmosphereOf(ctx.scene);
    this.plate = new SpotPlate({
      id: PICK_IDS.encounterPlate.id(0),
      text: options.label,
      bodyM: QUEST_SHAPE_LOOKS.keepers_bowl.height,
    });
    this.group.add(this.shimmer.mesh, this.cloak.mesh, this.plate.label);
    ctx.scene.add(this.group);
  }

  /** The encounters of the zone, with their places in the whole guide. */
  setEncounters(encounters: readonly { readonly guide: EncounterGuide; readonly index: number }[]) {
    this.clear();
    this.arenas = encounters.map(({ guide }) => guide);
    for (const { guide, index } of encounters) {
      if (guide.object.model !== 'fire_bowl') continue;
      this.geometry ??= questModelGeometry('keepers_bowl');
      const mesh = new Mesh(this.geometry, this.look.material);
      mesh.name = `encounter:${guide.id}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(guide.object.x, 0, guide.object.z);
      const fire = new BowlFire();
      this.group.add(mesh, fire.mesh);
      const own = { look: 'low' as const, y: 0, power: 0, calm: 0, darken: null };
      this.bowls.push({ guide, index, mesh, fire, ...own });
    }
    this.placed = false;
    this.fresh = true;
    this.showSky(true);
  }

  /** `now` = it was so before the character came. */
  setBowl(id: string, look: BowlLook, now: boolean): void {
    const bowl = this.bowls.find(({ guide }) => guide.id === id);
    if (!bowl) return;
    if (bowl.look !== look) {
      bowl.look = look;
      this.showSky(now);
    }
    if (now) this.fresh = true;
  }

  /**
   * The own fight runs in this arena, null = none does. `heat` = 0 in its first phase, 1 in its last one; `news` = it became so before the
   * eyes of the character: the hem flares up.
   */
  setArena(id: string | null, heat = 0, news = false): void {
    const fight = this.arenas.find((guide) => guide.id === id);
    const arena = fight?.arena;
    // R3: no fire burns round the own shadow, the hem is the calm one of the stones.
    this.hemCalm = fight !== undefined && fight.object.model !== 'fire_bowl';
    const changed = this.hemOn !== (arena !== undefined) || this.heat !== heat;
    this.hemOn = arena !== undefined;
    this.heat = heat;
    if (arena) {
      this.released = null;
      if (news) this.surgeS = 0;
      if (this.hem?.arena !== arena) {
        this.hem?.mesh?.dispose();
        this.hem = { arena, mesh: null };
      }
    }
    if (changed) this.showSky(!news && arena !== undefined);
  }

  /** He was let go for good: the bowl burns high and turquoise, and so does the hem, once, all round. */
  release(id: string): void {
    const bowl = this.bowls.find(({ guide }) => guide.id === id);
    if (!bowl) return;
    this.released = { bowl, sinceS: 0 };
    this.surgeS = 0;
    if (this.hem?.arena !== bowl.guide.arena) {
      this.hem?.mesh?.dispose();
      this.hem = { arena: bowl.guide.arena, mesh: null };
    }
  }

  applyQuality(quality: RenderQuality): void {
    this.gain = fxGainOf(quality);
  }

  setScene(): void {
    this.placed = false;
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, focus, heightAt, keyText, self }: LayerFrame): void {
    this.timeS += this.options.calm ? 0 : dtS;
    this.look.time.value = this.timeS;
    const { gain } = fxLightNow(this.gain);
    if (!this.placed) this.place(heightAt);
    const now = this.fresh;
    this.fresh = false;
    this.surgeS += dtS;
    if (this.released) {
      this.released.sinceS += dtS;
      if (this.released.sinceS > RELEASE.holdS + SURGE_S.down * 2) this.released = null;
    }
    for (const bowl of this.bowls) this.burn(bowl, focus, now ? Infinity : dtS, gain);
    this.showHem(dtS, gain, self, heightAt);
    this.shine(dtS, gain, heightAt);
    this.showPlate(self, keyText);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.hovered = null;
    this.hemOn = false;
    this.hemShown = 0;
    this.quiet();
    if (this.hem?.mesh) this.hem.mesh.mesh.visible = false;
    this.others.clear();
    this.shimmer.update(this.timeS, this.gain, []);
    this.cloak.update(this.timeS, this.gain, []);
    this.fresh = true;
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.clear();
    this.atmosphere?.setAir([], true, this.id);
    this.plate.remove();
    this.shimmer.dispose();
    this.cloak.dispose();
    this.geometry?.dispose();
    this.look.material.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  private clear(): void {
    for (const { darken, fire, mesh } of this.bowls) {
      darken?.remove?.();
      fire.dispose();
      mesh.removeFromParent();
    }
    this.bowls = [];
    this.hem?.mesh?.dispose();
    this.hem = null;
    this.hemOn = false;
    this.hemShown = 0;
    this.quiet();
  }

  /** Nothing goes on any more: no light walks around, no hem flares. */
  private quiet(): void {
    this.heat = 0;
    this.surgeS = Infinity;
    this.released = null;
    this.glow?.light.remove();
    this.glow = null;
  }

  /** Warm light from dusk to dawn; over the own fight the sky closes, and it is clear where he was let go. `now` = it was so before. */
  private showSky(now: boolean): void {
    const airs = this.bowls.flatMap(({ guide: { arena }, look }): Air[] => {
      const at = { places: [arena], edgeM: LIGHT_EDGE_M };
      const over: Air[] =
        this.hemOn && !this.hemCalm && this.hem?.arena === arena
          ? [{ ...at, look: 'guardian', strength: SKY[0] + (SKY[1] - SKY[0]) * this.heat }]
          : look === 'quiet'
            ? [{ ...at, look: 'released' }]
            : [];
      return [{ ...at, look: 'summit' }, ...over];
    });
    this.atmosphere?.setAir(airs, now, this.id);
  }

  private place(heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    for (const bowl of this.bowls) {
      const { x, z } = bowl.guide.object;
      bowl.y = heightAt(x, z);
      bowl.mesh.position.y = bowl.y;
      bowl.fire.place(x, bowl.y + BOWL_RIM_M - 0.12, z);
      bowl.darken?.remove?.();
      bowl.darken = null;
    }
    this.hem?.mesh?.dispose();
    if (this.hem) this.hem = { arena: this.hem.arena, mesh: null };
  }

  private burn(bowl: Bowl, focus: LayerFrame['focus'], dtS: number, gain: number): void {
    const { fire, guide, look, mesh } = bowl;
    const { x, z } = guide.object;
    const near = Math.hypot(x - focus.x, z - focus.z) <= VIEW_M;
    mesh.visible = near;
    fire.mesh.visible = near;
    const to = (value: number, goal: number, by: number) =>
      value + Math.min(Math.max(goal - value, -by), by);
    const high = this.released?.bowl === bowl && this.released.sinceS < RELEASE.holdS;
    bowl.power = to(
      bowl.power,
      high ? RELEASE.power : POWER[look],
      dtS * (high ? RELEASE.rate : FIRE_RATE),
    );
    bowl.calm = high ? 1 : to(bowl.calm, look === 'quiet' ? 1 : 0, dtS * CALM_RATE);
    fire.update(this.timeS, bowl.power, bowl.calm, gain);
    if (bowl.darken?.look === look) return;
    bowl.darken?.remove?.();
    const lamp = LAMP[look];
    const y = bowl.y + BOWL_RIM_M + 0.5;
    bowl.darken = {
      look,
      remove: lamp && registerNightLight(x, y, z, lamp.color, lamp.intensity),
    };
  }

  private showHem(
    dtS: number,
    gain: number,
    self: LayerFrame['self'],
    heightAt: LayerFrame['heightAt'],
  ): void {
    const { up, down } = SURGE_S;
    const calm = this.released !== null;
    const surge =
      this.surgeS < up ? this.surgeS / up : Math.max(1 - (this.surgeS - up) / down, 0) ** 2;
    const step = dtS * HEM_RATE;
    const on = this.hemOn || (calm && surge > 0);
    this.hemShown = Math.min(Math.max(this.hemShown + (on ? step : -step), 0), 1);
    // The end is there at once, not after the hem has grown.
    if (calm) this.hemShown = Math.max(this.hemShown, surge);
    // Whoever stands at a bowl that calls may begin at any moment: the hem lies there already, without a single flame.
    const next = this.hemShown > 0 ? undefined : this.callingNear(self)?.guide.arena;
    if (next && this.hem?.arena !== next) {
      this.hem?.mesh?.dispose();
      this.hem = { arena: next, mesh: null };
    }
    if (!this.hem) return;
    if (this.hemShown === 0 && !next) {
      if (this.hem.mesh) this.hem.mesh.mesh.visible = false;
      return;
    }
    if (!this.hem.mesh) {
      this.hem.mesh = new ArenaHem(this.hem.arena, heightAt);
      this.group.add(this.hem.mesh.mesh);
    }
    this.hem.mesh.mesh.visible = true;
    const look = { shown: this.hemShown, heat: this.heat, surge, calm: calm || this.hemCalm };
    this.hem.mesh.update(this.timeS, look, gain, self);
  }

  private shine(dtS: number, gain: number, heightAt: LayerFrame['heightAt']): void {
    const fighters = this.options.fighters();
    const guardian = this.options.guardian();
    for (const id of this.others.keys())
      if (guardian?.id !== id && !fighters.some((one) => one.id === id)) this.others.delete(id);
    const share = 1 - Math.exp(-FOLLOW_RATE * dtS);
    const placed = ({ id, x, z }: Placed): Shimmering => {
      const at = this.others.get(id) ?? { x, y: 0, z };
      const far = Math.hypot(x - at.x, z - at.z) > LEAP_M;
      at.x += (x - at.x) * (far ? 1 : share);
      at.z += (z - at.z) * (far ? 1 : share);
      at.y = heightAt(at.x, at.z);
      this.others.set(id, at);
      return { id, ...at };
    };
    this.shimmer.update(this.timeS, gain, fighters.map(placed));
    const him = guardian && placed(guardian);
    this.cloak.update(this.timeS, gain, him ? [him] : []);
    this.lightHim(him);
  }

  /** He is a fire: the ground around him is lit wherever he goes. */
  private lightHim(him: Shimmering | null): void {
    if (this.glow && (!him || this.glow.heat !== this.heat)) {
      this.glow.light.remove();
      this.glow = null;
    }
    if (!him) return;
    const y = him.y + GLOW.height;
    const [low, high] = GLOW.intensity;
    this.glow ??= {
      heat: this.heat,
      light: registerCarriedLight(him.x, y, him.z, GLOW.color, low + (high - low) * this.heat),
    };
    this.glow.light.move(him.x, y, him.z);
  }

  private callingNear(self: LayerFrame['self']): Bowl | undefined {
    return this.bowls.find(
      ({ guide: { object }, look }) =>
        look === 'calling' &&
        self !== null &&
        Math.hypot(object.x - self.x, object.z - self.z) <= BOWL_LABEL_M,
    );
  }

  private callingAt(pickId: number): Bowl | undefined {
    const index = PICK_IDS.encounter.indexOf(pickId);
    return this.bowls.find((bowl) => bowl.index === index && bowl.look === 'calling');
  }

  private *candidates(): Iterable<PickCandidate> {
    for (const { guide, index, look, y } of this.bowls) {
      if (look !== 'calling') continue;
      const { x, z } = guide.object;
      for (let i = 0; i < PICK.parts; i += 1) {
        yield {
          id: PICK_IDS.encounter.id(index),
          x,
          y: y + i * PICK.step,
          z,
          radius: PICK.radius,
          height: PICK.step,
        };
      }
    }
  }

  private showPlate(self: LayerFrame['self'], keyText: () => string | null): void {
    const under = this.hovered === null ? undefined : this.callingAt(this.hovered);
    const best = this.platesHidden ? undefined : (under ?? this.callingNear(self));
    if (!best) return this.plate.hide();
    const { guide, index, y } = best;
    const key = this.options.atHand() === index ? keyText() : null;
    const { x, z } = guide.object;
    this.plate.show({ index, x, y: y + BOWL_RIM_M + 1.5, z }, key, best === under);
  }
}
