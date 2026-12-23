/**
 * M6.3 (docs/milestones/M6.3.md §17.5, docs/modules/client-render-world.md „Lidé“): townsfolk without names,
 * so the square of Kotvín is a market and not a set of stalls. `townsfolk` of content/visuals/world.yaml; the
 * same figures and loops as the people of M6 (`figures/npc-figure.ts`), but only a picture: no plate, no
 * pick, no dialogue, nobody walks.
 *
 * `high` shows the `HIGH_TOWNSFOLK` nearest to the player within `TOWNSFOLK_M`, `medium` the nearest
 * `MEDIUM_TOWNSFOLK`, `low` nobody: the same few figures serve the square, the quay and the fish stalls.
 * Sellers come first: their stalls stand open, an open stall without a seller looks deserted (`low` covers
 * those stalls, `TownContext.residents`). At most `FULL_RATE` nearest animate every frame, only `high`
 * lets the nearest cast shadows.
 */
import {
  npcGuideLookOf,
  type AppearanceCatalog,
  type MapProp,
  type NpcGuideEntry,
  type Townsfolk as TownsfolkEntry,
} from '@ronnage/content-schema';
import { Group, type Scene } from 'three';
import type { GroundPoint } from '../npc/contracts';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { FadeIns } from './fade-in';
import { CHARACTER_CULL_CENTER_Y } from './figures/culling';
import { PersonFigure } from './figures/npc-figure';
import { resolvePersonLook, variationOf } from './figures/npc-look';
import { PASSING_ROOM_M, roomBeside } from './npc-space';
import { LOOK_AT_M } from './npcs';
import type { RenderQuality } from './render-quality';
import { angleDelta, smoothingFactor } from './smoothing';
import { SELLER_M, stallAttended } from './town/small-props';
import { worldCovered } from './world-cover';

export const HIGH_TOWNSFOLK = 6;
export const MEDIUM_TOWNSFOLK = 4;
/** A figure comes this near to the camera target and goes a little farther (m). */
export const TOWNSFOLK_M = 45;
/** Somebody shown gives the place only to one who is nearer by this much (m): no coming and going. */
export const KEEP_M = 6;
/** From a camera farther than this nobody can make them out (views from the pass, m). */
const CAMERA_M = 90;
const DROP_MARGIN_M = 8;
const FULL_RATE = 2;
const FULL_RATE_M = 18;
const SHADOWS_HIGH = 2;
const CHOOSE_INTERVAL_S = 0.3;
const STEP_RATE = 7;
/** Two who talk change their turn after about this long (s). */
const TURN_S = 6.5;

/** How many of the list a preset shows. Pure. */
export function townsfolkCount(
  quality: Pick<RenderQuality, 'models' | 'maxAnimatedFigures'>,
): number {
  if (!quality.models) return 0;
  return quality.maxAnimatedFigures > 24 ? HIGH_TOWNSFOLK : MEDIUM_TOWNSFOLK;
}

/** Who of the townsfolk serves a market stall (its goods lie open because of them). Pure. */
export function sellersOf(
  folk: readonly Pick<TownsfolkEntry, 'x' | 'z'>[],
  props: readonly Pick<MapProp, 'model' | 'x' | 'z'>[],
): boolean[] {
  const stalls = props.filter(({ model }) => model === 'market_stall');
  return folk.map((entry) => stalls.some((stall) => stallAttended(stall, [entry])));
}

/** Indices of the townsfolk that keep or get a figure: sellers, then the nearest within reach. Pure. */
export function chooseTownsfolk(
  distances: readonly number[],
  shown: (index: number) => boolean,
  count: number,
  seller: (index: number) => boolean = () => false,
): number[] {
  return distances
    .flatMap((distance, index) => {
      const here = shown(index);
      const sells = seller(index);
      // A stall within reach has its seller, who may stand on the far side of it.
      return distance <= TOWNSFOLK_M + (here ? DROP_MARGIN_M : sells ? SELLER_M : 0)
        ? [{ index, sells, rank: distance - (here ? KEEP_M : 0) }]
        : [];
    })
    .sort((a, b) => Number(b.sells) - Number(a.sells) || a.rank - b.rank || a.index - b.index)
    .slice(0, count)
    .map(({ index }) => index);
}

