/**
 * M5 (docs/milestones/M5.md §9, §10.1): ground drops. One small procedural low-poly figure per
 * `state.loot` entry – a tied sack for items, a little stack of coins for money – tinted and
 * gently glowing in the rarity colour (rare and epic drops also get a faint light column), bobbing
 * and turning slowly. Above it a DOM label (CSS2D, the shared nameplate declutter keeps labels
 * apart): rarity colour for drops the own character may pick up, grey „(cizí)“ for another
 * player's protected drop. By default only own pickable drops within the nameplate distance show a
 * label; holding Alt shows every label (`keydown`/`keyup` of AltLeft/AltRight, reset on blur).
 *
 * A left click on a label calls the pickup hook (`setLabelClick`, the app wires `pickupAt`); labels
 * live in the label layer above the canvas, so the left press never reaches the ground
 * (`pointer.ts`). A right press is left to bubble: the label carries `data-loot-id`
 * (`LOOT_LABEL_ID_ATTRIBUTE`), so `pointer.ts` turns a right click on it into `interact` (pickup),
 * a right drag from it into the camera turn, and suppresses the browser menu.
 * `pickCandidates()` / `WorldView.lootIdAt(ndcX, ndcY)` are the raycast hook for the M4.8 click
 * handlers; the click pick (`WorldView.pick`) only offers drops the own character may pick up
 * (`mineOnly`), so a click on another player's protected drop falls through to the ground or the
 * creature behind it (docs/modules/client-inventory.md).
 *
 * M4.10 (docs/milestones/M4.10.md §8.2, `render/loot-beams.ts`): every drop gets a glowing ring on
 * the ground and, on `medium`/`high`, a rarity-coloured light beam (replacing the M5 rare/epic
 * column); `low` draws no beam and keeps the figure still (`lootMotion`). Another player's
 * protected drop is dimmed; a drop in its last seconds (`expiring`) blinks and fades (beam, ring
 * and label). Labels are larger, and every drop within `ItemCatalog.loot.labelRadiusM` of the own
 * character shows its label without Alt.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  type Scene,
} from 'three';
import type { Translate } from '../i18n/translator';
import {
  isMine,
  isMoney,
  lootLabel,
  lootLabelHints,
  lootLabelVisible,
  rarityColor,
} from '../inventory/loot-model';
import type { LootSnapshot } from '../net/zone-state';
import { LOOT_LABEL_ID_ATTRIBUTE, type PickCandidate } from '../util/targeting';
import {
  expiryFade,
  expiryLabelOpacity,
  layRingOnGround,
  LootMarkers,
  markerTone,
  type LootMarkerQuality,
  type MarkerTone,
} from './loot-beams';
import { WorldLabel } from './label-layer';
import { floatAt } from './tide/surface';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';
import { drawOnceCovered } from './warm-draw';

/** Label height above the ground (m). */
const LABEL_Y = 0.75;
/** Bob amplitude (m) and speed (rad/s); turning speed (rad/s). */
const BOB_M = 0.04;
const BOB_RATE = 2.2;
const TURN_RATE = 0.6;
/** P1: a drop on the sea lies this far over the water, and its ring is drawn after it (else as `LootMarkers.ring` says). */
const FLOAT_M = 0.02;
const RING_ORDER = 1;
/** Glow strength of the emissive tint per rarity. */
const GLOW: Readonly<Record<string, number>> = {
  common: 0.12,
  uncommon: 0.3,
  rare: 0.45,
  epic: 0.6,
};
/**
 * Fallback warning time (s) for the fade of an expiring drop when the build has no item catalog
 * (tests); the real value is `ItemCatalog.loot.expiryWarningS` (balance.yaml).
 */
const FALLBACK_EXPIRY_WARNING_S = 5;
/** The warning is seen this much late at the most (s). */
const EXPIRED_SLACK_S = 0.4;
/** Pick volume of a drop (m). */
const PICK_RADIUS = 0.35;
const PICK_HEIGHT = 0.5;

