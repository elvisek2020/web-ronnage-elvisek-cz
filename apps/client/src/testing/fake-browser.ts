/**
 * Test only (M4.20, step R2): a browser small enough for Node and real enough to run the whole client in it:
 * `main.ts` with the real `App`, HUD and windows. It extends the elements of `ui/admin/test-dom.ts` by what those
 * tests did not need: events that go down and up the tree and through `document` and `window` (the client has seven
 * key listeners whose order matters), selectors, places on the screen, a canvas that swallows everything, frames
 * that run when the scene says so. No layout, no CSS, no WebGL: the trace does not see them.
 */
import { vi } from 'vitest';
import { FakeElement, installFakeDocument } from '../ui/admin/test-dom';

// --- events ---------------------------------------------------------------------------------------------

/** An event on its way; plain fields of the caller (`key`, `code`, `button`, …) are copied in. */
export interface TraceEvent {
  type: string;
  target: unknown;
  currentTarget: unknown;
  defaultPrevented: boolean;
  timeStamp: number;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
  [field: string]: unknown;
}

type Listener = ((event: TraceEvent) => void) | { handleEvent(event: TraceEvent): void };
interface Bound {
  readonly type: string;
  readonly listener: Listener;
  readonly capture: boolean;
  readonly once: boolean;
}
type ListenerOptions = boolean | { capture?: boolean; once?: boolean } | undefined;

const captures = (options: ListenerOptions): boolean =>
  typeof options === 'object' ? options.capture === true : options === true;

/** The listeners of one node, called in the order they came. */
class Listeners {
  private bound: Bound[] = [];

  add(type: string, listener: Listener | null, options?: ListenerOptions): void {
    if (!listener) return;
    const capture = captures(options);
    if (this.bound.some((b) => b.type === type && b.listener === listener && b.capture === capture))
      return;
    const once = typeof options === 'object' && options.once === true;
    this.bound.push({ type, listener, capture, once });
  }

  remove(type: string, listener: Listener | null, options?: ListenerOptions): void {
    const capture = captures(options);
    this.bound = this.bound.filter(
      (b) => b.type !== type || b.listener !== listener || b.capture !== capture,
    );
  }

  run(event: TraceEvent, capture: boolean, stopped: () => boolean): void {
    for (const entry of [...this.bound]) {
      if (entry.type !== event.type || entry.capture !== capture || !this.bound.includes(entry))
        continue;
      if (entry.once) this.bound = this.bound.filter((other) => other !== entry);
      if (typeof entry.listener === 'function') entry.listener(event);
      else entry.listener.handleEvent(event);
      if (stopped()) return;
    }
  }

  /** What is still bound, for leaks (`keydown*` = in the capture phase). */
  types(): string[] {
    return this.bound.map(({ type, capture }) => (capture ? `${type}*` : type)).sort();
  }
}

/** Events that stay at their target. */
const NO_BUBBLE = new Set(['focus', 'blur', 'load', 'error', 'pointerenter', 'pointerleave']);

let documentListeners = new Listeners();
let windowListeners = new Listeners();

/** Sends an event down from the window to `target` and up again; returns it. */
export function dispatch(
  target: TraceElement | 'window' | 'document',
  type: string,
  init: Readonly<Record<string, unknown>> = {},
): TraceEvent {
  let stopped = false;
  let halted = false;
  const node = typeof target === 'string' ? globalThis[target] : target;
  const event: TraceEvent = {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    detail: 0,
    ...init,
    type,
    target: node,
    currentTarget: null,
    defaultPrevented: false,
    timeStamp: typeof init.timeStamp === 'number' ? init.timeStamp : performance.now(),
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      halted = true;
    },
  };
  const path: { at: unknown; listeners: Listeners }[] = [
    { at: globalThis.window, listeners: windowListeners },
  ];
  if (target !== 'window') path.push({ at: globalThis.document, listeners: documentListeners });
  if (typeof target !== 'string') {
    const up: TraceElement[] = [];
    for (let at: FakeElement | null = target; at; at = at.parent) {
      if (at instanceof TraceElement) up.push(at);
    }
    for (const at of up.reverse()) path.push({ at, listeners: at.bound });
  }
  const visit = ({ at, listeners }: (typeof path)[number], capture: boolean) => {
    event.currentTarget = at;
    listeners.run(event, capture, () => halted);
    return !stopped;
  };
  if (!path.every((step) => visit(step, true))) return event;
  if (NO_BUBBLE.has(type)) {
    const last = path.at(-1);
    if (last) visit(last, false);
  } else path.reverse().every((step) => visit(step, false));
  return event;
}

