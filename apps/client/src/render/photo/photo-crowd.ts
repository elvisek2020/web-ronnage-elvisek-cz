/**
 * M6.5 photo mode: `crowd=<n>` more characters around the figure, every one in another mix of clothes, body, hair
 * and weapon. They are ordinary player figures fed like by the server (ten positions a second), so the picture
 * and the measured frame time are those of a gathering in the game. Repeatable: the same `n` gives the same people.
 */
import { Frustum, Matrix4, type PerspectiveCamera, Sphere } from 'three';
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import { encodeWorn, WORN_SLOTS } from '@ronnage/protocol';
import type { MobSnapshot, PlayerSnapshot } from '../../net';
import type { RenderCatalog } from '../assets/catalog';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS } from '../figures/culling';
import { assignAnimationLod, assignShadowCasters, shadowFigureLimit } from '../figures/figure-lod';
import type { PlayerFigures } from '../players';
import type { RenderQuality } from '../render-quality';

/** Entity ids of the crowd (the figure of the photo mode is 1). */
const FIRST_ID = 100;
/** Distance between neighbours (m): a dense square, nobody inside of another one. */
const SPACING_M = 1.7;
/** One in this many slots stays empty. */
const EMPTY_SHARE = 0.15;
/** Positions a second, as the server ticks. */
const TICK_MS = 100;

/** Small seeded generator (mulberry32): the crowd must not depend on the browser. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CrowdMember {
  readonly snapshot: PlayerSnapshot;
  /** Place in the gathering relative to its middle (m). */
  readonly dx: number;
  readonly dz: number;
}

/** Places on a sunflower spiral: even distances, no rows. The middle stays free for the figure. */
function placeOf(i: number): { dx: number; dz: number } {
  const angle = (i + 1) * 2.399963;
  const radius = SPACING_M * Math.sqrt(i + 1.5);
  return { dx: Math.cos(angle) * radius, dz: Math.sin(angle) * radius };
}

/** The people of a crowd; every piece may be worn by the class of its wearer. Pure. */
export function crowdOf(
  count: number,
  items: ItemCatalog,
  catalog: RenderCatalog,
  middle: { readonly x: number; readonly z: number },
): CrowdMember[] {
  const random = seeded(count + 1);
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];
  // P2: a thing in another colour is no other shape; without them the crowd stays the one every measurement was made with.
  const all = Object.values(items.items).filter(({ dye }) => dye === undefined);
  const classIds = Object.keys(catalog.classes);
  const wearable = (slot: ItemCatalogEntry['slot'], classId: string) =>
    all.filter((item) => item.slot === slot && (item.classes?.includes(classId) ?? true));
  return Array.from({ length: count }, (_, i) => {
    const classId = classIds[i % classIds.length] ?? '';
    const worn = Object.fromEntries(
      WORN_SLOTS.map((slot) => [
        slot,
        random() < EMPTY_SHARE ? '' : (pick(wearable(slot, classId))?.id ?? ''),
      ]),
    );
    const appearance = catalog.appearance.slots
      .map(({ id }) => `${id}=${pick(catalog.appearance.options[id] ?? [])?.id ?? ''}`)
      .join(';');
    const { dx, dz } = placeOf(i);
    return {
      dx,
      dz,
      snapshot: {
        id: FIRST_ID + i,
        name: '',
        classId,
        x: middle.x + dx,
        z: middle.z + dz,
        // Everybody looks somewhere else, most of them towards the middle.
        heading: Math.atan2(-dx, -dz) + (random() - 0.5) * 2,
        moving: false,
        level: 1,
        hpPct: 100,
        dead: false,
        sitting: false,
        appearance,
        weapon: pick(wearable('right_hand', classId))?.id ?? '',
        offhand: pick(wearable('left_hand', classId))?.id ?? '',
        casting: '',
        castMs: 0,
        targetId: 0,
        worn: encodeWorn(worn),
      },
    };
  });
}

/** Metres between two of a row. */
const ROW_M = 1.8;

/** P2: creatures of the shoals that are no people: what the server would say about their bodies (content/mobs). */
const SHOAL_BODIES: Readonly<
  Record<string, Pick<MobSnapshot, 'model' | 'color' | 'scale'> & { readonly level: number }>
