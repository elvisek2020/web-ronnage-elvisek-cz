/**
 * M6.5 (ADR 0083, docs/modules/client-chest.md): the chest beside every keeper in the 3D world. A layer of its own (`world-layer.ts`),
 * not a piece of the workplace: workplaces are missing on `low` and with a keeper who has none, come only with the drawn people
 * and cannot be clicked. Iron-blue bands and the plate „Úschova“ tell it from the story chest of „Truhla v olšinách“, which is
 * the same model. Decoration: the map and its collision know nothing of it.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  MathUtils,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Vector3,
  type BufferAttribute,
} from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { icon } from '../ui/icons';
import '../ui/styles/npc-plate.css';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { patchShadeFill } from './figures/shade-fill';
import { isPlateShown, type NameplateRef, type OwnedNameplateRef } from './nameplate-declutter';
import { chestPlace } from './npc-kits';
import { PICK_IDS } from './pick-ids';
import type { RenderQuality } from './render-quality';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from './world-layer';
import { templateParts } from './world/model-instances';

const MODEL = 'asset.kit_chest';
/** The model is 1.27 m wide: a little less stands beside a person without touching him. */
const SCALE = 0.86;
const HEIGHT_M = 0.72 * SCALE;
/** Drawn up to here (m), as far as the people of `high`, with a margin before it goes. */
const CHEST_VIEW_M = 80;
const KEEP_M = 88;
/** Its front looks a little past the keeper, to whoever comes to him. */
const TURN_DEG = 14;
const PICK_RADIUS_M = 0.6;
const PLATE_GAP_M = 0.25;
/** Like the workplaces: told apart at night, not shining. */
const NIGHT_FILL = 0.5;

const IRON = new Color('#7c90a8');
/** Bronze and iron of the model are nearly grey, wood is not: below this spread of a colour (share of its brightest part) it is metal. */
const METAL_SPREAD = 0.3;

type Keeper = Pick<NpcGuideEntry, 'id' | 'x' | 'z' | 'heading' | 'kit' | 'chest'>;

interface Piece {
  readonly geometry: BufferGeometry;
  readonly matrix?: Matrix4;
  /** Null = the own vertex colours of the model. */
  readonly color: string | null;
}