// --- selectors ------------------------------------------------------------------------------------------

type Test = (node: FakeElement) => boolean;
interface Step {
  readonly test: Test;
  /** How the step hangs on the one before it. */
  readonly child: boolean;
}

/** Splits at `mark` characters that are inside no bracket, parenthesis or quote. */
function splitOutside(text: string, mark: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '[' || char === '(')) depth += 1;
    else if (!quoted && (char === ']' || char === ')')) depth -= 1;
    if (depth === 0 && !quoted && mark.test(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

const classes = new Map<string, ReadonlySet<string>>();
/** Classes of an element; the same few texts are asked for thousands of times. */
export function classesOf({ className }: FakeElement): ReadonlySet<string> {
  let known = classes.get(className);
  if (!known) classes.set(className, (known = new Set(className.split(/\s+/u).filter(Boolean))));
  return known;
}

const TOKEN =
  /^(?:([a-z][\w-]*|\*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="?((?:[^"\\\]]|\\.)*)"?)?\]|:not\((.*?)\)|:([a-z-]+))/iu;

/** Properties that are attributes in a real document. */
const flagOf = (node: FakeElement, name: string): boolean =>
  (name === 'hidden' && node.hidden) ||
  (name === 'disabled' && node.disabled) ||
  (name === 'inert' && (node as FakeElement & { inert?: boolean }).inert === true) ||
  node.hasAttribute(name);

function compound(text: string): Test {
  const tests: Test[] = [];
  let rest = text.trim();
  while (rest !== '') {
    const match = TOKEN.exec(rest);
    if (!match) throw new Error(`unsupported selector ${text}`);
    const [all, tag, className, id, name, value, not, pseudo] = match;
    rest = rest.slice(all.length);
    if (tag !== undefined) {
      if (tag !== '*') tests.push((node) => node.tagName === tag.toUpperCase());
    } else if (className !== undefined) tests.push((node) => classesOf(node).has(className));
    else if (id !== undefined) tests.push((node) => node.id === id);
    else if (name !== undefined) {
      const wanted = value?.replace(/\\(.)/gu, '$1');
      tests.push((node) =>
        wanted === undefined ? flagOf(node, name) : node.getAttribute(name) === wanted,
      );
    } else if (not !== undefined) {
      const inner = compound(not);
      tests.push((node) => !inner(node));
    } else if (pseudo === 'disabled') tests.push((node) => node.disabled);
    else if (pseudo === 'hover' || pseudo === 'focus-visible') tests.push(() => false);
    else throw new Error(`unsupported selector ${text}`);
  }
  return (node) => tests.every((test) => test(node));
}

const parsed = new Map<string, Step[][]>();

function stepsOf(selector: string): Step[][] {
  let known = parsed.get(selector);
  if (!known) {
    known = splitOutside(selector, /,/u).map((one) => {
      const steps: Step[] = [];
      let child = false;
      for (const word of splitOutside(one.replace(/\s*>\s*/gu, ' > '), /\s/u)) {
        if (word === '') continue;
        if (word === '>') child = true;
        else {
          steps.push({ test: compound(word), child });
          child = false;
        }
      }
      return steps;
    });
    parsed.set(selector, known);
  }
  return known;
}

function fits(node: FakeElement, steps: readonly Step[], index = steps.length - 1): boolean {
  const step = steps[index];
  if (!step?.test(node)) return false;
  if (index === 0) return true;
  if (step.child) return node.parent !== null && fits(node.parent, steps, index - 1);
  for (let up = node.parent; up; up = up.parent) if (fits(up, steps, index - 1)) return true;
  return false;
}