// Shared geometries (page lifetime, a few tiny buffers).
const geometries = {
  sack: new DodecahedronGeometry(0.2, 0),
  neck: new ConeGeometry(0.08, 0.14, 6),
  coin: new CylinderGeometry(0.1, 0.1, 0.035, 10),
};
const SACK_COLOR = new Color('#8a6a45');
const COIN_COLOR = new Color('#d9b45a');

interface MaterialSet {
  body: MeshLambertMaterial;
}

interface LootFigure {
  root: Group;
  body: Group;
  label: WorldLabel;
  element: HTMLElement;
  plate: OwnedNameplateRef;
  last: LootSnapshot;
  phase: number;
  x: number;
  z: number;
  y: number;
  /** M4.10: ground ring (always) and light beam (quality `lootBeams`, else null). */
  ring: Mesh;
  /** M6.2: ground height the ring was last laid at; null = not yet (drops do not move). */
  ringLaidAtY: number | null;
  beam: Mesh | null;
  tone: MarkerTone;
  /** M4.10: frame time (s) when `expiring` was first seen, null while not expiring. */
  expiringSinceS: number | null;
}

function isTextField(element: HTMLElement): boolean {
  return (
    element.isContentEditable ||
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  );
}

export interface LootFiguresOptions {
  catalog: ItemCatalog | null;
  /** M4.10: beams and motion from the graphics preset (default: both on, like `high`). */
  quality?: LootMarkerQuality;
  /** Window for the Alt key listener (tests: a fake target); null = no listener. */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
}

