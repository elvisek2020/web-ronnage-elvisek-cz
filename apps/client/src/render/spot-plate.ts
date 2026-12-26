/**
 * One plate that stands over the nearest thing of a layer and says what to do there (a fire of an event R2.3, an arch and a fire bowl
 * R2.4), in the look of the plates of the quest objects (`quest-objects.ts`).
 */
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import '../ui/styles/quest-marks.css';
import { isPlateShown, type NameplateRef, type OwnedNameplateRef } from './nameplate-declutter';

export interface SpotPlateOptions {
  /** Id of a plate (`PICK_IDS`), only laid out. */
  readonly id: number;
  /** What it says, unless `show` says something else. */
  readonly text: string;
  /** Height of the thing under it (m). */
  readonly bodyM: number;
}

export class SpotPlate {
  readonly label: CSS2DObject;
  readonly ref: OwnedNameplateRef & { slide?: NameplateRef['slide'] };
  /** The thing it stands over. */
  index: number | null = null;
  private readonly element: HTMLElement;
  private readonly key: HTMLElement;
  private readonly words: HTMLElement;
  private state = '';

  constructor(private readonly options: SpotPlateOptions) {
    this.key = document.createElement('kbd');
    this.key.className = 'npc-plate__key';
    this.words = document.createElement('span');
    this.words.textContent = options.text;
    this.element = document.createElement('div');
    this.element.className = 'nameplate quest-spot';
    this.element.append(this.key, this.words);
    this.label = new CSS2DObject(this.element);
    this.label.center.set(0.5, 1);
    this.label.visible = false;
    this.ref = {
      id: options.id,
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
    text = this.options.text,
  ): void {
    this.index = at.index;
    this.label.visible = true;
    this.label.position.set(at.x, at.y, at.z);
    // At hand it comes out from under the HUD (a banner), beside the fire.
    if (key === null) delete this.ref.slide;
    else this.ref.slide = { bodyM: this.options.bodyM, keep: true };
    const state = `${key ?? '-'}|${hovered}|${text}`;
    if (state === this.state) return;
    this.state = state;
    this.words.textContent = text;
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