// --- elements ------------------------------------------------------------------------------------------

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Size of the window; the world fills it. */
export const VIEW = { width: 1440, height: 900 } as const;
const NOWHERE: Box = { left: 0, top: 0, width: 0, height: 0 };
/**
 * Where the large windows stand, by class; everything else has no size. The numbers are made up: they only say
 * that the picture moves aside, the chat ends left of a window, and „Síň slávy“ lies over it.
 */
const PLACES: readonly (readonly [string, Box])[] = [
  ['trace-viewport', { left: 0, top: 0, ...VIEW }],
  ['character-window', { left: 720, top: 140, width: 640, height: 600 }],
  ['npc-dialogue', { left: 320, top: 540, width: 800, height: 300 }],
  ['shop-window', { left: 260, top: 90, width: 920, height: 700 }],
  ['quest-window', { left: 300, top: 90, width: 840, height: 700 }],
  ['world-atlas__viewport', { left: 40, top: 60, width: 1000, height: 780 }],
  ['fame-window', { left: 240, top: 240, width: 640, height: 540 }],
  ['nav-minimap__canvas', { left: 1220, top: 20, width: 200, height: 200 }],
  // M6.7: nobody of the traces stands there.
  ['stick-area', { left: 14, top: 540, width: 280, height: 280 }],
];

/** Things the trace wants to hear about at the moment they happen. */
interface BrowserHooks {
  /** `element.dataset[name] = value`. */
  data?(name: string, value: string): void;
  /** Text drawn on a canvas that hangs in the page. */
  drawnText?(text: string): void;
  /** `element.animate(…)` of an element with these classes. */
  animated?(className: string): void;
}
let hooks: BrowserHooks = {};

export class TraceElement extends FakeElement {
  readonly bound = new Listeners();
  inert = false;
  tabIndex = 0;
  type = '';
  title = '';
  src = '';
  scrollTop = 0;
  scrollHeight = 0;
  isContentEditable = false;
  private readonly vars = new Map<string, string>();
  override readonly style = {
    setProperty: (name: string, value: string) => {
      this.vars.set(name, value);
      return undefined;
    },
    removeProperty: (name: string) => {
      this.vars.delete(name);
      return '';
    },
    getPropertyValue: (name: string) => this.vars.get(name) ?? '',
  };
  override readonly dataset: Record<string, string | undefined> = new Proxy(
    {},
    {
      get: (_, name) => this.attributes.get(dataName(name)),
      set: (_, name, value) => {
        this.attributes.set(dataName(name), String(value));
        hooks.data?.(String(name), String(value));
        return true;
      },
      deleteProperty: (_, name) => {
        this.attributes.delete(dataName(name));
        return true;
      },
    },
  );