export class LootFigures {
  private readonly figures = new Map<number, LootFigure>();
  private readonly materials = new Map<string, MaterialSet>();
  private selfId: number | null = null;
  private altHeld = false;
  private onLabelClick: ((id: number) => void) | null = null;
  private readonly unbindKeys: () => void;
  private readonly catalog: ItemCatalog | null;
  private readonly markers: LootMarkers;
  private readonly warmUp = new Group();
  private quality: LootMarkerQuality;
  /** Frame clock (s): blink phase and expiry fades. */
  private timeS = 0;
  private readonly warningS: number;
  private readonly nearRadiusM: number;

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
    options: LootFiguresOptions,
  ) {
    this.catalog = options.catalog;
    this.quality = options.quality ?? { beams: true, motion: true };
    this.warningS = options.catalog?.loot.expiryWarningS ?? FALLBACK_EXPIRY_WARNING_S;
    this.nearRadiusM = options.catalog?.loot.labelRadiusM ?? 0;
    this.markers = new LootMarkers((rarity) => rarityColor(this.catalog, rarity));
    // Never seen: their shaders are made behind the loading screen, not when the first creature of a fight falls.
    this.warmUp.visible = false;
    this.warmUp.add(this.markers.beam('common', 'normal'), this.markers.ring('common', 'normal'));
    for (const mesh of this.warmUp.children) {
      mesh.name = 'loot-warm-up';
      drawOnceCovered(mesh as Mesh);
    }
    scene.add(this.warmUp);
    const target =
      options.keyTarget === undefined
        ? typeof window === 'undefined'
          ? null
          : window
        : options.keyTarget;
    this.unbindKeys = target ? this.bindAlt(target) : () => {};
  }

  get count(): number {
    return this.figures.size;
  }

  has(id: number): boolean {
    return this.figures.has(id);
  }

  snapshot(id: number): LootSnapshot | null {
    return this.figures.get(id)?.last ?? null;
  }

  /** Its warning has run out: when it goes now, nobody took it. */
  expired(id: number): boolean {
    const since = this.figures.get(id)?.expiringSinceS ?? null;
    return since !== null && this.timeS - since >= this.warningS - EXPIRED_SLACK_S;
  }

  /** M4.10: the marker quality now (tests). */
  get markerQuality(): LootMarkerQuality {
    return this.quality;
  }

  /** M4.10: number of beam meshes drawn (tests; 0 on `low`). */
  get beamCount(): number {
    let count = 0;
    for (const figure of this.figures.values()) if (figure.beam) count += 1;
    return count;
  }

  /** M4.10: the marker tone of a drop (tests). */
  toneOf(id: number): MarkerTone | null {
    return this.figures.get(id)?.tone ?? null;
  }

  /** M4.10: label shown now (tests). */
  labelVisible(id: number): boolean {
    return this.figures.get(id)?.label.visible === true;
  }

  /** M4.10: graphics preset changed: add or remove the beams, start or stop the motion. */
  setQuality(quality: LootMarkerQuality): void {
    if (quality.beams === this.quality.beams && quality.motion === this.quality.motion) return;
    this.quality = quality;
    for (const figure of this.figures.values()) {
      if (quality.beams && !figure.beam) {
        figure.beam = this.markers.beam(figure.last.rarity, figure.tone);
        figure.root.add(figure.beam);
      } else if (!quality.beams && figure.beam) {
        figure.root.remove(figure.beam);
        figure.beam = null;
      }
      if (!quality.motion) {
        figure.body.position.y = 0;
        figure.body.rotation.y = 0;
      }
    }
  }

  /** Label clicks call this (the app: `InventoryController.pickupAt`). */
  setLabelClick(handler: ((id: number) => void) | null): void {
    this.onLabelClick = handler;
  }

  /** The own entity id (whose drops are "mine"). */
  setSelf(id: number | null): void {
    if (id === this.selfId) return;
    this.selfId = id;
    for (const figure of this.figures.values()) {
      this.writeLabel(figure);
      this.writeTone(figure);
    }
  }

  /** Alt held: every label is shown. */
  setAltHeld(held: boolean): void {
    this.altHeld = held;
  }

  upsert(loot: LootSnapshot): void {
    const figure = this.figures.get(loot.id);
    if (!figure) {
      this.add(loot);
      return;
    }
    const before = figure.last;
    figure.last = { ...loot };
    if (loot.expiring && figure.expiringSinceS === null) figure.expiringSinceS = this.timeS;
    if (!loot.expiring) figure.expiringSinceS = null;
    if (
      before.ownerId !== loot.ownerId ||
      before.isProtected !== loot.isProtected ||
      before.qty !== loot.qty ||
      before.expiring !== loot.expiring
    ) {
      this.writeLabel(figure);
      this.writeTone(figure);
    }
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    figure.label.removeFromParent();
    this.scene.remove(figure.root);
    this.figures.delete(id);
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
  }

  dispose(): void {
    this.clear();
    this.warmUp.removeFromParent();
    this.unbindKeys();
    for (const set of this.materials.values()) set.body.dispose();
    this.materials.clear();
    this.markers.dispose();
  }

  /** Every frame: bob and turn, place on the terrain, label visibility. */
  update(
    dtS: number,
    heightAt: (x: number, z: number) => number,
    focus: { x: number; z: number } | null,
  ): void {
    this.timeS += dtS;
    this.markers.update(this.timeS);
    const motion = this.quality.motion;
    for (const figure of this.figures.values()) {
      const ground = heightAt(figure.x, figure.z);
      // P1: at high water it lies on the sea over the shoals; it does not drift.
      const float = floatAt(this.scene, figure.x, figure.z, ground);
      figure.y = float === null ? ground : float + FLOAT_M;
      figure.root.position.set(figure.x, figure.y, figure.z);
      // Again only when the ground changed under the drop (the zone's terrain arrived later).
      if (figure.ringLaidAtY !== figure.y) {
        const { y } = figure;
        layRingOnGround(figure.ring, figure.x, figure.z, float === null ? heightAt : () => y);
        // Over the water, which is drawn after the ground.
        figure.ring.renderOrder = float === null ? RING_ORDER : 3;
        figure.ringLaidAtY = figure.y;
      }
      if (motion) {
        figure.phase = (figure.phase + dtS * BOB_RATE) % (Math.PI * 2);
        figure.body.position.y = BOB_M * (1 + Math.sin(figure.phase));
        figure.body.rotation.y += dtS * TURN_RATE;
      }
      const distance = focus ? Math.hypot(figure.x - focus.x, figure.z - focus.z) : null;
      figure.label.visible = lootLabelVisible(
        figure.last,
        this.selfId,
        distance,
        this.altHeld,
        this.nearRadiusM,
      );
      this.writeExpiry(figure);
    }
  }

  /**
   * Ray pick volumes of the drops; `mineOnly` skips drops the own character may not pick up now
   * (another player's protected drop, `isMine`), so a click on one reaches what lies behind it.
   */
  *pickCandidates(options: { mineOnly?: boolean } = {}): Iterable<PickCandidate> {
    for (const [id, f] of this.figures) {
      if (options.mineOnly === true && !isMine(f.last, this.selfId)) continue;
      yield { id, x: f.x, y: f.y, z: f.z, radius: PICK_RADIUS, height: PICK_HEIGHT };
    }
  }

  /**
   * M6: a drop the own character may take lies as near as its label shows without Alt
   * (`ItemCatalog.loot.labelRadiusM`): the pickup key takes it before it talks to anybody.
   */
  hasMineNear(x: number, z: number): boolean {
    for (const f of this.figures.values()) {
      if (Math.hypot(f.x - x, f.z - z) <= this.nearRadiusM && isMine(f.last, this.selfId)) {
        return true;
      }
    }
    return false;
  }

  /** M6.7: the words of its label, shown or not. */
  nameOf(id: number): string | null {
    return this.figures.get(id)?.element.textContent ?? null;
  }

  /** Appends the shown labels to `out` (shared nameplate declutter). */
  collectLabels(out: NameplateRef[]): void {
    for (const figure of this.figures.values()) if (figure.label.visible) out.push(figure.plate);
  }

  private bindAlt(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>) {
    const isAlt = (event: Event) => {
      const code = (event as KeyboardEvent).code;
      return code === 'AltLeft' || code === 'AltRight';
    };
    const onDown = (event: Event) => {
      if (!isAlt(event)) return;
      this.altHeld = true;
      // Firefox/Windows: a lone left Alt would focus the browser menu bar. Never in text fields
      // (AltRight is AltGr on Czech keyboards and types characters).
      const typing =
        typeof HTMLElement !== 'undefined' &&
        event.target instanceof HTMLElement &&
        isTextField(event.target);
      if ((event as KeyboardEvent).code === 'AltLeft' && !typing) event.preventDefault();
    };
    const onUp = (event: Event) => {
      // M4.16: macOS sends no keyup for a key released while Cmd is held.
      const meta = (event as KeyboardEvent).key === 'Meta';
      if (meta || isAlt(event)) this.altHeld = false;
    };
    const onBlur = () => {
      this.altHeld = false;
    };
    target.addEventListener('keydown', onDown);
    target.addEventListener('keyup', onUp);
    target.addEventListener('blur', onBlur);
    return () => {
      target.removeEventListener('keydown', onDown);
      target.removeEventListener('keyup', onUp);
      target.removeEventListener('blur', onBlur);
    };
  }

  private materialsOf(rarity: string, money: boolean): MaterialSet {
    const key = `${money ? 'money' : 'item'}:${rarity}`;
    let set = this.materials.get(key);
    if (!set) {
      const tint = new Color(rarityColor(this.catalog, rarity));
      const base = money ? COIN_COLOR : SACK_COLOR;
      const glow = GLOW[rarity] ?? GLOW.common ?? 0.12;
      set = {
        body: new MeshLambertMaterial({
          color: base.clone().lerp(tint, money ? 0.1 : 0.35),
          emissive: tint,
          emissiveIntensity: money ? 0.25 : glow,
          flatShading: true,
        }),
      };
      this.materials.set(key, set);
    }
    return set;
  }

  private add(loot: LootSnapshot): void {
    const money = isMoney(loot, this.catalog);
    const set = this.materialsOf(loot.rarity, money);
    const root = new Group();
    root.name = `loot:${loot.id}`;
    const body = new Group();
    if (money) {
      const count = Math.min(4, 1 + Math.floor(Math.log10(Math.max(loot.qty, 1)) * 1.5));
      for (let index = 0; index < count; index += 1) {
        const coin = new Mesh(geometries.coin, set.body);
        coin.position.set((index % 2) * 0.03, 0.02 + index * 0.038, ((index + 1) % 2) * 0.02);
        coin.castShadow = true;
        body.add(coin);
      }
    } else {
      const sack = new Mesh(geometries.sack, set.body);
      sack.scale.set(1, 0.85, 1);
      sack.position.y = 0.17;
      sack.castShadow = true;
      const neck = new Mesh(geometries.neck, set.body);
      neck.position.y = 0.36;
      body.add(sack, neck);
    }
    root.add(body);
    // M4.10: ground ring always, light beam on medium/high.
    const tone = markerTone({ mine: isMine(loot, this.selfId), expiring: loot.expiring });
    const ring = this.markers.ring(loot.rarity, tone);
    root.add(ring);
    const beam = this.quality.beams ? this.markers.beam(loot.rarity, tone) : null;
    if (beam) root.add(beam);

    const element = document.createElement('div');
    element.className = 'loot-label';
    element.setAttribute('role', 'button');
    element.tabIndex = -1;
    element.setAttribute(LOOT_LABEL_ID_ATTRIBUTE, String(loot.id));
    element.addEventListener('pointerdown', (event) => {
      // The label layer sits above the canvas: keep a left press away from the ground handling
      // (its `click` picks up). A right press bubbles to `pointer.ts`, which reads the label's
      // drop id: a right click interacts (pickup), a right drag turns the camera.
      if (event.button !== 2) event.stopPropagation();
    });
    element.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onLabelClick?.(loot.id);
    });
    const label = new WorldLabel(element);
    label.position.y = LABEL_Y;
    label.center.set(0.5, 1);
    root.add(label);
    root.position.set(loot.x, 0, loot.z);
    this.scene.add(root);

    const figure: LootFigure = {
      root,
      body,
      label,
      element,
      plate: { id: loot.id, object: label, element, extraLeftPx: 0, sizeKey: 0 },
      last: { ...loot },
      // Spread the bob phases so neighbouring drops do not move in lockstep.
      phase: (loot.id * 1.7) % (Math.PI * 2),
      x: loot.x,
      z: loot.z,
      y: 0,
      ring,
      ringLaidAtY: null,
      beam,
      tone,
      expiringSinceS: loot.expiring ? this.timeS : null,
    };
    this.figures.set(loot.id, figure);
    this.writeLabel(figure);
  }

  /** M4.10: marker tone after a change of ownership, protection, expiry or the own entity. */
  private writeTone(figure: LootFigure): void {
    const tone = markerTone({
      mine: isMine(figure.last, this.selfId),
      expiring: figure.last.expiring,
    });
    if (tone === figure.tone) return;
    figure.tone = tone;
    this.markers.retone(figure.ring, 'ring', figure.last.rarity, tone);
    if (figure.beam) this.markers.retone(figure.beam, 'beam', figure.last.rarity, tone);
    if (tone !== 'expiring') this.resetExpiry(figure);
  }

  /** M4.10: per-frame fade of an expiring drop (beam and ring shrink, the label blinks). */
  private writeExpiry(figure: LootFigure): void {
    if (figure.expiringSinceS === null) return;
    const elapsed = this.timeS - figure.expiringSinceS;
    const fade = expiryFade(elapsed, this.warningS);
    if (figure.beam) figure.beam.scale.x = figure.beam.scale.z = fade;
    figure.ring.scale.setScalar(0.6 + 0.4 * fade);
    figure.element.style.opacity = expiryLabelOpacity(elapsed, this.warningS, this.timeS).toFixed(
      2,
    );
  }

  private resetExpiry(figure: LootFigure): void {
    if (figure.beam) figure.beam.scale.x = figure.beam.scale.z = 1;
    figure.ring.scale.setScalar(1);
    figure.element.style.opacity = '';
  }

  private writeLabel(figure: LootFigure): void {
    const label = lootLabel(figure.last, this.selfId, this.catalog, this.t);
    figure.element.textContent = this.t(label.i18nKey, label.params);
    figure.element.style.setProperty('--rarity-color', label.color);
    figure.element.classList.toggle('loot-label--protected', label.protected);
    figure.element.classList.toggle('loot-label--expiring', figure.last.expiring);
    figure.element.title = [
      ...lootLabelHints(figure.last, this.selfId).map((key) => this.t(key)),
      this.t('ui.keybind.fixed_action.loot_click'),
    ].join('\n');
    figure.plate.sizeKey++;
  }
}
