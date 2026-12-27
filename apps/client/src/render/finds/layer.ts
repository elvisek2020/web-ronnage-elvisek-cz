/**
 * P1 (docs/modules/client-finds.md): the find of the day on the sand and the shelf in Brodec with everything that was found. Drawn by the client for
 * its own character only: somebody else sees his own thing there and his own shelf. The shelf is closed ground of the map (`TIDE_SHELF` in
 * tools/map-gen), the thing on the sand is stepped over. A layer of the 3D world, added by `features/finds`.
 */
import { Group, Mesh, MeshLambertMaterial, Vector3, type BufferGeometry } from 'three';
import type { PickCandidate } from '../../util/targeting';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import { GLOW_OUT_S, QuestGlow, type GlowSource } from '../quest-glow';
import type { RenderQuality } from '../render-quality';
import { SpotPlate } from '../spot-plate';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import { sandHeapGeometry, sandThingGeometry, SAND_HEIGHT_M, SHELF, shelfGeometry } from './shapes';

export interface FindThing {
  readonly id: string;
  readonly x: number;
  readonly z: number;
}
interface Ground {
  readonly x: number;
  readonly z: number;
}

/** The thing says that it is there within this distance (m), as an object of a quest; the shelf a little earlier than a person. */
export const FIND_LABEL_M = 12;
const SHELF_LABEL_M = 7;
/** From farther away they are not drawn (m). */
const FIND_VIEW_M = 90;
const SHELF_VIEW_M = 160;
const LIGHT = '#ffe3ad';
const PICK_RADIUS_M = 0.7;
const SLOPE_M = 1.2;
/** The clock of the layer begins here: the glow knows no time below 0. */
const EPOCH_S = 100;