  constructor(tag: string) {
    super(tag);
    if (tag === 'canvas') this.context = canvasContext(this);
  }

  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.attributes.set('id', value);
  }

  // --- tree ---

  private adopt(nodes: readonly (FakeElement | string)[]): FakeElement[] {
    return nodes.flatMap((node) => {
      if (typeof node === 'string') return [textNode(node)];
      if (node.tagName === '#FRAGMENT') return node.children.splice(0);
      node.remove();
      return [node];
    });
  }

  override append(...nodes: (FakeElement | string)[]): void {
    super.append(...this.adopt(nodes));
  }

  override prepend(...nodes: FakeElement[]): void {
    for (const node of this.adopt(nodes).reverse()) super.prepend(node);
  }

  private beside(offset: 0 | 1, nodes: readonly FakeElement[]): void {
    const { parent } = this;
    if (!parent) return;
    const kids = this.adopt(nodes);
    parent.children.splice(parent.children.indexOf(this) + offset, 0, ...kids);
    for (const kid of kids) kid.parent = parent;
  }

  before(...nodes: FakeElement[]): void {
    this.beside(0, nodes);
  }

  after(...nodes: FakeElement[]): void {
    this.beside(1, nodes);
  }

  replaceWith(...nodes: FakeElement[]): void {
    this.beside(0, nodes);
    this.remove();
  }

  override insertBefore(node: FakeElement, before: FakeElement | null): FakeElement {
    if (before instanceof TraceElement) before.before(node);
    else this.append(node);
    return node;
  }

  appendChild(node: FakeElement): FakeElement {
    this.append(node);
    return node;
  }

  get childNodes(): FakeElement[] {
    return this.children;
  }
  get firstElementChild(): FakeElement | null {
    return this.children.find(({ tagName }) => tagName !== '#TEXT') ?? null;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.findLast(({ tagName }) => tagName !== '#TEXT') ?? null;
  }
  get lastChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get nextElementSibling(): FakeElement | null {
    const kids = this.parent?.children ?? [];
    return kids[kids.indexOf(this) + 1] ?? null;
  }

  matches(selector: string): boolean {
    return stepsOf(selector).some((steps) => fits(this, steps));
  }

  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    return this.parent instanceof TraceElement ? this.parent.closest(selector) : null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const all = stepsOf(selector);
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (all.some((steps) => fits(child, steps))) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  override querySelector<T = FakeElement>(selector: string): T | null {
    return (this.querySelectorAll(selector)[0] ?? null) as T | null;
  }

  toggleAttribute(name: string, force?: boolean): boolean {
    const on = force ?? !this.hasAttribute(name);
    if (on) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return on;
  }

  // --- events ---

  override addEventListener(type: string, listener: Listener, options?: ListenerOptions): void {
    this.bound.add(type, listener, options);
  }

  override removeEventListener(type: string, listener: Listener, options?: ListenerOptions): void {
    this.bound.remove(type, listener, options);
  }

  override click(): void {
    if (this.disabled) return;
    const isBox = this.tagName === 'INPUT' && this.getAttribute('type') === 'checkbox';
    if (isBox) this.checked = !this.checked;
    // `detail` 0 = pressed by the keyboard, 1 = by the mouse, which is what the scenes mean.
    const { defaultPrevented } = dispatch(this, 'click', { detail: 1, button: 0 });
    if (isBox) dispatch(this, 'change');
    if (defaultPrevented || this.getAttribute('type') !== 'submit') return;
    const form = this.closest('form');
    if (form instanceof TraceElement) dispatch(form, 'submit');
  }

  dispatchEvent(event: { readonly type: string }): boolean {
    return !dispatch(this, event.type).defaultPrevented;
  }

  override focus(): void {
    const before = document.activeElement as unknown;
    if (before === this || !this.isConnected) return;
    if (before instanceof TraceElement) dispatch(before, 'blur');
    super.focus();
    dispatch(this, 'focus');
    dispatch(this, 'focusin', { relatedTarget: before });
  }

  blur(): void {
    if ((document.activeElement as unknown) !== this) return;
    body?.focus();
  }

  // --- places ---

  private get box(): Box {
    const own = classesOf(this);
    const box = PLACES.find(([name]) => own.has(name))?.[1];
    return box && !this.isHiddenDeep && this.isConnected ? box : NOWHERE;
  }

  getBoundingClientRect() {
    const { left, top, width, height } = this.box;
    return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height };
  }
  /** Shown = one rectangle, which is what the focus of an overlay asks for. */
  getClientRects(): unknown[] {
    return this.isHiddenDeep || !this.isConnected ? [] : [this.getBoundingClientRect()];
  }
  get offsetParent(): FakeElement | null {
    return this.isHiddenDeep || !this.isConnected ? null : this.parent;
  }
  get offsetWidth(): number {
    return this.box.width;
  }
  get offsetHeight(): number {
    return this.box.height;
  }
  get clientWidth(): number {
    return this.box.width;
  }
  get clientHeight(): number {
    return this.box.height;
  }
  get scrollWidth(): number {
    return this.box.width;
  }
  readonly clientLeft = 0;
  readonly clientTop = 0;
  readonly offsetLeft = 0;
  readonly offsetTop = 0;

  scrollIntoView(): void {}
  scrollTo(): void {}
  scrollBy(): void {}
  select(): void {}
  setSelectionRange(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }
  animate() {
    hooks.animated?.(this.className);
    return { cancel() {}, finished: Promise.resolve(), onfinish: null };
  }
  getAnimations(): unknown[] {
    return [];
  }

  // --- canvas ---

  width = 0;
  height = 0;
  private readonly context: object | null = null;
  getContext(kind: string): object | null {
    return kind === '2d' ? this.context : null;
  }
  toBlob(done: (blob: null) => void): void {
    done(null);
  }
}

