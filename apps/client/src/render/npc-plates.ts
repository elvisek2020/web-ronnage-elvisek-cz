/**
 * M6 (docs/milestones/M6.md §11, M6-UI.md §7): the plate above a person: name, role with its icon and,
 * on one person at a time, the pill with the talk key. One element per person for the life of the
 * zone; writes only on a change (`OwnedNameplateRef.sizeKey` tells the declutter). M6.1: the quest
 * mark (`quest-marks.ts`) stands in the head row over the middle of the name, the pill beside it.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { Translate } from '../i18n/translator';
import type { PlateSign } from '../npc/contracts';
import { roleIcon } from '../ui/nav/role-icons';
import { bubbleState } from './chat-bubbles';
import { WorldLabel } from './label-layer';
import { isPlateShown, type OwnedNameplateRef } from './nameplate-declutter';
import { PlateMark } from './quest-marks';
import '../ui/styles/npc-plate.css';
import { PICK_IDS } from './pick-ids';

/** Seen from above the plate leaves this much around the feet free (m, as for players). */
const PLATE_CLEAR_RADIUS_M = 1;

export class NpcPlate {
  readonly label: WorldLabel;
  readonly ref: OwnedNameplateRef & { slide: { bodyM: number; keep: boolean; speaks: boolean } };
  readonly element: HTMLElement;
  private readonly body: HTMLElement;
  private readonly head: HTMLElement;
  private readonly mark = new PlateMark(); // M6.1
  private readonly pill: HTMLElement;
  private readonly keycap: HTMLElement;
  private readonly name: HTMLElement;
  private readonly plainName: string;
  /** What the person says now, over everything else on the plate. */
  private words: { element: HTMLElement; bornMs: number; showS: number } | null = null;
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
    this.body = part('div', 'npc-plate__body', this.name, role);
    this.element = part(
      'div',
      `nameplate npc-plate npc-plate--${entry.role}`,
      this.head,
      this.body,
    );
    this.label = new WorldLabel(this.element);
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
      slide: { bodyM: 2, keep: false, speaks: false },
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

  /** M6.1: the quest mark over the name, R3: or the sign of whoever teaches; null = none. */
  setMark(mark: PlateSign | null): void {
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

  /** Words over the plate for `showS` seconds. They are a part of it, so the layout of all plates makes room for them. */
  say(text: string, showS: number, nowMs: number): void {
    this.hush();
    const element = document.createElement('div');
    element.className = 'chat-bubble__box npc-plate__words';
    element.textContent = text;
    this.element.prepend(element);
    this.words = { element, bornMs: nowMs, showS };
    this.ref.slide.speaks = true;
    this.ref.sizeKey += 1;
  }

  /** Every frame the plate is shown. */
  update(nowMs: number): void {
    if (!this.words) return;
    const { bornMs, element, showS } = this.words;
    const { alive, opacity } = bubbleState((nowMs - bornMs) / 1000, showS);
    if (!alive) this.hush();
    else if (opacity < 1) element.style.opacity = String(opacity);
  }

  /** The words go at once. */
  hush(): void {
    if (!this.words) return;
    this.words.element.remove();
    this.words = null;
    this.ref.slide.speaks = false;
    this.ref.sizeKey += 1;
  }

  /** It is drawn where it can be read: on the screen, neither under the HUD nor under another plate. */
  get readable(): boolean {
    return this.label.visible && this.element.isConnected && isPlateShown(this.element);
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

  /** The pointer (client px) is on the plate as drawn now. */
  contains(clientX: number, clientY: number): boolean {
    if (!this.label.visible || !this.element.isConnected) return false;
    if (!isPlateShown(this.element)) return false;
    // The words are no part of the button: what lies behind them can be clicked.
    const parts = this.words ? [this.head, this.body] : [this.element];
    return parts.some((part) => {
      const { bottom, left, right, top } = part.getBoundingClientRect();
      return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
    });
  }

  /** No plate stays on screen when the rendering stops. */
  hide(): void {
    this.hush();
    this.label.visible = false;
    this.element.remove();
  }

  dispose(): void {
    this.label.removeFromParent();
  }
}
