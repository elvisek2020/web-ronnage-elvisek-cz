/**
 * D2 (docs/modules/client-companions.md): the plate over the companion: his name in the colours of people, and what he says. The words are a part of it, as with
 * people (`NpcPlate`), so the common layout makes room for them and nothing under them loses its click.
 */
import { bubbleState } from '../chat-bubbles';
import { WorldLabel } from '../label-layer';
import { isPlateShown, type OwnedNameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import '../../ui/styles/npc-plate.css';
import './companion-plate.css';

const PLATE_CLEAR_RADIUS_M = 1;

export class CompanionPlate {
  readonly label: WorldLabel;
  readonly ref: OwnedNameplateRef & { slide: { bodyM: number; keep: boolean; speaks: boolean } };
  readonly element: HTMLElement;
  private words: { element: HTMLElement; bornMs: number; showS: number } | null = null;

  constructor(name: string) {
    const part = (className: string, text = '') => {
      const node = document.createElement('div');
      node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const body = part('npc-plate__body');
    body.append(part('nameplate__name npc-plate__name', name));
    this.element = part('nameplate npc-plate companion-plate');
    this.element.append(body);
    this.label = new WorldLabel(this.element);
    this.label.name = 'companion-plate';
    this.label.center.set(0.5, 1);
    this.label.visible = false;
    this.ref = {
      id: PICK_IDS.companionPlate.id(0),
      object: this.label,
      element: this.element,
      extraLeftPx: 0,
      sizeKey: 0,
      bodyRadiusM: PLATE_CLEAR_RADIUS_M,
      slide: { bodyM: 2, keep: false, speaks: false },
    };
  }

  /** `loud` = a warning. */
  say(text: string, showS: number, nowMs: number, loud: boolean): void {
    this.hush();
    const element = document.createElement('div');
    element.className = `chat-bubble__box npc-plate__words${loud ? ' companion-plate__warn' : ''}`;
    element.textContent = text;
    this.element.prepend(element);
    this.words = { element, bornMs: nowMs, showS };
    this.ref.slide.speaks = true;
    this.ref.sizeKey += 1;
  }

  /** Every frame he is drawn. */
  update(nowMs: number): void {
    if (!this.words) return;
    const { bornMs, element, showS } = this.words;
    const { alive, opacity } = bubbleState((nowMs - bornMs) / 1000, showS);
    if (!alive) this.hush();
    else if (opacity < 1) element.style.opacity = String(opacity);
  }

  hush(): void {
    if (!this.words) return;
    this.words.element.remove();
    this.words = null;
    this.ref.slide.speaks = false;
    this.ref.sizeKey += 1;
  }

  /** On the screen, neither under the HUD nor under another plate. */
  get readable(): boolean {
    return this.label.visible && this.element.isConnected && isPlateShown(this.element);
  }

  hide(): void {
    this.hush();
    this.label.visible = false;
    this.element.remove();
  }

  dispose(): void {
    this.label.removeFromParent();
  }
}
