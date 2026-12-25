/**
 * M4.8 wiring of the mouse scheme in `bindWorldInput` (docs/milestones/M4.8.md §4): the pointer
 * events of the canvas reach the pure click rules (`click-intent.ts`) and the right target method.
 * Node environment: a minimal fake canvas / viewport / window stands in for the DOM.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import type { ClickAttackMode } from '../settings/settings-schema';
import type { ClickedEntity } from './click-intent';
import { defaultBindings } from './keymap';
import { bindWorldInput, type WorldInput, type WorldInputTarget } from './pointer';

type Listener = (event: unknown) => void;

class FakeEventTarget {
  readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

/** Stands in for `HTMLCanvasElement` (`canvasOf` checks `instanceof`). */
class FakeCanvas {
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
  setPointerCapture(): void {}
}

/** Stands in for a ground-drop label in the label layer (`render/loot.ts`, `data-loot-id`). */
class FakeLabel {
  readonly captured: number[] = [];
  constructor(readonly lootId: number) {}
  closest(selector: string): FakeLabel | null {
    return selector === '[data-loot-id]' ? this : null;
  }
  getAttribute(name: string): string | null {
    return name === 'data-loot-id' ? String(this.lootId) : null;
  }
  setPointerCapture(pointerId: number): void {
    this.captured.push(pointerId);
  }
}

/** Stands in for the chat's message list (`world-through.ts`); it is not inside the viewport. */
class FakeHudArea {
  readonly clientHeight = 400;
  constructor(readonly scrollHeight: number) {}
  hasAttribute(name: string): boolean {
    return name === 'data-world-through';
  }
}

class FakeViewport extends FakeEventTarget {
  readonly labels = new Set<FakeLabel>();
  constructor(readonly canvas: FakeCanvas) {
    super();
  }
  contains(node: unknown): boolean {
    return node === this.canvas || this.labels.has(node as FakeLabel);
  }
  querySelector(selector: string): FakeCanvas | null {
    return selector === 'canvas' ? this.canvas : null;
  }
}

interface Scene {
  /** Entity id under the pointer (`pick`). */
  picked: number | null;
  entities: Map<number, ClickedEntity>;
  target: number | null;
  mode: ClickAttackMode;
  /** M4.14: the world map is open (`App.mapOpen`; `App.inWorld` is false then). */
  mapOpen?: boolean;
}

