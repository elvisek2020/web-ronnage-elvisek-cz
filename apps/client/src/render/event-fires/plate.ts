/** R2.3: the one plate over the fires of an event, in the look of the plates of the quest objects (`quest-objects.ts`). */
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import '../../ui/styles/quest-marks.css';
import { isPlateShown, type NameplateRef, type OwnedNameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';

export class FirePlate {
  readonly label: CSS2DObject;
  readonly ref: OwnedNameplateRef & { slide?: NameplateRef['slide'] };
  /** The fire it stands over. */
  index: number | null = null;
  private readonly element: HTMLElement;
  private readonly key: HTMLElement;
  private state = '';

  /** `bodyM` = height of the thing under it. */
  constructor(
    text: string,
    private readonly bodyM: number,
  ) {
    this.key = document.createElement('kbd');
    this.key.className = 'npc-plate__key';
    const words = document.createElement('span');
    words.textContent = text;
    this.element = document.createElement('div');
    this.element.className = 'nameplate quest-spot';
    this.element.append(this.key, words);
    this.label = new CSS2DObject(this.element);
    this.label.center.set(0.5, 1);
    this.label.visible = false;
    this.ref = {
      id: PICK_IDS.eventPlate.id(0),
      object: this.label,
      element: this.element,
      extraLeftPx: 0,
      sizeKey: 0,
      bodyRadiusM: 1,
    };
  }

  /** `key` null = not at hand, '' = at hand without a key (fingers, unbound). */
  show(
    at: { readonly index: number; readonly x: number; readonly y: number; readonly z: number },
    key: string | null,
    hovered: boolean,
  ): void {
    this.index = at.index;
    this.label.visible = true;
    this.label.position.set(at.x, at.y, at.z);
    // At hand it comes out from under the HUD (a banner), beside the fire.
    if (key === null) delete this.ref.slide;
    else this.ref.slide = { bodyM: this.bodyM, keep: true };
    const state = `${key ?? '-'}|${hovered}`;
    if (state === this.state) return;
    this.state = state;
    this.key.textContent = key ?? '';
    this.key.hidden = !key;
    this.element.classList.toggle('quest-spot--near', key !== null);
    this.element.classList.toggle('quest-spot--bare', key === '');
    this.element.classList.toggle('quest-spot--hover', hovered);
    this.ref.sizeKey += 1;
  }

  contains(clientX: number, clientY: number): boolean {
    if (!this.label.visible || !this.element.isConnected || !isPlateShown(this.element))
      return false;
    const { left, right, top, bottom } = this.element.getBoundingClientRect();
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
  }

  hide(): void {
    this.label.visible = false;
    this.index = null;
  }

  /** Nothing of it stays on the page. */
  remove(): void {
    this.hide();
    this.element.remove();
    this.label.removeFromParent();
  }
}
