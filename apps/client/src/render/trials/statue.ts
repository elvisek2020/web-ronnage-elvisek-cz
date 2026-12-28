/**
 * HN, PV1: who stands on his place before anybody wakes him: the ninth suit of armour on a low plinth, or the stag of stone. It is the very body that will walk (`mob-figure`), only
 * nothing of it moves. While it is out there fighting the place is empty.
 */
import { Group, Mesh, type BufferGeometry } from 'three';
import { TRIAL_LOOKS, type TrialBody } from '../../encounters/trial-mobs';
import { bakedItemCatalog } from '../../inventory/item-catalog';
import { sharedAssetRegistry } from '../assets/asset-registry';
import { renderCatalog } from '../assets/catalog';
import type { MobBody } from '../figures/mob-body';
import { mobPersonOf } from '../figures/mob-person';
import { PersonMobFigure } from '../figures/person-mob-figure';
import { plain, roofMaterial } from '../figures/roofs';
import { StoneStag } from '../figures/stone-stag';
import { PropSink } from '../town/prop-sink';

/** The body of one of them without an entity of its own, null = the content does not know him. */
export function trialBody(kind: TrialBody, models: boolean): MobBody | null {
  const { color, mob, model } = TRIAL_LOOKS[kind];
  const [catalog, registry] = [renderCatalog(), sharedAssetRegistry()];
  if (kind === 'stag') return new StoneStag(model, color, { registry, catalog, models });
  const person = mobPersonOf(catalog, mob);
  if (!catalog || !person) return null;
  const items = bakedItemCatalog();
  return new PersonMobFigure(person, color, { registry, catalog, items, models, templateId: mob });
}

/** A low step of planks with a post behind: a stand for a suit of armour as in the armoury of Strážov. */
function plinth(): BufferGeometry {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.5);
  sink.cyl(0.86, 0.95, 0.14, [0, 0.07, 0], 0x6b5238, { segments: 8 });
  sink.cyl(0.74, 0.78, 0.07, [0, 0.17, 0], 0x7d6345, { segments: 8 });
  sink.cyl(0.05, 0.06, 1.7, [0, 0.95, -0.56], 0x453423, { segments: 6 });
  sink.bar([-0.42, 1.72, -0.56], [0.42, 1.72, -0.56], 0.045, 0x453423, { noAo: true });
  return plain(sink.build()!);
}
export const PLINTH_M = 0.19;
let plinthShape: BufferGeometry | null = null;

export class Statue {
  readonly group = new Group();
  private body: MobBody | null = null;
  private readonly plinth: Mesh | null;
  private readonly stand = new Group();
  private models: boolean;

  constructor(
    readonly kind: TrialBody,
    x: number,
    z: number,
    models: boolean,
  ) {
    this.models = models;
    const { heading, scale } = TRIAL_LOOKS[kind];
    this.group.name = `trials:${kind}`;
    this.group.position.set(x, 0, z);
    this.group.rotation.y = heading;
    this.stand.scale.setScalar(scale);
    this.group.add(this.stand);
    this.group.visible = false;
    if (kind === 'armour') {
      plinthShape ??= plinth();
      this.plinth = new Mesh(plinthShape, roofMaterial());
      this.plinth.castShadow = true;
      this.plinth.receiveShadow = true;
      this.stand.position.y = PLINTH_M;
      this.group.add(this.plinth);
    } else this.plinth = null;
  }

  /** Of its top over the ground (m). */
  get topM(): number {
    const { scale } = TRIAL_LOOKS[this.kind];
    return (this.body?.height ?? 1.8) * scale + this.stand.position.y;
  }

  setModels(models: boolean): void {
    this.models = models;
    this.body?.setModels(models);
  }

  place(y: number): void {
    this.group.position.y = y;
  }

  /** `there` = somebody may see the place; `home` = it stands there and does not fight. */
  update(there: boolean, home: boolean, nowMs: number): void {
    this.group.visible = there;
    if (!there) return;
    // Nothing of it is fetched for whoever may not wake it.
    if (!this.body) {
      this.body = trialBody(this.kind, this.models);
      if (this.body) this.stand.add(this.body.root);
      if (this.body?.ground) this.group.add(this.body.ground);
    }
    this.stand.visible = home;
    if (!home) return;
    this.body?.setDead(false, nowMs);
    this.body?.update(0, nowMs, 0, false, TRIAL_LOOKS[this.kind].scale, true);
  }

  dispose(): void {
    this.body?.dispose();
    this.body = null;
    this.group.removeFromParent();
  }
}