> = {
  'mob.bucket_crab': { model: 'beetle', color: '#d9a06a', scale: 1.1, level: 21 },
  'mob.tenant_crab': { model: 'beetle', color: '#b85a42', scale: 1.7, level: 22 },
  'mob.bucket_cousin': { model: 'beetle', color: '#e0b24a', scale: 1.6, level: 22 },
  'mob.landlord': { model: 'beetle', color: '#c96a4a', scale: 4, level: 23 },
  'mob.landlord_at_home': { model: 'beetle', color: '#c96a4a', scale: 3.4, level: 23 },
};

/** How many side by side, and how far the next row stands behind (m). */
const IN_ROW = 5;
const ROWS_APART_M = 6;

/** R2.2: creatures in rows, facing the camera that looks along `look` (radians). Pure. */
export function rowOfFoes(
  templateIds: readonly string[],
  { x, z }: { readonly x: number; readonly z: number },
  look: number,
): MobSnapshot[] {
  const bodies = templateIds.map((templateId) => SHOAL_BODIES[templateId]);
  // Whoever is bigger needs more room; more than five stand in rows, the next one behind.
  const rooms = bodies.map((body) => ROW_M * Math.max(1, (body?.scale ?? 1) * 0.95));
  const placeOf = (i: number) => {
    const first = i - (i % IN_ROW);
    const row = rooms.slice(first, first + IN_ROW);
    const before = row.slice(0, i - first).reduce((sum, room) => sum + room, 0);
    const whole = row.reduce((sum, room) => sum + room, 0);
    return { aside: before + (row[i - first]! - whole) / 2, back: (first / IN_ROW) * ROWS_APART_M };
  };
  return templateIds.map((templateId, i) => {
    const { aside, back } = placeOf(i);
    return {
      id: FIRST_ID * 10 + i,
      templateId,
      nameKey: `${templateId}.name`,
      level: 1,
      model: 'person',
      color: '#4a423c',
      scale: 1,
      x: x + Math.cos(look) * aside + Math.sin(look) * back,
      z: z - Math.sin(look) * aside + Math.cos(look) * back,
      heading: look + Math.PI,
      moving: false,
      hpPct: 100,
      dead: false,
      aggressive: true,
      targetId: 0,
      rare: false,
      casting: '',
      castMs: 0,
      eventMob: false,
      ...bodies[i],
    };
  });
}

/** Walks the crowd round its middle at `speedMps` (0 = it stands), one step per server tick. */
export class CrowdWalk {
  private nextMs = 0;
  private walkedS = 0;

  constructor(
    private readonly people: readonly CrowdMember[],
    private readonly middle: { readonly x: number; readonly z: number },
    private readonly speedMps: number,
    private readonly sitting = false,
  ) {}

  /** The new positions when a tick is due, else nothing. */
  step(nowMs: number): PlayerSnapshot[] {
    if (nowMs < this.nextMs) return [];
    const first = this.nextMs === 0;
    this.nextMs = nowMs + TICK_MS;
    if (this.speedMps === 0)
      return first
        ? this.people.map(({ snapshot }) => ({ ...snapshot, sitting: this.sitting }))
        : [];
    this.walkedS += TICK_MS / 1000;
    return this.people.map(({ snapshot, dx, dz }) => {
      const radius = Math.hypot(dx, dz);
      const angle = Math.atan2(dz, dx) + (this.speedMps * this.walkedS) / radius;
      return {
        ...snapshot,
        x: this.middle.x + Math.cos(angle) * radius,
        z: this.middle.z + Math.sin(angle) * radius,
        heading: Math.atan2(-Math.sin(angle), Math.cos(angle)),
        moving: true,
      };
    });
  }
}

/** Animation rate and shadows of the crowd, as `WorldView.assignLod` gives them in the game. */
export function assignCrowdLod(
  figures: PlayerFigures,
  camera: PerspectiveCamera,
  at: { readonly x: number; readonly z: number },
  quality: RenderQuality,
): void {
  camera.updateMatrixWorld();
  const seen = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
  const body = new Sphere(undefined, CHARACTER_CULL_RADIUS);
  const entries = [...figures.lodCandidates(at.x, at.z)];
  for (const entry of entries) {
    body.center.set(entry.x, entry.y + CHARACTER_CULL_CENTER_Y, entry.z);
    entry.visible = seen.intersectsSphere(body);
  }
  assignAnimationLod(entries, quality.maxAnimatedFigures, quality.animationLodDistanceM);
  assignShadowCasters(entries, shadowFigureLimit(quality.maxAnimatedFigures));
}
