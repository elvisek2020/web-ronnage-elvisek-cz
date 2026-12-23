/**
 * M4.13 (docs/milestones/M4.13.md §5.2, docs/modules/client-travel.md): the name above every
 * waystone. One CSS2D label of the nameplate family per stone of the zone (world guide), created
 * once per zone and anchored above the stone's top; it shows within the nameplate distance of the
 * own character and joins the shared declutter with a negative id, so it never collides with an
 * entity. Two lines: the stone's name and „Cestovní kámen“ / „Neobjevený kámen“ (turquoise once
 * discovered, muted with a hollow diamond before that: colour is not the only cue). Presentation
 * only; styles in `ui/travel/travel.css`.
 */
import type { WorldGuideWaystone } from '@ronnage/content-schema';
import type { Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Translate } from '../i18n/translator';
import { nameplateVisible } from '../util/targeting';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';
import { DEFAULT_PROP_SIZE } from './props';

/** Gap between the stone's top and the label (m), the gap of a player nameplate. */
const LABEL_GAP_M = 0.3;

/** Height of the label's anchor above the ground (m). */
export const WAYSTONE_LABEL_Y_M = DEFAULT_PROP_SIZE.waystone.height + LABEL_GAP_M;

/** Declutter id of the stone at `index`: negative, entity ids are positive. */
export function waystoneLabelId(index: number): number {
  return -1 - index;
}

interface StoneLabel {
  stone: WorldGuideWaystone;
  label: CSS2DObject;
  element: HTMLElement;
  kind: HTMLElement;
  plate: OwnedNameplateRef;
  known: boolean | null;
}

export class WaystoneLabels {
  private labels: StoneLabel[] = [];
  private source: readonly WorldGuideWaystone[] | null = null;
  private discovered: ReadonlySet<string> = new Set();

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
  ) {}

  get count(): number {
    return this.labels.length;
  }

  /** The stones of the current zone; the same list again keeps the labels. */
  setStones(stones: readonly WorldGuideWaystone[]): void {
    if (stones === this.source) return;
    this.dispose();
    this.source = stones;
    this.labels = stones.map((stone, index) => this.create(stone, index));
  }

  /** Ids of the discovered stones (`discoveries`); stones known by default need no entry. */
  setDiscovered(ids: ReadonlySet<string>): void {
    this.discovered = new Set(ids);
    for (const entry of this.labels) this.writeState(entry);
  }

  /** Every frame: which labels show (distance to the own character `focus`) and their height. */
  update(heightAt: (x: number, z: number) => number, focus: { x: number; z: number } | null): void {
    for (const { stone, label } of this.labels) {
      label.visible =
        focus !== null && nameplateVisible(Math.hypot(stone.x - focus.x, stone.z - focus.z));
      if (label.visible) {
        label.position.set(stone.x, heightAt(stone.x, stone.z) + WAYSTONE_LABEL_Y_M, stone.z);
      }
    }
  }

  /** Appends the shown labels to `out` (shared nameplate declutter). */
  collectLabels(out: NameplateRef[]): void {
    for (const { label, plate } of this.labels) if (label.visible) out.push(plate);
  }

  /** The world is left or the room lost: no label stays on screen (rendering may stop now). */
  hide(): void {
    for (const { label, element } of this.labels) {
      label.visible = false;
      element.remove();
    }
  }

  dispose(): void {
    // Removing a CSS2DObject from its parent also removes its element from the label layer.
    for (const { label } of this.labels) label.removeFromParent();
    this.labels = [];
    this.source = null;
  }

  private create(stone: WorldGuideWaystone, index: number): StoneLabel {
    const name = document.createElement('div');
    name.className = 'nameplate__name';
    name.textContent = this.t(stone.nameKey);
    const kind = document.createElement('div');
    kind.className = 'nameplate__waystone';
    const element = document.createElement('div');
    element.className = 'nameplate nameplate--waystone';
    element.append(name, kind);
    const label = new CSS2DObject(element);
    label.name = `waystone-label:${stone.id}`;
    // Bottom centre at the anchor, like the nameplates (the declutter assumes it).
    label.center.set(0.5, 1);
    label.visible = false;
    this.scene.add(label);
    const entry: StoneLabel = {
      stone,
      label,
      element,
      kind,
      plate: { id: waystoneLabelId(index), object: label, element, extraLeftPx: 0, sizeKey: 0 },
      known: null,
    };
    this.writeState(entry);
    return entry;
  }

  private writeState(entry: StoneLabel): void {
    const known = entry.stone.knownByDefault || this.discovered.has(entry.stone.id);
    if (known === entry.known) return;
    entry.known = known;
    entry.kind.textContent = this.t(
      known ? 'ui.waystone_label.known' : 'ui.waystone_label.unknown',
    );
    entry.element.classList.toggle('nameplate--waystone-unknown', !known);
    entry.plate.sizeKey += 1;
  }
}
