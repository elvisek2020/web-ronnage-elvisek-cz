/**
 * M6 (docs/milestones/M6.md §11, M6-UI.md §7): the plate above a person: name, role with its icon and,
 * on one person at a time, the pill with the talk key. One element per person for the life of the
 * zone; writes only on a change (`OwnedNameplateRef.sizeKey` tells the declutter). M6.1: the quest
 * mark (`quest-marks.ts`) stands in the head row over the middle of the name, the pill beside it.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Translate } from '../i18n/translator';
import type { NpcMark } from '../npc/contracts';
import { roleIcon } from '../ui/nav/role-icons';
import { LABEL_UNDER_HUD_CLASS, type OwnedNameplateRef } from './nameplate-declutter';
import { PlateMark } from './quest-marks';
import '../ui/styles/npc-plate.css';
import { PICK_IDS } from './pick-ids';

/** Seen from above the plate leaves this much around the feet free (m, as for players). */
const PLATE_CLEAR_RADIUS_M = 1;

export class NpcPlate {
  readonly label: CSS2DObject;
  readonly ref: OwnedNameplateRef & { slide: { bodyM: number; keep: boolean } };
  readonly element: HTMLElement;
  private readonly head: HTMLElement;
  private readonly mark = new PlateMark(); // M6.1
  private readonly pill: HTMLElement;
  private readonly keycap: HTMLElement;
  private readonly name: HTMLElement;
  private readonly plainName: string;
  private prompt: string | null = null;
  private walking = false;
  private hovered = false;
  private far = false;

  constructor(
    entry: NpcGuideEntry,
    index: number,
    private readonly t: Translate,
  ) {
    const part = (tag: 'div' | 'span' | 'kbd', className: string, ...nodes: Element[]) => {
      const node = document.createElement(tag);
      node.className = className;
      node.append(...nodes);
      return node;
    };
    const words = (tag: 'div' | 'span', className: string, text: string) => {
      const node = part(tag, className);
      node.textContent = text;
      return node;
    };
    this.plainName = t(entry.nameKey);
    this.keycap = part('kbd', 'npc-plate__key');
    this.pill = part(
      'span',
      'npc-plate__prompt',
      this.keycap,
      words('span', '', t('ui.npc.prompt')),
    );
    this.head = part('div', 'npc-plate__head', this.mark.element, this.pill);
    this.head.hidden = true;
    this.name = words('div', 'nameplate__name npc-plate__name', this.plainName);
    const role = part(
      'div',
      'npc-plate__role',
      roleIcon(entry.role, 'npc-plate__icon'),
      words('span', '', t(entry.roleKey)),
    );
    this.element = part(
      'div',
      `nameplate npc-plate npc-plate--${entry.role}`,
      this.head,
      part('div', 'npc-plate__body', this.name, role),
    );
    this.label = new CSS2DObject(this.element);
    this.label.name = `npc-plate:${entry.id}`;
    this.label.center.set(0.5, 1);
    this.label.visible = false;
    this.ref = {
      id: PICK_IDS.person.id(index),
      object: this.label,
      element: this.element,
      extraLeftPx: 0,
      sizeKey: 0,
      bodyRadiusM: PLATE_CLEAR_RADIUS_M,
      slide: { bodyM: 2, keep: false },
    };
  }

  /** The pill „G Promluvit“; `key` '' = the action has no key, null = no pill. */
  setPrompt(key: string | null): void {
    if (key === this.prompt) return;
    this.prompt = key;
    this.syncHead();
    // Whoever can be talked to right now keeps the plate, whatever lies over the figure.
    this.ref.slide.keep = key !== null;
    this.keycap.hidden = !key;
    this.pill.classList.toggle('npc-plate__prompt--bare', !key);
    this.keycap.textContent = key ?? '';
    this.ref.sizeKey += 1;
  }

  /** „Jdeš k: Kovář Radim“ in place of the name. */
  setWalking(on: boolean): void {
    if (on === this.walking) return;
    this.walking = on;
    this.name.textContent = on
      ? this.t('ui.npc.walking', { name: this.plainName })
      : this.plainName;
    this.element.classList.toggle('npc-plate--walking', on);
    this.ref.sizeKey += 1;
  }

  /** M6.1: the quest mark over the name, null = none. */
  setMark(mark: NpcMark | null): void {
    if (this.mark.set(mark)) this.syncHead();
  }

  get marked(): boolean {
    return this.mark.shown !== null;
  }

  /** M6.1: metres from the own character: size of the mark; `far` = only the mark is shown. */
  setDistance(distance: number, far: boolean): void {
    this.mark.setDistance(distance);
    if (far === this.far) return;
    this.far = far;
    this.element.classList.toggle('npc-plate--far', far);
    this.ref.sizeKey += 1;
  }

  setStill(still: boolean): void {
    this.mark.setStill(still);
  }

  private syncHead(): void {
    const { marked } = this;
    this.head.hidden = !marked && this.prompt === null;
    this.pill.hidden = this.prompt === null;
    this.head.classList.toggle('npc-plate__head--mark', marked);
    this.ref.sizeKey += 1;
  }

  setHovered(on: boolean): void {
    if (on === this.hovered) return;
    this.hovered = on;
    this.element.classList.toggle('npc-plate--hover', on);
  }

  /** The pointer (client px) is on the plate as drawn now; one faded under the HUD is not drawn. */
  contains(clientX: number, clientY: number): boolean {
    if (!this.label.visible || !this.element.isConnected) return false;
    if (this.element.classList.contains(LABEL_UNDER_HUD_CLASS)) return false;
    const box = this.element.getBoundingClientRect();
    return (
      clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
    );
  }

  /** No plate stays on screen when the rendering stops. */
  hide(): void {
    this.label.visible = false;
    this.element.remove();
  }

  dispose(): void {
    this.label.removeFromParent();
  }
}
