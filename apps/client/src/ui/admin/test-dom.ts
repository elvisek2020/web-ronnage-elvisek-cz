/**
 * Test-only minimal DOM for the admin panel test (the client test project runs in node without
 * jsdom, and no new dependency is installed). Implements just what `ui/dom.ts` and
 * `ui/admin/admin-menu.ts` use: elements with attributes, classes, children, text, `hidden`,
 * `disabled`, `value`, click listeners and (round 4) a focus model: `focus()`,
 * `document.activeElement`, `contains`, `parentElement` and `querySelector` for attribute selectors
 * (`[a="b"]`, `[a]`, compound and descendant) and (M6.1) one class (`.name`), `isConnected` for what hangs
 * under a `BODY`, `dataset` and event data of a click. Never imported by production code.
 */

type Listener = (event: FakeEvent) => void;

/** The focused element of the fake document (round 4). */
const focusState: { active: FakeElement | null } = { active: null };

/** One compound selector: attribute pairs that must all match one element (null = present). */
type Compound = [string, string | null][];

function parseSelector(selector: string): Compound[] {
  const [, className] = /^\.([\w-]+)$/u.exec(selector.trim()) ?? [];
  if (className !== undefined) return [[['class', `~${className}`]]];
  const compounds: Compound[] = [];
  for (const part of selector.trim().split(/\s+/u)) {
    const pairs: Compound = [];
    for (const match of part.matchAll(/\[([a-z-]+)(?:="((?:[^"\\]|\\.)*)")?\]/gu)) {
      const value = match[2];
      pairs.push([match[1] ?? '', value === undefined ? null : value.replace(/\\(.)/gu, '$1')]);
    }
    if (pairs.length === 0) throw new Error(`unsupported selector ${selector}`);
    compounds.push(pairs);
  }
  return compounds;
}

export interface FakeEvent {
  type: string;
  key?: string;
  shiftKey?: boolean;
  timeStamp?: number;
  preventDefault(): void;
}

class FakeClassList {
  constructor(private readonly owner: FakeElement) {}

  private get list(): string[] {
    return this.owner.className.split(/\s+/u).filter(Boolean);
  }

  add(...names: string[]): void {
    this.owner.className = [...new Set([...this.list, ...names])].join(' ');
  }

  remove(...names: string[]): void {
    this.owner.className = this.list.filter((name) => !names.includes(name)).join(' ');
  }

  toggle(name: string, force?: boolean): boolean {
    const on = force ?? !this.contains(name);
    if (on) this.add(name);
    else this.remove(name);
    return on;
  }

  contains(name: string): boolean {
    return this.list.includes(name);
  }
}