function fakeTarget(scene: Scene) {
  const camera = new PerspectiveCamera(50, 800 / 600, 0.1, 500);
  camera.position.set(0, 20, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const calls = {
    moveTo: vi.fn<(x: number, z: number) => void>(),
    select: vi.fn<(id: number) => void>(),
    attack: vi.fn<(id: number | null) => void>(),
    interact: vi.fn<(id: number) => void>(),
    pickup: vi.fn<(id: number) => void>(),
    toggleSit: vi.fn<() => void>(),
    toggleMap: vi.fn<() => void>(),
    rotateByPixels: vi.fn<(dx: number) => void>(),
    tiltByPixels: vi.fn<(dy: number) => void>(),
  };
  const target: WorldInputTarget = {
    camera: () => camera,
    enabled: () => scene.mapOpen !== true,
    moveTo: calls.moveTo,
    stop: () => {},
    rotateByPixels: calls.rotateByPixels,
    tiltByPixels: calls.tiltByPixels,
    pick: () => scene.picked,
    classify: (id) => scene.entities.get(id) ?? null,
    targetId: () => scene.target,
    clickAttackMode: () => scene.mode,
    select: calls.select,
    attack: calls.attack,
    interact: calls.interact,
    pickup: calls.pickup,
    toggleSit: calls.toggleSit,
    tabTarget: () => {},
    toggleStats: () => {},
    overlayOpen: () => scene.mapOpen === true,
    mapOpen: () => scene.mapOpen === true,
    toggleMap: calls.toggleMap,
    zoomMinimap: () => {},
    runHoldChanged: () => {},
    toggleRun: () => {},
    moveKeysChanged: () => {},
  };
  return { target, calls };
}

const MOB: ClickedEntity = { id: 7, kind: 'mob', dead: false };
const DEAD_MOB: ClickedEntity = { id: 8, kind: 'mob', dead: true };
const PLAYER: ClickedEntity = { id: 9, kind: 'player', dead: false };
const LOOT: ClickedEntity = { id: 30, kind: 'loot', dead: false };

describe('bindWorldInput mouse scheme (M4.8)', () => {
  let canvas: FakeCanvas;
  let viewport: FakeViewport;
  let win: FakeEventTarget;
  let input: WorldInput | null = null;
  let scene: Scene;

  beforeEach(() => {
    vi.stubGlobal('HTMLCanvasElement', FakeCanvas);
    win = new FakeEventTarget();
    vi.stubGlobal('window', win);
    canvas = new FakeCanvas();
    viewport = new FakeViewport(canvas);
    scene = {
      picked: null,
      entities: new Map([MOB, DEAD_MOB, PLAYER, LOOT].map((e) => [e.id, e])),
      target: null,
      mode: 'instant',
    };
  });

  afterEach(() => {
    input?.dispose();
    input = null;
    vi.unstubAllGlobals();
  });

  const bind = () => {
    const fake = fakeTarget(scene);
    input = bindWorldInput(viewport as unknown as HTMLElement, fake.target, () =>
      defaultBindings(),
    );
    return fake.calls;
  };
  const pointer = (
    type: string,
    button: number,
    x = 400,
    y = 300,
    pointerId = 1,
    on: unknown = canvas,
  ) => {
    viewport.emit(type, {
      type,
      button,
      pointerId,
      clientX: x,
      clientY: y,
      target: on,
      preventDefault: () => {},
    });
  };
  /** Emits `contextmenu` on `on`; true when the browser menu was suppressed. */
  const contextMenu = (on: unknown): boolean => {
    let prevented = false;
    viewport.emit('contextmenu', {
      target: on,
      preventDefault: () => {
        prevented = true;
      },
    });
    return prevented;
  };
  const rightClick = (dragPx = 0) => {
    pointer('pointerdown', 2);
    if (dragPx > 0) pointer('pointermove', 2, 400 + dragPx, 300);
    pointer('pointerup', 2, 400 + dragPx, 300);
  };

  it('left click on the ground walks there (no attack, no selection)', () => {
    const calls = bind();
    pointer('pointerdown', 0);
    expect(calls.moveTo).toHaveBeenCalledTimes(1);
    expect(calls.attack).not.toHaveBeenCalled();
    expect(calls.select).not.toHaveBeenCalled();
  });

  describe('fingers (iPad)', () => {
    const finger = (type: string, pointerId: number, x: number, y: number) =>
      viewport.emit(type, {
        type,
        pointerType: 'touch',
        button: type === 'pointermove' ? -1 : 0,
        pointerId,
        clientX: x,
        clientY: y,
        target: canvas,
      });

    it('a tap clicks when the finger is lifted', () => {
      const calls = bind();
      finger('pointerdown', 5, 400, 300);
      expect(calls.moveTo).not.toHaveBeenCalled();
      finger('pointerup', 5, 402, 300);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
      scene.picked = MOB.id;
      finger('pointerdown', 6, 400, 300);
      finger('pointerup', 6, 400, 300);
      expect(calls.attack).toHaveBeenCalledWith(MOB.id);
    });

    it('one dragged finger does nothing', () => {
      const calls = bind();
      finger('pointerdown', 5, 400, 300);
      finger('pointermove', 5, 440, 300);
      finger('pointerup', 5, 440, 300);
      expect(calls.rotateByPixels).not.toHaveBeenCalled();
      expect(calls.moveTo).not.toHaveBeenCalled();
    });

    it('two dragged fingers turn and tilt the camera and the character stays', () => {
      const calls = bind();
      finger('pointerdown', 5, 300, 300);
      finger('pointerdown', 6, 400, 300);
      expect(input?.cameraRotating()).toBe(true);
      finger('pointermove', 5, 320, 290);
      finger('pointermove', 6, 420, 290);
      expect(calls.rotateByPixels.mock.calls).toEqual([[10], [10]]);
      expect(calls.tiltByPixels.mock.calls).toEqual([[-5], [-5]]);
      finger('pointerup', 5, 320, 290);
      finger('pointerup', 6, 420, 290);
      expect(input?.cameraRotating()).toBe(false);
      expect(calls.moveTo).not.toHaveBeenCalled();
    });

    /** The chat lies over the world; its events arrive at the window, never at the viewport. */
    const onChat = (type: string, pointerId: number, over: object = {}) =>
      win.emit(type, {
        type,
        pointerType: 'touch',
        button: 0,
        pointerId,
        isPrimary: true,
        clientX: 400,
        clientY: 300,
        target: new FakeHudArea(400),
        ...over,
      });

    it('a tap on the empty chat walks, although Safari lifts the finger there and not on the canvas', () => {
      const calls = bind();
      // A computer never gets this listener.
      expect(win.listeners.has('pointerup')).toBe(false);
      onChat('pointerdown', 5);
      onChat('pointerup', 5);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
      // And the world still hears the next one.
      scene.picked = MOB.id;
      finger('pointerdown', 6, 400, 300);
      finger('pointerup', 6, 400, 300);
      expect(calls.attack).toHaveBeenCalledWith(MOB.id);
    });

    it('a finger the browser never lifted is forgotten with the next one that is alone', () => {
      const calls = bind();
      onChat('pointerdown', 5);
      onChat('pointerdown', 6);
      onChat('pointerup', 6);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
      // A second one beside it is still the camera.
      onChat('pointerdown', 7);
      onChat('pointerdown', 8, { isPrimary: false });
      expect(input?.cameraRotating()).toBe(true);
      onChat('pointercancel', 7);
      onChat('pointercancel', 8, { isPrimary: false });
      expect(input?.cameraRotating()).toBe(false);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
    });

    it('a touch the browser takes away does not click', () => {
      const calls = bind();
      finger('pointerdown', 5, 400, 300);
      finger('pointercancel', 5, 400, 300);
      expect(calls.moveTo).not.toHaveBeenCalled();
    });
  });

  it('left click on a living mob attacks it at once (instant)', () => {
    const calls = bind();
    scene.picked = MOB.id;
    pointer('pointerdown', 0);
    expect(calls.attack).toHaveBeenCalledWith(MOB.id);
    expect(calls.moveTo).not.toHaveBeenCalled();
  });

  it('second_click: the first click selects, a click on the selected mob attacks', () => {
    const calls = bind();
    scene.mode = 'second_click';
    scene.picked = MOB.id;
    pointer('pointerdown', 0);
    expect(calls.select).toHaveBeenCalledWith(MOB.id);
    expect(calls.attack).not.toHaveBeenCalled();
    scene.target = MOB.id;
    pointer('pointerdown', 0);
    expect(calls.attack).toHaveBeenCalledWith(MOB.id);
  });

  it('left click on a player or a dead mob only selects', () => {
    const calls = bind();
    scene.picked = PLAYER.id;
    pointer('pointerdown', 0);
    scene.picked = DEAD_MOB.id;
    pointer('pointerdown', 0);
    expect(calls.select.mock.calls).toEqual([[PLAYER.id], [DEAD_MOB.id]]);
    expect(calls.attack).not.toHaveBeenCalled();
  });

  it('right click without drag interacts and never attacks; a right drag turns the camera', () => {
    const calls = bind();
    scene.picked = MOB.id;
    rightClick();
    expect(calls.interact).toHaveBeenCalledWith(MOB.id);
    expect(calls.attack).not.toHaveBeenCalled();
    calls.interact.mockClear();
    rightClick(60);
    expect(calls.interact).not.toHaveBeenCalled();
    expect(calls.rotateByPixels).toHaveBeenCalled();
    expect(calls.attack).not.toHaveBeenCalled();
  });

  it('M5 §10.6: left click on a drop picks it up (no walk, no attack, no selection)', () => {
    const calls = bind();
    scene.picked = LOOT.id;
    pointer('pointerdown', 0);
    expect(calls.pickup).toHaveBeenCalledWith(LOOT.id);
    expect(calls.moveTo).not.toHaveBeenCalled();
    expect(calls.attack).not.toHaveBeenCalled();
    expect(calls.select).not.toHaveBeenCalled();
  });

  it('M5 §10.6: right click on a drop goes to interact (the app picks it up)', () => {
    const calls = bind();
    scene.picked = LOOT.id;
    rightClick();
    expect(calls.interact).toHaveBeenCalledWith(LOOT.id);
    expect(calls.pickup).not.toHaveBeenCalled();
  });

  it('M5 × M4.8: a right click on a drop label picks it up and keeps the browser menu closed', () => {
    const calls = bind();
    const label = new FakeLabel(LOOT.id);
    viewport.labels.add(label);
    // The ray at the label (about 1 m above the sack) hits nothing: the label's id decides.
    scene.picked = null;
    pointer('pointerdown', 2, 400, 300, 1, label);
    pointer('pointerup', 2, 401, 300, 1, label);
    expect(contextMenu(label)).toBe(true);
    expect(calls.interact).toHaveBeenCalledWith(LOOT.id);
    expect(label.captured).toEqual([1]);
    expect(calls.moveTo).not.toHaveBeenCalled();
    expect(calls.rotateByPixels).not.toHaveBeenCalled();
  });

  it('M5 × M4.8: a right drag that starts on a drop label turns the camera (no pickup)', () => {
    const calls = bind();
    const label = new FakeLabel(LOOT.id);
    viewport.labels.add(label);
    pointer('pointerdown', 2, 400, 300, 1, label);
    pointer('pointermove', 2, 460, 300, 1, label);
    pointer('pointerup', 2, 460, 300, 1, label);
    expect(calls.rotateByPixels).toHaveBeenCalledWith(60);
    expect(calls.interact).not.toHaveBeenCalled();
  });

  it('the browser menu stays open outside the canvas and drop labels; left presses on labels are ignored', () => {
    const calls = bind();
    const label = new FakeLabel(LOOT.id);
    expect(contextMenu(label)).toBe(false); // not inside the viewport
    expect(contextMenu({})).toBe(false);
    expect(contextMenu(canvas)).toBe(true);
    viewport.labels.add(label);
    pointer('pointerdown', 0, 400, 300, 1, label);
    expect(calls.pickup).not.toHaveBeenCalled();
    expect(calls.moveTo).not.toHaveBeenCalled();
  });

  it('a right click on a drop drops a ground click still waiting in the throttle', () => {
    vi.useFakeTimers();
    try {
      const calls = bind();
      pointer('pointerdown', 0, 400, 300);
      pointer('pointerdown', 0, 420, 300); // coalesced: waits in the throttle
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
      scene.picked = LOOT.id;
      rightClick();
      expect(calls.interact).toHaveBeenCalledWith(LOOT.id);
      vi.advanceTimersByTime(500);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a right click on a mob keeps a waiting ground click (select only, the walk goes on)', () => {
    vi.useFakeTimers();
    try {
      const calls = bind();
      pointer('pointerdown', 0, 400, 300);
      pointer('pointerdown', 0, 420, 300);
      scene.picked = MOB.id;
      rightClick();
      vi.advanceTimersByTime(500);
      expect(calls.moveTo).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('empty HUD area that lets the mouse through (M4.13)', () => {
    const press = (button: number, on: unknown) => {
      win.emit('pointerdown', {
        type: 'pointerdown',
        button,
        pointerId: 1,
        clientX: 400,
        clientY: 300,
        target: on,
        preventDefault: () => {},
      });
    };
    const menuPrevented = (on: unknown): boolean => {
      const preventDefault = vi.fn();
      win.emit('contextmenu', { target: on, preventDefault });
      return preventDefault.mock.calls.length > 0;
    };

    it('a left press walks or attacks like on the canvas', () => {
      const calls = bind();
      const area = new FakeHudArea(400);
      press(0, area);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
      scene.picked = MOB.id;
      press(0, area);
      expect(calls.attack).toHaveBeenCalledWith(MOB.id);
    });

    it('a right drag turns the camera (captured by the canvas) without the browser menu', () => {
      const calls = bind();
      const area = new FakeHudArea(400);
      const capture = vi.spyOn(canvas, 'setPointerCapture');
      press(2, area);
      expect(capture).toHaveBeenCalledWith(1);
      expect(menuPrevented(area)).toBe(true);
      pointer('pointermove', 2, 460, 300);
      pointer('pointerup', 2, 460, 300);
      expect(calls.rotateByPixels).toHaveBeenCalledWith(60);
    });

    it('the browser does not select text or focus the list, a text field loses the focus', () => {
      bind();
      const mouseDown = (on: unknown): boolean => {
        const preventDefault = vi.fn();
        win.emit('mousedown', { target: on, preventDefault });
        return preventDefault.mock.calls.length > 0;
      };
      const blur = vi.fn();
      vi.stubGlobal('document', { activeElement: { blur } });
      expect(mouseDown(new FakeHudArea(401))).toBe(false);
      expect(mouseDown({})).toBe(false);
      expect(blur).not.toHaveBeenCalled();
      expect(mouseDown(new FakeHudArea(400))).toBe(true);
      expect(blur).toHaveBeenCalledTimes(1);
    });

    it('a list that the same press hides (the end of a chat peek) still lets it through', () => {
      const calls = bind();
      const hidden = { hasAttribute: () => true, scrollHeight: 0, clientHeight: 0 };
      press(0, hidden);
      expect(calls.moveTo).toHaveBeenCalledTimes(1);
    });

    it('an overflowing list and other HUD elements keep the mouse', () => {
      const calls = bind();
      for (const target of [new FakeHudArea(401), {}, null, canvas]) press(0, target);
      expect(calls.moveTo).not.toHaveBeenCalled();
      expect(menuPrevented(new FakeHudArea(401))).toBe(false);
      input?.dispose();
      press(0, new FakeHudArea(400));
      expect(calls.moveTo).not.toHaveBeenCalled();
    });
  });

  it('right click on the ground does nothing', () => {
    const calls = bind();
    rightClick();
    expect(calls.interact).not.toHaveBeenCalled();
    expect(calls.moveTo).not.toHaveBeenCalled();
  });

  it('the sit key (V by default) toggles sitting', () => {
    const calls = bind();
    win.emit('keydown', {
      code: 'KeyV',
      repeat: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      target: null,
      preventDefault: () => {},
    });
    expect(calls.toggleSit).toHaveBeenCalledTimes(1);
  });

  it('M4.14: the map key opens the map and closes it again although the world input is off', () => {
    const calls = bind();
    calls.toggleMap.mockImplementation(() => {
      scene.mapOpen = scene.mapOpen !== true;
    });
    const press = (code: string) => {
      const preventDefault = vi.fn();
      win.emit('keydown', {
        code,
        repeat: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        shiftKey: false,
        target: null,
        preventDefault,
      });
      win.emit('keyup', { code });
      return preventDefault.mock.calls.length > 0;
    };
    for (let i = 1; i <= 20; i++) {
      press('KeyM');
      expect(calls.toggleMap).toHaveBeenCalledTimes(i);
      expect(scene.mapOpen).toBe(i % 2 === 1);
    }
    press('KeyM');
    // While the map is open no other key reaches the world.
    press('KeyV');
    expect(calls.toggleSit).not.toHaveBeenCalled();
    expect(press('KeyM')).toBe(true);
    expect(scene.mapOpen).toBe(false);
  });
});
