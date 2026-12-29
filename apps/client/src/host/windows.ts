/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): the windows of the world HUD. Two of the large group are never open
 * together, and what an open one does to its surroundings (the dimmed world, the plates in it, the chat, the picture
 * that moves aside) is said by the window itself, so none of them knows another.
 */
import type { Point, WindowPart } from './parts';

/** What the windows change around them (`ui/window-stage.ts`). */
export interface WindowStage {
  dim(on: boolean): void;
  hidePlates(hidden: boolean): void;
  coverChat(covered: boolean): void;
  /** Whatever shows which windows are open. */
  changed(): void;
  /** How far the picture moves so that the own figure stands beside a window at `rect` (null = there is none). */
  beside(rect: DOMRect | null): Point;
  /** `lit`: what stays bright in the dimmed world; `left`: left edge of the open window in local px (null = none). */
  arrange(shift: Point, lit: Point | null, left: number | null): void;
}

/** A window that begins left of this (local px) lies over the narrowest chat (chat.css). */
export const CHAT_ROOM_PX = 252;

/** What a feature gets. */
export interface Windows {
  /** Before a window comes: the others of its group go. `opened` does it as well. */
  makeWay(id: string): void;
  /** It is on screen now, or shows something else. */
  opened(id: string): void;
  closed(id: string): void;
  isOpen(id: string): boolean;
  /** Whether one of the large group is open, whosever it is. */
  readonly largeOpen: boolean;
}

export class HostWindows implements Windows {
  private live = true;
  private readonly byId: ReadonlyMap<string, WindowPart>;

  constructor(
    private readonly parts: readonly WindowPart[],
    private readonly stage: WindowStage,
  ) {
    this.byId = new Map(parts.map((part) => [part.id, part]));
    if (this.byId.size < parts.length) throw new Error('two windows have the same id');
  }

  /** `F` and Space belong to an open window, not to what stands around the character. */
  get takesKey(): boolean {
    return this.parts.some((part) => part.takesKey === true && part.isOpen());
  }

  /** The focus is inside an open window: what is written there is no chat. */
  get hasFocus(): boolean {
    return this.parts.some((part) => part.hasFocus?.() === true);
  }

  /** What a report of the player says of his screen. */
  openIds(): string[] {
    return this.parts.filter((part) => part.isOpen()).map((part) => part.id);
  }

  /** Asked every frame by the buttons of the windows: one whose feature could not start is just never open. */
  isOpen(id: string): boolean {
    return this.byId.get(id)?.isOpen() === true;
  }

  get largeOpen(): boolean {
    return this.parts.some((part) => part.group === 'large' && part.isOpen());
  }

  makeWay(id: string): void {
    const { group } = this.part(id);
    if (!this.live || group === 'none') return;
    for (const other of this.parts) {
      if (other.id !== id && other.group === group && other.isOpen()) other.close();
    }
  }

  opened(id: string): void {
    this.makeWay(id);
    this.dress(this.part(id), true);
  }

  closed(id: string): void {
    this.dress(this.part(id), false);
  }

  /** Reads the layout: on every change and a few times a second, because a window may move. */
  arrange(): void {
    if (!this.live) return;
    const { parts, stage } = this;
    const picture = first(parts, (part) => part.picture?.());
    const shift = picture?.shift ?? stage.beside(first(parts, (part) => part.rect?.()));
    stage.arrange(
      shift,
      picture?.lit ?? null,
      first(parts, (part) => part.left?.()),
    );
  }

  /** The world is being left: windows that close now change nothing any more. */
  leave(): void {
    this.live = false;
  }

  private dress(part: WindowPart, open: boolean): void {
    if (!this.live) return;
    const { stage } = this;
    if (part.dims) stage.dim(open);
    if (part.hidesPlates) stage.hidePlates(open);
    if (part.coversChat) {
      const narrow = () => (part.left?.() ?? CHAT_ROOM_PX) < CHAT_ROOM_PX;
      stage.coverChat(open && (part.coversChat === 'always' || narrow()));
    }
    stage.changed();
    // The picture is not moved for a window that says nothing of its place.
    if (part.rect || part.left || part.picture) this.arrange();
  }

  private part(id: string): WindowPart {
    const part = this.byId.get(id);
    if (!part) throw new Error(`nobody has a window "${id}"`);
    return part;
  }
}

function first<T>(
  parts: readonly WindowPart[],
  ask: (part: WindowPart) => T | null | undefined,
): T | null {
  for (const part of parts) {
    const answer = ask(part);
    if (answer !== null && answer !== undefined) return answer;
  }
  return null;
}