const dataName = (name: string | symbol) =>
  `data-${String(name).replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`;

function textNode(text: string): TraceElement {
  const node = new TraceElement('#text');
  node.textContent = text;
  return node;
}

/** A 2D context that takes every call; what it draws is not looked at, except words. */
function canvasContext(canvas: TraceElement): object {
  const fields = new Map<string | symbol, unknown>();
  const pixels = (width: number, height: number) => ({
    width,
    height,
    data: new Uint8ClampedArray(Math.max(0, Math.ceil(width) * Math.ceil(height) * 4)),
  });
  const calls: Record<string, (...args: never[]) => unknown> = {
    measureText: (text: string) => ({ width: text.length * 7 }),
    createImageData: pixels,
    getImageData: (_x: number, _y: number, width: number, height: number) => pixels(width, height),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createConicGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({ setTransform() {} }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    fillText: (text: string) => {
      if (canvas.isConnected) hooks.drawnText?.(text);
    },
  };
  return new Proxy(
    {},
    {
      get: (_, name) => {
        if (name === 'canvas') return canvas;
        if (fields.has(name)) return fields.get(name);
        return calls[String(name)] ?? (() => undefined);
      },
      set: (_, name, value) => {
        fields.set(name, value);
        return true;
      },
    },
  );
}

// --- the page ------------------------------------------------------------------------------------------

/** `instanceof HTMLInputElement` and the like, answered by the tag. */
const kindOf = (...tags: string[]) => {
  class Kind {
    static [Symbol.hasInstance](node: unknown): boolean {
      return node instanceof FakeElement && (tags.length === 0 || tags.includes(node.tagName));
    }
  }
  return Kind;
};

class Nothing {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/** `localStorage` of one player's browser. */
class PageStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

/** Real macro task: every promise that is ready runs before it (the timers of the page are fake). */
const realImmediate = (globalThis as unknown as { setImmediate: (run: () => void) => unknown })
  .setImmediate;
export const settle = (): Promise<void> => new Promise((resolve) => realImmediate(resolve));

let body: TraceElement | null = null;

export interface Page {
  /** `#viewport` and the canvas in it. */
  readonly canvas: TraceElement;
  readonly hud: TraceElement;
  /** One frame of the browser: everything asked for by `requestAnimationFrame`. */
  frame(): void;
  /** Callbacks waiting for the next frame. */
  readonly waitingFrames: number;
  /** What lies under the pointer (`elementFromPoint`), for dragging; there is no layout to ask. */
  under: TraceElement | null;
  setHidden(hidden: boolean): void;
  /** Listeners on `window` and `document`, for what stays behind. */
  bound(): { window: string[]; document: string[] };
}

interface PageOptions {
  /** Wall clock of the page (the date decides nothing in the client, but it must be the same every day). */
  readonly now: Date;
  readonly hooks?: BrowserHooks;
  readonly search?: string;
  readonly pathname?: string;
  readonly hash?: string;
  /** What `localStorage` holds from the last visit. */
  readonly stored?: Readonly<Record<string, string>>;
}

/** A fresh page: globals, fake timers, `#viewport` and `#hud` of index.html. Undo with `closePage`. */
export function openPage(options: PageOptions): Page {
  hooks = options.hooks ?? {};
  vi.useFakeTimers({
    now: options.now,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  // Jitter of the reconnection and the like: always the middle.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  documentListeners = new Listeners();
  windowListeners = new Listeners();
  installFakeDocument();
  const storage = new PageStorage();
  for (const [key, value] of Object.entries(options.stored ?? {})) storage.setItem(key, value);

  const root = new TraceElement('html');
  const page = new TraceElement('body');
  body = page;
  root.append(page);
  const viewport = new TraceElement('div');
  viewport.setAttribute('id', 'viewport');
  viewport.className = 'trace-viewport';
  const canvas = new TraceElement('canvas');
  canvas.className = 'trace-viewport';
  viewport.append(canvas);
  const hud = new TraceElement('div');
  hud.setAttribute('id', 'hud');
  page.append(viewport, hud);

  let hidden = false;
  const focused = Object.getOwnPropertyDescriptor(document, 'activeElement')?.get?.bind(
    document,
  ) as (() => TraceElement | null) | undefined;
  Object.defineProperties(document, {
    // What left the page has no focus any more.
    activeElement: {
      get: () => {
        const at = focused?.() ?? page;
        return at.isConnected ? at : page;
      },
    },
    hidden: { get: () => hidden },
    documentElement: { value: root },
    body: { value: page },
    title: { value: '', writable: true },
    createElement: { value: (tag: string) => new TraceElement(tag) },
    createElementNS: { value: (_ns: string, tag: string) => new TraceElement(tag) },
    createTextNode: { value: textNode },
    createDocumentFragment: { value: () => new TraceElement('#fragment') },
    elementFromPoint: { value: () => made.under },
    getElementById: { value: (id: string) => root.querySelector(`#${id}`) },
    querySelector: { value: (selector: string) => root.querySelector(selector) },
    querySelectorAll: { value: (selector: string) => root.querySelectorAll(selector) },
    addEventListener: { value: documentListeners.add.bind(documentListeners) },
    removeEventListener: { value: documentListeners.remove.bind(documentListeners) },
    fonts: { value: { ready: Promise.resolve(), load: () => Promise.resolve([]) } },
  });

  let frames = new Map<number, (nowMs: number) => void>();
  let frameId = 0;
  const globals: Record<string, unknown> = {
    window: globalThis,
    localStorage: storage,
    navigator: { userAgent: 'trace', maxTouchPoints: 0, language: 'cs' },
    location: {
      origin: 'http://trace.test',
      pathname: options.pathname ?? '/',
      search: options.search ?? '',
      hash: options.hash ?? '',
    },
    history: { replaceState: () => undefined },
    innerWidth: VIEW.width,
    innerHeight: VIEW.height,
    devicePixelRatio: 1,
    // Larger than the window: the page does not fill it.
    screen: { width: 1920, height: 1080 },
    addEventListener: windowListeners.add.bind(windowListeners),
    removeEventListener: windowListeners.remove.bind(windowListeners),
    requestAnimationFrame: (run: (nowMs: number) => void) => {
      frames.set(++frameId, run);
      return frameId;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', gridTemplateColumns: '1px '.repeat(8) }),
    ResizeObserver: Nothing,
    IntersectionObserver: Nothing,
    MutationObserver: Nothing,
    Image: class {
      src = '';
      addEventListener(): void {}
      decode(): Promise<void> {
        return Promise.resolve();
      }
    },
    ImageData: class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
    Path2D: class {
      constructor() {
        return new Proxy(this, { get: () => () => undefined });
      }
    },
    Node: kindOf(),
    Element: kindOf(),
    HTMLElement: kindOf(),
    SVGElement: kindOf('SVG'),
    HTMLInputElement: kindOf('INPUT'),
    HTMLTextAreaElement: kindOf('TEXTAREA'),
    HTMLSelectElement: kindOf('SELECT'),
    HTMLButtonElement: kindOf('BUTTON'),
    HTMLCanvasElement: kindOf('CANVAS'),
    HTMLOListElement: kindOf('OL'),
  };
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
  page.focus();

  const made: Page = {
    canvas,
    hud,
    under: null,
    get waitingFrames() {
      return frames.size;
    },
    frame() {
      const due = frames;
      frames = new Map();
      for (const run of due.values()) run(performance.now());
    },
    setHidden(next) {
      hidden = next;
      dispatch('document', 'visibilitychange');
    },
    bound: () => ({ window: windowListeners.types(), document: documentListeners.types() }),
  };
  return made;
}

export function closePage(): void {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  hooks = {};
  body = null;
}