/** Whether the first of a pair (by id) talks now. Pure. */
export const firstTalks = (timeS: number): boolean => Math.floor(timeS / TURN_S) % 2 === 0;

/** Heading of a townsman towards the point it faces (0 = +z). */
export const townsfolkHeading = ({ x, z, face }: Pick<TownsfolkEntry, 'x' | 'z' | 'face'>) =>
  Math.atan2(face.x - x, face.z - z);

interface Townsman {
  readonly entry: TownsfolkEntry;
  readonly index: number;
  readonly heading: number;
  readonly root: Group;
  readonly at: { x: number; z: number };
  figure: PersonFigure | null;
  fullRate: boolean;
}

export interface TownsfolkOptions {
  readonly quality: RenderQuality;
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
}

export class Townsfolk {
  private readonly folk: Townsman[];
  private readonly catalog: RenderCatalog | null;
  private readonly registry: AssetRegistry;
  private readonly fadeIns = new FadeIns();
  private sellers: readonly boolean[] = [];
  private count: number;
  private shadows: number;
  private chooseInS = 0;
  private timeS = 0;

  constructor(
    private readonly scene: Scene,
    options: TownsfolkOptions,
  ) {
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.registry = options.registry ?? sharedAssetRegistry();
    this.count = townsfolkCount(options.quality);
    this.shadows = this.count > MEDIUM_TOWNSFOLK ? SHADOWS_HIGH : 0;
    this.folk = (this.catalog?.visuals.world.townsfolk ?? []).map((entry, index) => {
      const root = new Group();
      root.name = `townsfolk:${entry.id}`;
      root.visible = false;
      const heading = townsfolkHeading(entry);
      root.rotation.y = heading;
      this.scene.add(root);
      return {
        entry,
        index,
        heading,
        root,
        at: { x: entry.x, z: entry.z },
        figure: null,
        fullRate: false,
      };
    });
  }

  /** The props of the zone: whoever stands at a market stall is shown before the others. */
  setProps(props: readonly Pick<MapProp, 'model' | 'x' | 'z'>[]): void {
    this.sellers = sellersOf(
      this.folk.map(({ entry }) => entry),
      props,
    );
    this.chooseInS = 0;
  }

  setQuality(quality: RenderQuality): void {
    this.count = townsfolkCount(quality);
    this.shadows = this.count > MEDIUM_TOWNSFOLK ? SHADOWS_HIGH : 0;
    this.chooseInS = 0;
  }

  /**
   * Every frame: `focus` = the camera target, `self` = drawn place of the own character or null, `camera` =
   * where the camera stands.
   */
  update(
    dtS: number,
    nowMs: number,
    heightAt: (x: number, z: number) => number,
    focus: GroundPoint,
    self: GroundPoint | null,
    camera: GroundPoint = focus,
  ): void {
    this.timeS += dtS;
    this.chooseInS -= dtS;
    if (this.chooseInS <= 0) {
      this.chooseInS = CHOOSE_INTERVAL_S;
      this.choose(focus, camera, nowMs);
    }
    let builds = worldCovered() ? Number.POSITIVE_INFINITY : 1;
    for (const townsman of this.folk) {
      const { entry, figure, root, at, heading, index } = townsman;
      if (!figure) continue;
      const wanted = roomBeside(entry, heading, self, PASSING_ROOM_M, anywhere);
      const step = smoothingFactor(dtS, STEP_RATE);
      at.x += (wanted.x - at.x) * step;
      at.z += (wanted.z - at.z) * step;
      root.position.set(at.x, heightAt(at.x, at.z), at.z);
      if (entry.talks_to !== undefined) {
        figure.setTalking(firstTalks(this.timeS) === entry.id < entry.talks_to);
      }
      const mayBuild = figure.buildPending && builds > 0;
      if (mayBuild) builds -= 1;
      const near = self !== null && Math.hypot(self.x - at.x, self.z - at.z) <= LOOK_AT_M;
      figure.update(dtS, nowMs, {
        full: townsman.fullRate,
        lookYaw: near ? angleDelta(heading, Math.atan2(self.x - at.x, self.z - at.z)) : null,
        mayBuild,
      });
      this.fadeIns.apply(index, root, null, nowMs);
    }
  }