export class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  readonly classList = new FakeClassList(this);
  readonly style = {
    setProperty: (_name: string, _value: string) => undefined,
    removeProperty: (_name: string) => '',
  };
  hidden = false;
  disabled = false;
  checked = false;
  selectedIndex = -1;
  private ownText = '';
  private ownValue = '';
  private readonly listeners = new Map<string, Listener[]>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this.attributes.get('class') ?? '';
  }

  set className(value: string) {
    this.attributes.set('class', value);
  }

  /** M6.1: `data-*` attributes, readable and writable. */
  readonly dataset: Record<string, string | undefined> = new Proxy(
    {},
    {
      get: (_, name) => this.attributes.get(`data-${String(name)}`),
      set: (_, name, value) => {
        this.attributes.set(`data-${String(name)}`, String(value));
        return true;
      },
    },
  );

  /** M6.1: hangs under a `new FakeElement('body')`, or a test said so. */
  get isConnected(): boolean {
    return this.saidConnected ?? (this.tagName === 'BODY' || this.parent?.isConnected === true);
  }
  set isConnected(on: boolean) {
    this.saidConnected = on;
  }
  private saidConnected: boolean | null = null;

  get id(): string {
    return this.attributes.get('id') ?? '';
  }
  set id(value: string) {
    this.setAttribute('id', value);
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      return this.children[this.selectedIndex]?.getAttribute('value') ?? '';
    }
    return this.ownValue;
  }

  set value(value: string) {
    this.ownValue = value;
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.children = [];
    this.ownText = value;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get parentElement(): FakeElement | null {
    return this.parent;
  }

  get parentNode(): FakeElement | null {
    return this.parent;
  }

  /** M4.13: what CSS2DObject reads when it is removed (render/waystone-labels.test.ts). */
  get ownerDocument() {
    return { defaultView: { Element: FakeElement } };
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  /** True when `node` is this element or below it (walks the live children, not `parent`). */
  contains(node: FakeElement | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }

  querySelector<T = FakeElement>(selector: string): T | null {
    const compounds = parseSelector(selector);
    const matches = (node: FakeElement, compound: Compound) =>
      compound.every(([name, value]) => {
        if (value === null) return node.hasAttribute(name);
        if (name === 'class' && value.startsWith('~'))
          return node.classList.contains(value.slice(1));
        return node.getAttribute(name) === value;
      });
    // Matches the last compound and checks the earlier ones on ancestors below `this`.
    const fits = (node: FakeElement): boolean => {
      let index = compounds.length - 1;
      const last = compounds[index];
      if (!last || !matches(node, last)) return false;
      index -= 1;
      let up = node.parent;
      while (index >= 0 && up && up !== this) {
        const compound = compounds[index];
        if (compound && matches(up, compound)) index -= 1;
        up = up.parent;
      }
      return index < 0;
    };
    const [first] = findAll(this, fits);
    return (first ?? null) as T | null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'value') this.ownValue = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const entry of nodes) {
      const node = typeof entry === 'string' ? new FakeElement('#text') : entry;
      if (typeof entry === 'string') node.textContent = entry;
      node.parent = this;
      this.children.push(node);
    }
  }

  /** M4.19: what the action bar uses. */
  prepend(node: FakeElement): void {
    node.parent = this;
    this.children.unshift(node);
  }

  /** D2: what the column of the friends uses. */
  insertBefore(node: FakeElement, before: FakeElement | null): FakeElement {
    node.remove();
    const at = before ? this.children.indexOf(before) : -1;
    this.children.splice(at < 0 ? this.children.length : at, 0, node);
    node.parent = this;
    return node;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.ownText = '';
    this.append(...nodes);
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    const kept = (this.listeners.get(type) ?? []).filter((entry) => entry !== listener);
    this.listeners.set(type, kept);
  }

  dispatch(type: string, init: Partial<FakeEvent> = {}): void {
    const event: FakeEvent = { type, preventDefault: () => undefined, ...init };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }

  focus(): void {
    focusState.active = this;
  }

  /** True when this element or an ancestor is hidden. */
  get isHiddenDeep(): boolean {
    if (this.hidden) return true;
    let node = this.parent;
    while (node) {
      if (node.hidden) return true;
      node = node.parent;
    }
    return false;
  }
}

/** Installs `document.createElement` for the duration of a test file. */
export function installFakeDocument(): void {
  focusState.active = null;
  (globalThis as { document?: unknown }).document = {
    get activeElement() {
      return focusState.active;
    },
    createElement: (tag: string) => new FakeElement(tag),
    // Item icons of the give dialog (SVG); the namespace does not matter here.
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  };
}

/** Every element below `root` (depth-first, document order) matching `test`. */
export function findAll(root: FakeElement, test: (node: FakeElement) => boolean): FakeElement[] {
  const out: FakeElement[] = [];
  const walk = (node: FakeElement) => {
    for (const child of node.children) {
      if (test(child)) out.push(child);
      walk(child);
    }
  };
  walk(root);
  return out;
}

export function find(root: FakeElement, test: (node: FakeElement) => boolean): FakeElement {
  const [first] = findAll(root, test);
  if (!first) throw new Error('element not found');
  return first;
}

export const byTestId = (id: string) => (node: FakeElement) =>
  node.getAttribute('data-testid') === id;
export const byClass = (name: string) => (node: FakeElement) => node.classList.contains(name);
export const byTag = (tag: string) => (node: FakeElement) => node.tagName === tag.toUpperCase();
export const byAttr = (name: string, value: string) => (node: FakeElement) =>
  node.getAttribute(name) === value;
