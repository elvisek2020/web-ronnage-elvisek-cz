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
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import {
  AdditiveBlending,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Scene,
} from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Translate } from '../i18n/translator';
import { isMine, isMoney, lootLabel, lootLabelVisible, rarityColor } from '../inventory/loot-model';
import type { LootSnapshot } from '../net/zone-state';
import { LOOT_LABEL_ID_ATTRIBUTE, type PickCandidate } from '../util/targeting';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';

/** Label height above the ground (m). */
const LABEL_Y = 0.75;
/** Bob amplitude (m) and speed (rad/s); turning speed (rad/s). */
const BOB_M = 0.04;
const BOB_RATE = 2.2;
const TURN_RATE = 0.6;
/** Glow strength of the emissive tint per rarity. */
const GLOW: Readonly<Record<string, number>> = {
  common: 0.12,
  uncommon: 0.3,
  rare: 0.45,
  epic: 0.6,
};
/** Rarities with a light column. */
const COLUMN_RARITIES: ReadonlySet<string> = new Set(['rare', 'epic']);
/** Pick volume of a drop (m). */
const PICK_RADIUS = 0.35;
const PICK_HEIGHT = 0.5;

// Shared geometries (page lifetime, a few tiny buffers).
const geometries = {
  sack: new DodecahedronGeometry(0.2, 0),
  neck: new ConeGeometry(0.08, 0.14, 6),
  coin: new CylinderGeometry(0.1, 0.1, 0.035, 10),
  column: new CylinderGeometry(0.05, 0.12, 1.6, 8, 1, true),
};
const SACK_COLOR = new Color('#8a6a45');
const COIN_COLOR = new Color('#d9b45a');

interface MaterialSet {
  body: MeshLambertMaterial;
  column: MeshBasicMaterial;
}

interface LootFigure {
  root: Group;
  body: Group;
  label: CSS2DObject;
  element: HTMLElement;
  plate: OwnedNameplateRef;
  last: LootSnapshot;
  phase: number;
  x: number;
  z: number;
  y: number;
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

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
    options: LootFiguresOptions,
  ) {
    this.catalog = options.catalog;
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

  /** Label clicks call this (the app: `InventoryController.pickupAt`). */
  setLabelClick(handler: ((id: number) => void) | null): void {
    this.onLabelClick = handler;
  }

  /** The own entity id (whose drops are "mine"). */
  setSelf(id: number | null): void {
    if (id === this.selfId) return;
    this.selfId = id;
    for (const figure of this.figures.values()) this.writeLabel(figure);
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
    if (
      before.ownerId !== loot.ownerId ||
      before.isProtected !== loot.isProtected ||
      before.qty !== loot.qty
    ) {
      this.writeLabel(figure);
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
    this.unbindKeys();
    for (const set of this.materials.values()) {
      set.body.dispose();
      set.column.dispose();
    }
    this.materials.clear();
  }

  /** Every frame: bob and turn, place on the terrain, label visibility. */
  update(
    dtS: number,
    heightAt: (x: number, z: number) => number,
    focus: { x: number; z: number } | null,
  ): void {
    for (const figure of this.figures.values()) {
      figure.phase = (figure.phase + dtS * BOB_RATE) % (Math.PI * 2);
      figure.y = heightAt(figure.x, figure.z);
      figure.root.position.set(figure.x, figure.y, figure.z);
      figure.body.position.y = BOB_M * (1 + Math.sin(figure.phase));
      figure.body.rotation.y += dtS * TURN_RATE;
      const distance = focus ? Math.hypot(figure.x - focus.x, figure.z - focus.z) : null;
      figure.label.visible = lootLabelVisible(figure.last, this.selfId, distance, this.altHeld);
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
      if (isAlt(event)) this.altHeld = false;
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
        column: new MeshBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.22,
          blending: AdditiveBlending,
          depthWrite: false,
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
    if (COLUMN_RARITIES.has(loot.rarity) && !money) {
      const column = new Mesh(geometries.column, set.column);
      column.position.y = 0.8;
      column.renderOrder = 2;
      root.add(column);
    }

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
    const label = new CSS2DObject(element);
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
    };
    this.figures.set(loot.id, figure);
    this.writeLabel(figure);
  }

  private writeLabel(figure: LootFigure): void {
    const label = lootLabel(figure.last, this.selfId, this.catalog, this.t);
    figure.element.textContent = this.t(label.i18nKey, label.params);
    figure.element.style.setProperty('--rarity-color', label.color);
    figure.element.classList.toggle('loot-label--protected', label.protected);
    figure.element.title = this.t('ui.keybind.fixed_action.loot_click');
    figure.plate.sizeKey++;
  }
}