  /** With the interval of the other figures: who animates every frame and casts a shadow. */
  assignLod(
    focus: GroundPoint,
    onScreen: (x: number, y: number, z: number) => boolean,
    shadows: boolean,
  ): void {
    this.folk
      .filter(({ figure }) => figure !== null)
      .map((townsman) => {
        const { at, root } = townsman;
        return {
          townsman,
          distance: Math.hypot(at.x - focus.x, at.z - focus.z),
          visible: onScreen(at.x, root.position.y + CHARACTER_CULL_CENTER_Y, at.z),
        };
      })
      .sort((a, b) => Number(b.visible) - Number(a.visible) || a.distance - b.distance)
      .forEach(({ townsman, distance, visible }, rank) => {
        townsman.fullRate = visible && rank < FULL_RATE && distance <= FULL_RATE_M;
        townsman.figure?.setCastShadow(shadows && visible && rank < this.shadows);
      });
  }

  /** Figures near a point that are not on the screen yet (loading screen, M4.15). */
  loadingNear(x: number, z: number, radius: number): number {
    if (this.chooseInS <= 0 && this.count > 0) return this.folk.length;
    return this.folk.filter(
      ({ at, figure }) =>
        figure !== null && !figure.bodyShown && Math.hypot(at.x - x, at.z - z) <= radius,
    ).length;
  }

  stats(): { figures: number; models: number } {
    const shown = this.folk.flatMap(({ figure }) => (figure ? [figure] : []));
    return { figures: shown.length, models: shown.filter((figure) => figure.modelShown).length };
  }

  clear(): void {
    for (const townsman of this.folk) {
      this.drop(townsman);
      townsman.root.removeFromParent();
    }
  }

  private choose(focus: GroundPoint, camera: GroundPoint, nowMs: number): void {
    const { catalog } = this;
    if (!catalog) return;
    const wanted = new Set(
      chooseTownsfolk(
        this.folk.map(({ entry: { x, z } }) =>
          Math.hypot(x - camera.x, z - camera.z) > CAMERA_M
            ? Number.POSITIVE_INFINITY
            : Math.hypot(x - focus.x, z - focus.z),
        ),
        (index) => this.folk[index]?.figure !== null,
        this.count,
        (index) => this.sellers[index] === true,
      ),
    );
    for (const townsman of this.folk) {
      const { entry, index, root } = townsman;
      if (!wanted.has(index)) this.drop(townsman);
      else if (!townsman.figure) {
        townsman.figure = new PersonFigure(personLookOf(entry, catalog), {
          registry: this.registry,
          catalog,
          models: true,
          variation: variationOf(entry.id),
        });
        townsman.figure.setCastShadow(false);
        root.add(townsman.figure.root);
        root.visible = true;
        root.scale.setScalar(1);
        if (!worldCovered()) this.fadeIns.begin(index, nowMs);
      }
    }
  }

  private drop(townsman: Townsman): void {
    townsman.figure?.dispose();
    townsman.figure = null;
    townsman.root.visible = false;
    Object.assign(townsman.at, { x: townsman.entry.x, z: townsman.entry.z });
    this.fadeIns.forget(townsman.index);
  }
}

const anywhere = () => false;

function personLookOf(entry: TownsfolkEntry, catalog: RenderCatalog) {
  const appearance: AppearanceCatalog = catalog.appearance;
  const person: Pick<NpcGuideEntry, 'id' | 'look' | 'idle'> = {
    id: entry.id,
    look: npcGuideLookOf(entry.look, appearance),
    idle: entry.idle,
  };
  return resolvePersonLook(catalog, person);
}
