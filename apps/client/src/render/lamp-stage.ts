/**
 * R3 (docs/modules/client-answers.md): the old lamp of the trial in the 3D world: one plate over it and warm threads round it while it has a question for
 * this character. The post with its light is an ordinary prop of the map. Added by `features/lamp`.
 */
import { Group } from 'three';
import type { PickCandidate } from '../util/targeting';
import { Shimmer } from './encounters/shimmer';
import { fxGainOf, fxLightNow } from './fx/shared';
import type { NameplateRef } from './nameplate-declutter';
import { PICK_IDS } from './pick-ids';
import type { RenderQuality } from './render-quality';
import { SpotPlate } from './spot-plate';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from './world-layer';

/** Height of the post (m), its light at the top. */
const POST_M = 2.9;
const PICK = { radius: 0.75, step: 1, parts: 3 } as const;
/** Its name shows from here (m). */
export const LAMP_LABEL_M = 12;
const VIEW_M = 90;
/** The warm white of the light of friends (`palettes.lantern`). */
const THREADS = '#ffdf9f';

export interface LampPlace {
  /** Place in the guide (`PICK_IDS.encounter`). */
  readonly index: number;
  readonly x: number;
  readonly z: number;
}
export interface LampStageOptions {
  readonly label: string;
  /** The lamp of the zone while it asks this character, null = it is an ordinary lamp. */
  asks(): LampPlace | null;
  /** The key would open the card now. */
  atHand(): boolean;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

export class LampStage implements WorldLayer {
  readonly id = 'lamp';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) =>
      this.plate.index !== null && this.plate.contains(x, y)
        ? PICK_IDS.encounter.id(this.plate.index)
        : null,
    nameOf: (pickId) => (this.isLamp(pickId) ? this.options.label : null),
    setHovered: (pickId) => void (this.hovered = pickId !== null && this.isLamp(pickId)),
  };
  private readonly group = new Group();
  private readonly plate: SpotPlate;
  private readonly threads = new Shimmer(THREADS, false);
  private lamp: (LampPlace & { readonly y: number }) | null = null;
  private hovered = false;
  private platesHidden = false;
  private gain: number;
  private timeS = 40;

  constructor(
    { quality, scene }: Pick<LayerContext, 'quality' | 'scene'>,
    private readonly options: LampStageOptions,
  ) {
    this.group.name = 'lamp';
    this.gain = fxGainOf(quality());
    this.plate = new SpotPlate({
      id: PICK_IDS.encounterPlate.id(1),
      text: options.label,
      bodyM: POST_M,
    });
    this.group.add(this.plate.label, this.threads.mesh);
    scene.add(this.group);
  }

  applyQuality(quality: RenderQuality): void {
    this.gain = fxGainOf(quality);
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, focus, heightAt, keyText, self }: LayerFrame): void {
    this.timeS += this.options.calm ? 0 : dtS;
    const at = this.options.asks();
    this.lamp = at && { ...at, y: heightAt(at.x, at.z) };
    const { lamp } = this;
    const near = lamp !== null && Math.hypot(lamp.x - focus.x, lamp.z - focus.z) <= VIEW_M;
    const { gain } = fxLightNow(this.gain);
    this.threads.update(this.timeS, gain, near ? [{ ...lamp, id: lamp.index }] : []);
    const metres = lamp && self ? Math.hypot(lamp.x - self.x, lamp.z - self.z) : Infinity;
    if (!lamp || this.platesHidden || (metres > LAMP_LABEL_M && !this.hovered)) {
      this.plate.hide();
      return;
    }
    const key = this.options.atHand() ? keyText() : null;
    this.plate.show({ ...lamp, y: lamp.y + POST_M + 0.5 }, key, this.hovered);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.lamp = null;
    this.hovered = false;
    this.threads.update(this.timeS, this.gain, []);
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.plate.remove();
    this.threads.dispose();
    this.group.removeFromParent();
  }

  private isLamp(pickId: number): boolean {
    return this.lamp !== null && PICK_IDS.encounter.indexOf(pickId) === this.lamp.index;
  }

  private *candidates(): Iterable<PickCandidate> {
    if (!this.lamp) return;
    const { index, x, y, z } = this.lamp;
    for (let i = 0; i < PICK.parts; i += 1)
      yield {
        ...{ id: PICK_IDS.encounter.id(index), x, y: y + i * PICK.step, z },
        ...{ radius: PICK.radius, height: PICK.step },
      };
  }
}
