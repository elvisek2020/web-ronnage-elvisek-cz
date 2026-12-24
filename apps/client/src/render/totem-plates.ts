/**
 * The name above a totem of the hall of fame (docs/modules/client-fame.md): one plate per totem of the zone in the
 * look of the plates of the people (`npc-plates.ts`), shown within the nameplate distance of the own character, with
 * the pill of the key on the one the key would open now. Picking and hovering like the quest objects.
 */
import type { Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { totemPickId, type FameTotem } from '../fame/totems';
import type { Translate } from '../i18n/translator';
import { icon } from '../ui/icons';
import '../ui/styles/npc-plate.css';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import { TOTEM_TOP_M } from './fame-totems';
import {
  LABEL_UNDER_HUD_CLASS,
  type NameplateRef,
  type OwnedNameplateRef,
} from './nameplate-declutter';

/** Gap between the leaf on top and the name (m). */
const GAP_M = 0.2;
/** Seen from above the plate leaves the foot free (m). */
const CLEAR_RADIUS_M = 1;
/** Width of the drawn post (m): under the HUD the plate moves next to it at most, never over somebody else. */
const POST_WIDTH_M = 0.8;
/** The post as a column of small balls (m): a click has to hit what one sees, not the air beside it. */
const PICK = { radius: 0.55, step: 0.85, parts: 4 } as const;

interface Plate {
  readonly totem: FameTotem;
  readonly label: CSS2DObject;
  readonly element: HTMLElement;
  readonly head: HTMLElement;
  readonly keycap: HTMLElement;
  readonly pill: HTMLElement;
  readonly ref: OwnedNameplateRef & { slide: { bodyM: number; keep: boolean; widthM: number } };
  key: string | null;
  y: number;
  /** Near enough for its name; only then the post can be clicked, also while the name is hidden. */
  near: boolean;
}

/** What the plates need from the app every frame. */
export interface TotemKeyRules {
  /** The totem the key would open now (`TotemVisit.atHand`). */
  atHand(): FameTotem | null;
  /** Blows fell a moment ago: nothing can be read, so no name lies over the fight. The post keeps its click. */
  fighting(): boolean;
}

const part = (tag: 'div' | 'span' | 'kbd', className: string, ...nodes: (Element | string)[]) => {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...nodes);
  return node;
};

export class TotemPlates {
  private plates: Plate[] = [];
  private hidden = false;
  private hovered: number | null = null;
  private rules: TotemKeyRules | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
  ) {}

  get totems(): readonly FameTotem[] {
    return this.plates.map(({ totem }) => totem);
  }

  setTotems(totems: readonly FameTotem[]): void {
    this.dispose();
    this.plates = totems.map((totem) => this.create(totem));
  }

  setRules(rules: TotemKeyRules | null): void {
    this.rules = rules;
  }

  /** A dialogue, a shop, „Úkoly“ or the hall of fame itself is open. */
  setPlatesHidden(hidden: boolean): void {
    this.hidden = hidden;
  }

  /** Every frame; `keyText` = text of the key when nothing of the player's own is nearer, null = no pill. */
  update(
    heightAt: (x: number, z: number) => number,
    self: { readonly x: number; readonly z: number } | null,
    keyText: () => string | null,
  ): void {
    const named = !this.hidden && this.rules?.fighting() !== true;
    let shown = false;
    for (const plate of this.plates) {
      const { totem, label } = plate;
      plate.near =
        self !== null && nameplateVisible(Math.hypot(totem.x - self.x, totem.z - self.z));
      label.visible = plate.near && named;
      if (!plate.near) continue;
      plate.y = heightAt(totem.x, totem.z);
      label.position.set(totem.x, plate.y + TOTEM_TOP_M + GAP_M, totem.z);
      shown ||= label.visible;
    }
    const at = shown ? (this.rules?.atHand() ?? null) : null;
    const key = at ? keyText() : null;
    for (const plate of this.plates)
      this.setKey(plate, plate.totem.index === at?.index ? key : null);
  }

  collectPlates(out: NameplateRef[]): void {
    for (const { label, ref } of this.plates) if (label.visible) out.push(ref);
  }

  *pickCandidates(): Iterable<PickCandidate> {
    for (const { totem, near, y } of this.plates) {
      if (!near) continue;
      for (let i = 0; i < PICK.parts; i++) {
        yield {
          id: totemPickId(totem.index),
          x: totem.x,
          y: y + i * PICK.step,
          z: totem.z,
          radius: PICK.radius,
          height: PICK.step,
          reachM: PICK.radius,
        };
      }
    }
  }

  /** Pick id of the totem whose drawn plate is under a client point. */
  plateAt(clientX: number, clientY: number): number | null {
    for (const { label, element, totem } of this.plates) {
      if (!label.visible || !element.isConnected) continue;
      if (element.classList.contains(LABEL_UNDER_HUD_CLASS)) continue;
      const { left, right, top, bottom } = element.getBoundingClientRect();
      if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom)
        return totemPickId(totem.index);
    }
    return null;
  }

  setHovered(pickId: number | null): void {
    if (pickId === this.hovered) return;
    this.hovered = pickId;
    for (const { totem, element } of this.plates)
      element.classList.toggle('npc-plate--hover', totemPickId(totem.index) === pickId);
  }

  /** The world is left: no plate stays on the page. */
  hide(): void {
    this.setHovered(null);
    for (const plate of this.plates) {
      plate.near = false;
      plate.label.visible = false;
      plate.element.remove();
    }
  }

  dispose(): void {
    for (const { label } of this.plates) label.removeFromParent();
    this.plates = [];
    this.hovered = null;
  }

  private setKey(plate: Plate, key: string | null): void {
    if (key === plate.key) return;
    plate.key = key;
    plate.head.hidden = key === null;
    plate.keycap.hidden = !key;
    plate.keycap.textContent = key ?? '';
    plate.pill.classList.toggle('npc-plate__prompt--bare', !key);
    // What can be read right now keeps its plate, whatever lies over the post.
    plate.ref.slide.keep = key !== null;
    plate.ref.sizeKey += 1;
  }

  private create(totem: FameTotem): Plate {
    const keycap = part('kbd', 'npc-plate__key');
    const pill = part(
      'span',
      'npc-plate__prompt',
      keycap,
      part('span', '', this.t('ui.fame.prompt')),
    );
    const head = part('div', 'npc-plate__head', pill);
    head.hidden = true;
    const role = part(
      'div',
      'npc-plate__role',
      icon('laurel', 'npc-plate__icon'),
      part('span', '', this.t('ui.fame.totem')),
    );
    const element = part(
      'div',
      'nameplate npc-plate npc-plate--fame',
      head,
      part(
        'div',
        'npc-plate__body',
        part('div', 'nameplate__name npc-plate__name', this.t('ui.fame.title')),
        role,
      ),
    );
    element.setAttribute('data-testid', 'fame-totem');
    const label = new CSS2DObject(element);
    label.name = `fame-totem:${totem.index}`;
    label.center.set(0.5, 1);
    label.visible = false;
    this.scene.add(label);
    return {
      totem,
      label,
      element,
      head,
      keycap,
      pill,
      ref: {
        id: totemPickId(totem.index),
        object: label,
        element,
        extraLeftPx: 0,
        sizeKey: 0,
        bodyRadiusM: CLEAR_RADIUS_M,
        slide: { bodyM: TOTEM_TOP_M, keep: false, widthM: POST_WIDTH_M },
      },
      key: null,
      y: 0,
      near: false,
    };
  }
}
