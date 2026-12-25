/**
 * Floating damage numbers (M3 §7): CSS2D labels that rise and fade above the hit entity for one
 * second. The text is already translated by the caller; `kind` picks the style (crit bigger,
 * miss grey, damage taken red). R2.1: `broken` carries the bar of the cast that broke, in two halves (ui/styles/fights.css).
 */
import { Group, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { FLOAT_S, FLOAT_WORD_S, floatState, type FloatingKind } from './combat-fx';

/** Upper bound of numbers on screen at once (oldest are dropped first). */
const MAX_FLOATING = 48;

interface Floating {
  object: CSS2DObject;
  element: HTMLElement;
  bornMs: number;
  slot: number;
  baseY: number;
  lifeS: number;
}

const isWord = (kind: FloatingKind) => kind === 'broken' || kind === 'held';

export class FloatingTexts {
  private readonly group = new Group();
  private readonly items: Floating[] = [];
  /** Per anchor: when the last number appeared and its slot (stacking of simultaneous hits). */
  private readonly recent = new Map<number, { atMs: number; slot: number }>();

  constructor(scene: Scene) {
    this.group.name = 'floating-texts';
    scene.add(this.group);
  }

  get count(): number {
    return this.items.length;
  }

  /** Shows `text` above the point `(x, top, z)`; `anchorId` stacks numbers of the same entity. */
  spawn(
    anchorId: number,
    x: number,
    top: number,
    z: number,
    text: string,
    kind: FloatingKind,
    nowMs: number,
  ): void {
    const last = this.recent.get(anchorId);
    // A word stands over the name plate and the numbers (ui/styles/fights.css), it is not one of their row.
    const word = isWord(kind);
    const slot = !word && last && nowMs - last.atMs < 150 ? last.slot + 1 : 0;
    if (!word) this.recent.set(anchorId, { atMs: nowMs, slot });

    const element = document.createElement('div');
    element.className = `floating-text floating-text--${kind}`;
    element.textContent = text;
    if (kind === 'broken') {
      const bar = document.createElement('span');
      bar.className = 'floating-text__broken';
      bar.setAttribute('aria-hidden', 'true');
      element.prepend(bar);
    }
    const object = new CSS2DObject(element);
    object.center.set(0.5, 1);
    object.position.set(x, top, z);
    this.group.add(object);
    const lifeS = word ? FLOAT_WORD_S : FLOAT_S;
    this.items.push({ object, element, bornMs: nowMs, slot, baseY: top, lifeS });
    while (this.items.length > MAX_FLOATING) this.drop(0);
  }

  update(nowMs: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i] as Floating;
      const state = floatState((nowMs - item.bornMs) / 1000, item.slot, item.lifeS);
      if (!state.alive) {
        this.drop(i);
        continue;
      }
      item.object.position.y = item.baseY + state.rise;
      item.element.style.opacity = String(state.opacity);
    }
    for (const [id, entry] of this.recent) {
      if (nowMs - entry.atMs > FLOAT_S * 1000) this.recent.delete(id);
    }
  }

  clear(): void {
    while (this.items.length > 0) this.drop(this.items.length - 1);
    this.recent.clear();
  }

  private drop(index: number): void {
    const [item] = this.items.splice(index, 1);
    // CSS2DObject removes its element only when it is removed itself.
    item?.object.removeFromParent();
  }
}