/** One mesh out of the pieces, with the metal of the model in iron blue. */
function merged(pieces: readonly Piece[]): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const point = new Vector3();
  const shade = new Color();
  for (const { geometry: source, matrix = new Matrix4(), color: own } of pieces) {
    const geometry = source.index ? source.toNonIndexed() : source;
    const positions = geometry.getAttribute('position') as BufferAttribute;
    const normals = geometry.getAttribute('normal') as BufferAttribute;
    const colors = geometry.getAttribute('color') as BufferAttribute | undefined;
    for (let i = 0; i < positions.count; i += 1) {
      point.fromBufferAttribute(positions, i).applyMatrix4(matrix);
      position.push(point.x, point.y, point.z);
      point.fromBufferAttribute(normals, i).transformDirection(matrix);
      normal.push(point.x, point.y, point.z);
      if (own !== null) shade.set(own);
      else if (colors) {
        shade.fromBufferAttribute(colors, i);
        const [least, most] = [
          Math.min(shade.r, shade.g, shade.b),
          Math.max(shade.r, shade.g, shade.b),
        ];
        if (most > 0 && (most - least) / most < METAL_SPREAD) {
          shade.copy(IRON).multiplyScalar(most * 1.5);
        }
      } else shade.set('#6b4a2b');
      color.push(shade.r, shade.g, shade.b);
    }
    if (geometry !== source) geometry.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** The chest without a model (`low`, and when the model cannot be loaded), as big as it: box, round lid, bands, lock. */
export function plainChest(): BufferGeometry {
  const at = (geometry: BufferGeometry, x: number, y: number, z: number, color: string) => ({
    geometry,
    matrix: new Matrix4().makeTranslation(x, y, z),
    color,
  });
  const round = (radius: number, width: number) =>
    new CylinderGeometry(radius, radius, width, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2);
  const bands = [-0.36, 0.36].flatMap((x) => [
    at(new BoxGeometry(0.09, 0.4, 0.7), x, 0.2, 0, '#4f6478'),
    at(round(0.35, 0.09), x, 0.36, 0, '#4f6478'),
  ]);
  const pieces = [
    at(new BoxGeometry(1.1, 0.38, 0.66), 0, 0.19, 0, '#6d4a2c'),
    at(round(0.33, 1.1), 0, 0.36, 0, '#7c5533'),
    ...bands,
    at(new BoxGeometry(1.12, 0.05, 0.69), 0, 0.37, 0, '#43576b'),
    at(new BoxGeometry(0.17, 0.2, 0.05), 0, 0.35, 0.35, '#a3b3c2'),
  ];
  const geometry = merged(pieces);
  for (const piece of pieces) piece.geometry.dispose();
  return geometry;
}

interface Chest {
  readonly keeperId: string;
  readonly index: number;
  readonly x: number;
  readonly z: number;
  readonly mesh: Mesh<BufferGeometry, MeshLambertMaterial>;
  readonly label: CSS2DObject;
  readonly element: HTMLElement;
  readonly ref: OwnedNameplateRef & { slide: { bodyM: number; keep: boolean; widthM: number } };
  /** Near enough to be drawn, also while its model is on the way. */
  near: boolean;
}

export class Chests implements WorldLayer {
  readonly id = 'chests';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (clientX, clientY) => this.plateAt(clientX, clientY),
    nameOf: (pickId) =>
      PICK_IDS.chest.indexOf(pickId) === null ? null : this.ctx.t('ui.chest.place'),
    setHovered: (pickId) => this.setHovered(pickId),
  };
  private chests: Chest[] = [];
  private keepers: readonly Keeper[] | null = null;
  private readonly plain = plainChest();
  private model: BufferGeometry | null = null;
  /** The model is on its way; `failed` = the plain one stays. */
  private loading: 'no' | 'yes' | 'failed' = 'no';
  private readonly material = new MeshLambertMaterial({
    name: 'keeper_chest',
    vertexColors: true,
  });
  private quality: RenderQuality;
  private hidden = false;
  private hovered: number | null = null;
  private gone = false;

  constructor(
    private readonly ctx: Pick<LayerContext, 'scene' | 't' | 'quality'>,
    private readonly registry: AssetRegistry = sharedAssetRegistry(),
  ) {
    this.quality = ctx.quality();
    patchShadeFill(this.material, NIGHT_FILL);
  }

  /** The people of the zone; who keeps no chests is skipped. The same list again changes nothing. */
  setKeepers(people: readonly Keeper[]): void {
    if (people === this.keepers) return;
    this.clear();
    this.keepers = people;
    this.chests = people
      .filter(({ chest }) => chest)
      .slice(0, PICK_IDS.chest.count)
      .map((keeper, index) => this.create(keeper, index));
    this.dress();
  }

  /** The keeper behind a pick id, null = no chest. */
  keeperOf(pickId: number): string | null {
    const index = PICK_IDS.chest.indexOf(pickId);
    return index === null ? null : (this.chests[index]?.keeperId ?? null);
  }

  /** Where the chest of a keeper stands and where its front looks, null = he has none. */
  placeOf(keeperId: string): { x: number; z: number; heading: number } | null {
    const chest = this.chests.find((one) => one.keeperId === keeperId);
    return chest ? { x: chest.x, z: chest.z, heading: chest.mesh.rotation.y } : null;
  }

  applyQuality(quality: RenderQuality): void {
    this.quality = quality;
    this.dress();
  }

  setPlatesHidden(hidden: boolean): void {
    this.hidden = hidden;
  }

  update({ heightAt, self, focus }: Pick<LayerFrame, 'heightAt' | 'self' | 'focus'>): void {
    for (const chest of this.chests) {
      const { mesh, label, x, z } = chest;
      chest.near = Math.hypot(x - focus.x, z - focus.z) <= (chest.near ? KEEP_M : CHEST_VIEW_M);
      if (chest.near) this.load();
      mesh.visible = chest.near && this.dressed;
      label.visible =
        mesh.visible &&
        !this.hidden &&
        self !== null &&
        nameplateVisible(Math.hypot(x - self.x, z - self.z));
      if (!mesh.visible) continue;
      const y = heightAt(x, z);
      mesh.position.set(x, y, z);
      label.position.set(x, y + HEIGHT_M + PLATE_GAP_M, z);
    }
  }

  collectPlates(out: NameplateRef[]): void {
    for (const { label, ref } of this.chests) if (label.visible) out.push(ref);
  }

  loadingNear(x: number, z: number, radiusM: number): number {
    if (this.dressed) return 0;
    return this.chests.filter((chest) => Math.hypot(chest.x - x, chest.z - z) <= radiusM).length;
  }

  leave(): void {
    this.setHovered(null);
    for (const chest of this.chests) {
      chest.near = chest.mesh.visible = chest.label.visible = false;
      chest.element.remove();
    }
  }

  dispose(): void {
    this.gone = true;
    this.clear();
    this.plain.dispose();
    this.model?.dispose();
    this.material.dispose();
  }

  private clear(): void {
    for (const { mesh, label } of this.chests) {
      mesh.removeFromParent();
      label.removeFromParent();
    }
    this.chests = [];
    this.hovered = null;
  }

  /** Asked for with the first chest in sight. */
  private load(): void {
    if (!this.quality.models || this.loading !== 'no') return;
    this.loading = 'yes';
    this.registry
      .model(MODEL)
      .then((model) => {
        if (this.gone) return;
        this.model = merged(
          templateParts(model.scene).map(({ geometry, matrix }) => ({
            geometry,
            matrix,
            color: null,
          })),
        );
        this.model.scale(SCALE, SCALE, SCALE);
      })
      .catch(() => {
        this.loading = 'failed';
      })
      .finally(() => {
        if (!this.gone) this.dress();
      });
  }

  /** Model or plain one, by the preset and by what is loaded. */
  private dress(): void {
    const { models, shadows } = this.quality;
    const geometry = (models && this.model) || this.plain;
    for (const { mesh } of this.chests) {
      mesh.geometry = geometry;
      mesh.castShadow = shadows;
    }
  }

  /** With models nothing stands in for the one that is on its way (M4.15). */
  private get dressed(): boolean {
    return !this.quality.models || this.model !== null || this.loading === 'failed';
  }

  private *candidates(): Iterable<PickCandidate> {
    for (const { mesh, index, x, z } of this.chests) {
      if (!mesh.visible) continue;
      yield {
        id: PICK_IDS.chest.id(index),
        x,
        y: mesh.position.y,
        z,
        radius: PICK_RADIUS_M,
        height: HEIGHT_M,
      };
    }
  }

  private plateAt(clientX: number, clientY: number): number | null {
    for (const { label, element, index } of this.chests) {
      if (!label.visible || !element.isConnected || !isPlateShown(element)) continue;
      const { left, right, top, bottom } = element.getBoundingClientRect();
      if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom)
        return PICK_IDS.chest.id(index);
    }
    return null;
  }

  private setHovered(pickId: number | null): void {
    if (pickId === this.hovered) return;
    this.hovered = pickId;
    for (const { element, index } of this.chests)
      element.classList.toggle('npc-plate--hover', PICK_IDS.chest.id(index) === pickId);
  }

  private create(keeper: Keeper, index: number): Chest {
    const { x, z, side } = chestPlace(keeper);
    const mesh = new Mesh(this.plain, this.material);
    mesh.name = `chest:${keeper.id}`;
    mesh.visible = false;
    mesh.receiveShadow = true;
    mesh.rotation.y = keeper.heading - side * MathUtils.degToRad(TURN_DEG);
    const words = document.createElement('span');
    words.textContent = this.ctx.t('ui.chest.place');
    const role = document.createElement('div');
    role.className = 'npc-plate__role';
    role.append(icon('chest', 'npc-plate__icon'), words);
    const body = document.createElement('div');
    body.className = 'npc-plate__body';
    body.append(role);
    const element = document.createElement('div');
    element.className = 'nameplate npc-plate npc-plate--chest';
    element.setAttribute('data-testid', 'keeper-chest');
    element.append(body);
    const label = new CSS2DObject(element);
    label.name = `chest-plate:${keeper.id}`;
    label.center.set(0.5, 1);
    label.visible = false;
    this.ctx.scene.add(mesh, label);
    return {
      keeperId: keeper.id,
      index,
      x,
      z,
      mesh,
      label,
      element,
      ref: {
        id: PICK_IDS.chest.id(index),
        object: label,
        element,
        extraLeftPx: 0,
        sizeKey: 0,
        bodyRadiusM: 0.6,
        slide: { bodyM: HEIGHT_M, keep: false, widthM: 1.1 },
      },
      near: false,
    };
  }
}
