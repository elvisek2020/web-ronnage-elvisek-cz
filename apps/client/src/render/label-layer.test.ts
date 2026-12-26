import type { Object3D } from 'three';
import { Group, PerspectiveCamera, Scene } from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LabelLayer, WorldLabel } from './label-layer';

/** An element that counts what is written into its style. */
class Element {
  writes = 0;
  parentNode: Element | null = null;
  readonly ownerDocument = { defaultView: { Element } };
  readonly style: Record<string, unknown> = new Proxy<Record<string, unknown>>(
    {},
    { set: (style, name, value) => ((this.writes += 1), Reflect.set(style, name, value)) },
  );
  setAttribute(): void {}
  append(child: Element): void {
    child.parentNode = this;
  }
  appendChild(child: Element): void {
    this.append(child);
  }
  remove(): void {
    this.parentNode = null;
  }
  get said(): Record<string, unknown> {
    const { display, transform, transformOrigin, zIndex } = this.style;
    // What nobody sees may say what it likes.
    if (display === 'none') return { display };
    return { display, transform, transformOrigin, zIndex: String(zIndex), in: !!this.parentNode };
  }
}
type Label = CSS2DObject | WorldLabel;

/** The same small world twice, once for each of the two. */
function world(label: (element: HTMLElement) => Label) {
  const scene = new Scene();
  const elements: Element[] = [];
  const make = (parent: Object3D, x: number, y: number, z: number): Label => {
    const element = new Element();
    elements.push(element);
    const one = label(element as unknown as HTMLElement);
    one.position.set(x, y, z);
    parent.add(one);
    return one;
  };
  const wolf = new Group();
  wolf.position.set(3, 0, -10);
  wolf.scale.setScalar(1.4);
  wolf.rotation.y = 0.7;
  const deep = new Group();
  wolf.add(deep);
  scene.add(wolf);
  const plates = {
    onWolf: make(deep, 0, 1.2, 0),
    near: make(scene, 0, 1, -4),
    far: make(scene, -6, 2, -60),
    behind: make(scene, 0, 1, 30),
    first: make(scene, 1, 1, -20),
  };
  plates.near.center.set(0.5, 1);
  plates.near.rotation2D = 0.2;
  plates.first.renderOrder = 5;
  const camera = new PerspectiveCamera(45, 1.5, 0.5, 200);
  camera.position.set(0, 3, 6);
  return { scene, wolf, deep, camera, elements, ...plates };
}

beforeEach(() => vi.stubGlobal('document', { createElement: () => new Element() }));
afterEach(() => vi.unstubAllGlobals());

describe('LabelLayer', () => {
  const both = () => {
    const [mine, theirs] = [world((e) => new WorldLabel(e)), world((e) => new CSS2DObject(e))];
    const [layer, renderer] = [new LabelLayer(), new CSS2DRenderer()];
    layer.setSize(1373, 922);
    renderer.setSize(1373, 922);
    /** One picture of both after `change`; every element must say the same. */
    const same = (change: (of: ReturnType<typeof world>) => void = () => undefined) => {
      for (const of of [mine, theirs]) {
        change(of);
        // The picture itself comes first (`post.render`).
        of.scene.updateMatrixWorld();
        of.camera.updateMatrixWorld();
      }
      layer.render(mine.scene, mine.camera);
      renderer.render(theirs.scene, theirs.camera);
      expect(mine.elements.map(({ said }) => said)).toEqual(
        theirs.elements.map(({ said }) => said),
      );
    };
    return { layer, mine, same };
  };

  it('says exactly what the CSS2DRenderer of three says, whatever happens', () => {
    const { same } = both();
    same();
    same(({ wolf, camera }) => {
      wolf.position.x += 0.4;
      camera.position.z += 1;
      camera.rotation.y = 0.1;
    });
    same(({ wolf }) => (wolf.visible = false));
    same(({ wolf, far }) => {
      wolf.visible = true;
      far.visible = false;
    });
    same(({ near }) => void near.removeFromParent());
    same(({ scene, near }) => void scene.add(near));
    same(({ first, near }) => {
      first.renderOrder = 0;
      near.center.set(0, 0);
    });
  });

  it('writes nothing into the page while nothing changes', () => {
    const { layer, mine, same } = both();
    same();
    const writes = () => mine.elements.map((element) => element.writes);
    const before = writes();
    layer.render(mine.scene, mine.camera);
    expect(writes()).toEqual(before);
  });

  it('knows a label that moved after the picture, and leaves those of another scene alone', () => {
    const { layer, mine, same } = both();
    same();
    const other = world((e) => new WorldLabel(e));
    const { transform } = mine.elements[1]!.style;
    mine.near.position.y += 1;
    layer.render(mine.scene, mine.camera);
    expect(mine.elements[1]!.style.transform).not.toBe(transform);
    expect(other.elements.every(({ style }) => style.transform === undefined)).toBe(true);
  });
});