export interface FindThingsOptions {
  readonly findLabel: string;
  readonly shelfLabel: string;
  /** What the key would take now. */
  atHand(): 'find' | 'shelf' | null;
  /** The character digs: the bar says it, no plate. */
  digging(): boolean;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

/** Index in `PICK_IDS.find` and `PICK_IDS.findPlate`. */
const FIND = 0;
const SHELF_PICK = 1;

export class FindThings implements WorldLayer {
  readonly id = 'finds';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) =>
      this.thing && this.findPlate.contains(x, y)
        ? PICK_IDS.find.id(FIND)
        : this.shelfAt && this.shelfPlate.contains(x, y)
          ? PICK_IDS.find.id(SHELF_PICK)
          : null,
    nameOf: (pickId) => {
      const index = PICK_IDS.find.indexOf(pickId);
      if (index === FIND && this.thing) return this.options.findLabel;
      return index === SHELF_PICK && this.shelfAt ? this.options.shelfLabel : null;
    },
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true });
  private readonly glow = new QuestGlow();
  private readonly findPlate: SpotPlate;
  private readonly shelfPlate: SpotPlate;
  private thing: FindThing | null = null;
  /** The light over it; stays a moment longer than the thing. */
  private light: { bornS: number; goneS: number | null; sparks: boolean; at: Ground } | null = null;
  private body: Mesh | null = null;
  private heap: Mesh | null = null;
  private shelfAt: Ground | null = null;
  private ids: readonly string[] = [];
  private found: ReadonlySet<string> = new Set();
  private shelfMesh: Mesh | null = null;
  private timeS = EPOCH_S;
  private hovered: number | null = null;
  private platesHidden = false;
  private placed = false;
  private active = false;
  private readonly at = { find: 0, shelf: 0 };

  constructor(
    ctx: LayerContext,
    private readonly options: FindThingsOptions,
  ) {
    this.group.name = 'finds';
    this.findPlate = new SpotPlate({
      ...{ id: PICK_IDS.findPlate.id(FIND), text: options.findLabel, bodyM: SAND_HEIGHT_M },
    });
    this.shelfPlate = new SpotPlate({
      ...{ id: PICK_IDS.findPlate.id(SHELF_PICK), text: options.shelfLabel, bodyM: SHELF.height },
    });
    this.group.add(this.glow.group, this.findPlate.label, this.shelfPlate.label);
    this.applyQuality(ctx.quality());
    ctx.scene.add(this.group);
  }

  /** Null = nothing lies there. `taken` = it was dug out a moment ago: sparks. */
  setThing(thing: FindThing | null, taken = false): void {
    const { thing: last } = this;
    if (thing?.id === last?.id && thing?.x === last?.x && thing?.z === last?.z) return;
    this.thing = thing;
    this.drop('body');
    this.drop('heap');
    if (this.light) Object.assign(this.light, { goneS: this.timeS, sparks: taken });
    if (thing) {
      this.light = { bornS: this.timeS, goneS: null, sparks: false, at: thing };
      this.body = this.mesh('find:thing', sandThingGeometry(thing.id));
      this.heap = this.mesh('find:heap', sandHeapGeometry());
    }
    this.placed = false;
  }

  /** The shelf of the zone with what the character has; null = no zone with finds. */
  setShelf(at: Ground | null, ids: readonly string[], found: readonly string[]): void {
    this.shelfAt = at;
    this.ids = ids;
    this.found = new Set(found);
    this.placed = false;
  }

  applyQuality(quality: RenderQuality): void {
    this.glow.setMotion(quality.models && !this.options.calm);
  }

  setScene(): void {
    this.placed = false;
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  update({ dtS, focus, heightAt, keyText, self }: LayerFrame): void {
    this.timeS += dtS;
    const { light } = this;
    if (light && light.goneS !== null && this.timeS - light.goneS > GLOW_OUT_S) {
      this.light = null;
      this.placed = false;
    }
    const hand = this.options.atHand();
    if (!this.placed || this.active !== (hand === 'find')) this.place(heightAt, hand === 'find');
    this.glow.update(this.timeS);
    const seen = (at: Ground | null, viewM: number) =>
      at !== null && Math.hypot(at.x - focus.x, at.z - focus.z) <= viewM;
    const near = seen(this.thing, FIND_VIEW_M);
    if (this.body) this.body.visible = near;
    if (this.heap) this.heap.visible = near;
    this.glow.group.visible = seen(this.light?.at ?? null, FIND_VIEW_M);
    if (this.shelfMesh) this.shelfMesh.visible = seen(this.shelfAt, SHELF_VIEW_M);
    this.showPlate('find', this.findPlate, this.thing, FIND_LABEL_M, self, hand, keyText);
    this.showPlate('shelf', this.shelfPlate, this.shelfAt, SHELF_LABEL_M, self, hand, keyText);
  }

  collectPlates(out: NameplateRef[]): void {
    for (const plate of [this.findPlate, this.shelfPlate])
      if (plate.label.visible) out.push(plate.ref);
  }

  leave(): void {
    this.setThing(null);
    this.light = null;
    this.setShelf(null, [], []);
    this.drop('shelfMesh');
    this.glow.setSources([]);
    this.hovered = null;
    this.findPlate.hide();
    this.shelfPlate.hide();
  }

  dispose(): void {
    this.leave();
    this.findPlate.remove();
    this.shelfPlate.remove();
    this.glow.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  private mesh(name: string, geometry: BufferGeometry | null): Mesh | null {
    if (!geometry) return null;
    const mesh = new Mesh(geometry, this.material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private drop(which: 'body' | 'heap' | 'shelfMesh'): void {
    const mesh = this[which];
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    this[which] = null;
  }

  /** Everything at its height; the ground is known only now. */
  private place(heightAt: LayerFrame['heightAt'], active: boolean): void {
    this.active = active;
    if (!this.placed) {
      const { shelfAt, thing } = this;
      if (thing) {
        this.at.find = heightAt(thing.x, thing.z);
        this.body?.position.set(thing.x, this.at.find, thing.z);
        this.heap?.position.set(thing.x, this.at.find, thing.z);
      }
      this.drop('shelfMesh');
      if (shelfAt) {
        this.at.shelf = heightAt(shelfAt.x, shelfAt.z);
        const at = { ...shelfAt, y: this.at.shelf };
        this.shelfMesh = this.mesh('find:shelf', shelfGeometry(at, this.ids, this.found));
      }
    }
    this.placed = true;
    const { light } = this;
    this.glow.setSources(light ? [this.source(light, heightAt, active)] : []);
  }

  private source(
    { at: { x, z }, bornS, goneS, sparks }: NonNullable<typeof this.light>,
    heightAt: LayerFrame['heightAt'],
    active: boolean,
  ): GlowSource {
    const normal = new Vector3(
      heightAt(x - SLOPE_M, z) - heightAt(x + SLOPE_M, z),
      2 * SLOPE_M,
      heightAt(x, z - SLOPE_M) - heightAt(x, z + SLOPE_M),
    ).normalize();
    return {
      ...{ x, y: heightAt(x, z), z, normal, bornS, goneS, sparks, active },
      ...{ color: LIGHT, haloM: 1.2, haloY: 0.45, halo: 0.55, ring: 'ripple', ringM: 1.15 },
    };
  }

  private *candidates(): Iterable<PickCandidate> {
    const { shelfAt, thing } = this;
    if (thing) {
      const { x, z } = thing;
      const at = { x, y: this.at.find, z };
      yield { id: PICK_IDS.find.id(FIND), ...at, radius: PICK_RADIUS_M, height: SAND_HEIGHT_M };
    }
    if (!shelfAt) return;
    // As wide as it is: three columns beside one another.
    for (const side of [-1, 0, 1])
      yield {
        ...{ id: PICK_IDS.find.id(SHELF_PICK), x: shelfAt.x + (side * SHELF.width) / 3 },
        ...{ y: this.at.shelf, z: shelfAt.z, radius: SHELF.width / 6, height: SHELF.height },
      };
  }

  private showPlate(
    which: 'find' | 'shelf',
    plate: SpotPlate,
    at: Ground | null,
    labelM: number,
    self: LayerFrame['self'],
    hand: 'find' | 'shelf' | null,
    keyText: LayerFrame['keyText'],
  ): void {
    const index = which === 'find' ? FIND : SHELF_PICK;
    const under = this.hovered === PICK_IDS.find.id(index);
    const near = at && self && Math.hypot(at.x - self.x, at.z - self.z) <= labelM;
    if (
      !at ||
      !(near || under) ||
      this.platesHidden ||
      (which === 'find' && this.options.digging())
    )
      return plate.hide();
    const height = which === 'find' ? SAND_HEIGHT_M : SHELF.height;
    const y = this.at[which] + height + 0.15;
    plate.show({ index, x: at.x, y, z: at.z }, hand === which ? keyText() : null, under);
  }
}
