/**
 * R2.4 (docs/modules/client-portals.md): the portals of the zone in the 3D world. The arch itself is a prop of the map (`ruin_arch`); this
 * layer puts the light into it (`gate.ts`), a lamp for the night, one plate over the nearest one and the volume for a click. Added by
 * `features/portals`. While every arch sleeps nothing is drawn.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import { Group, Vector3 } from 'three';
import type { PortalNow } from '../../portals/portal-look';
import type { PickCandidate } from '../../util/targeting';
import { registerNightLight } from '../atmosphere';
import { fxGainOf, fxLightNow } from '../fx/shared';
import type { NameplateRef } from '../nameplate-declutter';
import { PICK_IDS } from '../pick-ids';
import type { RenderQuality } from '../render-quality';
import { SpotPlate } from '../spot-plate';
import type { LayerContext, LayerFrame, LayerPicks, WorldLayer } from '../world-layer';
import { GateSheets, OPENING, type GateLight } from './gate';

/** An arch within this distance says what it is (m); one that sleeps only to whoever stands before it. */
export const PORTAL_LABEL_M = 14;
const ASLEEP_LABEL_M = 7;
/** From farther away the light is not drawn (m). */
const VIEW_M = 220;
/** The prop that belongs to a portal stands this near to it (m; `content:check` asks for the same). */
const ARCH_M = 1;
/** Over the head of whoever stands in it (m). */
const PLATE_M = 3.1;
/** The arch as a column of balls (m): the opening, not the air beside it. */
const PICK = { radius: 1.35, step: 1.5, parts: 3 } as const;
/**
 * The boats of a boat portal lie this near to it (m; `content:check` asks for the same). Whoever wants to sail taps the boat, not the plate: balls along
 * the hull and, where there is a mast, up the sail.
 */
const BOAT_M = 8;
/** Heights over the zero of the map: the tide lifts a boat by 70 cm, half of that is no question for a finger. */
const HULL = { everyM: 1.8, middleM: 0, mastFromM: 4, sailM: [2.8, 5.4], sailRadius: 1.7 } as const;
const LAMP = { color: '#6ff0dd', intensity: 9, height: 2.4 } as const;
/** The gate changes its look, and lights up for somebody who goes through (1/s). */
const LOOK_RATE = 1.6;
const SURGE_RATE = 5;
const SLOPE_M = 1.5;

export interface PortalGatesOptions {
  /** What the plate says over this one. */
  label(portal: PortalNow): string;
  /** The one the key would take now. */
  atHand(): number | null;
  /** The character goes through: which one, and how far the channel is (0–1); null = nobody does. */
  going(nowMs: number): { readonly index: number; readonly share: number } | null;
  /** A fight goes on: no words beside it. */
  quiet(): boolean;
  /** `prefers-reduced-motion`. */
  readonly calm: boolean;
}

/** What a click on a boat meets, as balls: middle and radius (m). Pure (tested). */
export function boatBalls(
  props: ZoneScene['props'],
  at: { readonly x: number; readonly z: number },
): readonly { x: number; y: number; z: number; radius: number }[] {
  return props
    .filter((prop) => prop.model === 'boat' && Math.hypot(prop.x - at.x, prop.z - at.z) <= BOAT_M)
    .flatMap(({ depth = 5, height = 1.5, rot, width = 2, x, z }) => {
      const half = Math.max(0, (depth - width) / 2);
      const count = 1 + Math.ceil((2 * half) / HULL.everyM);
      const hull = Array.from({ length: count }, (_, i) => {
        const along = count === 1 ? 0 : (2 * i * half) / (count - 1) - half;
        return {
          x: x + Math.sin(rot) * along,
          z: z + Math.cos(rot) * along,
          y: HULL.middleM,
          radius: Math.max(1.2, width / 2),
        };
      });
      const sail = height < HULL.mastFromM ? [] : HULL.sailM;
      return [...hull, ...sail.map((y) => ({ x, y, z, radius: HULL.sailRadius }))];
    });
}

interface Shown {
  readonly at: Pick<PortalNow, 'x' | 'z'>;
  /** Of a boat portal: where a click meets its boats. */
  boats: ReturnType<typeof boatBalls>;
  y: number;
  light: { calling: number; open: number; surge: number };
  darken: (() => void) | null;
}

export class PortalGates implements WorldLayer {
  readonly id = 'portals';
  readonly picks: LayerPicks = {
    rank: 'object',
    candidates: () => this.candidates(),
    plateAt: (x, y) => {
      const { index } = this.plate;
      const portal = index === null ? undefined : this.awake.find((one) => one.index === index);
      return portal && this.plate.contains(x, y) ? PICK_IDS.portal.id(portal.index) : null;
    },
    nameOf: (pickId) => {
      const portal = this.of(pickId);
      return portal ? this.options.label(portal) : null;
    },
    setHovered: (pickId) => void (this.hovered = pickId),
  };
  private readonly group = new Group();
  private readonly sheets = new GateSheets();
  private readonly plate: SpotPlate;
  private portals: readonly PortalNow[] = [];
  private shown: Shown[] = [];
  private props: ZoneScene['props'] = [];
  private placed = false;
  /** The first look is there at once: nobody saw it change. */
  private fresh = true;
  private timeS = 100;
  private gain: number;
  private hovered: number | null = null;
  private platesHidden = false;

  constructor(
    ctx: LayerContext,
    private readonly options: PortalGatesOptions,
  ) {
    this.group.name = 'portals';
    this.gain = fxGainOf(ctx.quality());
    this.plate = new SpotPlate({ id: PICK_IDS.portalPlate.id(0), text: '', bodyM: PLATE_M });
    this.group.add(this.sheets.mesh, this.plate.label);
    ctx.scene.add(this.group);
  }

  /** `now` = as it was before the character came: nothing swells up. */
  setPortals(portals: readonly PortalNow[], now: boolean): void {
    const same =
      portals.length === this.portals.length &&
      portals.every(({ id }, i) => this.portals[i]?.id === id);
    this.portals = portals;
    if (!same) {
      this.dark();
      this.shown = portals.map(({ x, z }) => ({
        at: { x, z },
        boats: [],
        y: 0,
        light: { calling: 0, open: 0, surge: 0 },
        darken: null,
      }));
      this.placed = false;
    }
    if (now || !same) this.fresh = true;
  }

  setScene(scene: Pick<ZoneScene, 'props'> | null): void {
    this.props = scene?.props ?? [];
    this.placed = false;
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  applyQuality(quality: RenderQuality): void {
    this.gain = fxGainOf(quality);
  }

  update({ dtS, focus, heightAt, keyText, nowMs, self }: LayerFrame): void {
    if (this.portals.length === 0) return;
    this.timeS += this.options.calm ? 0 : dtS;
    if (!this.placed) this.place(heightAt);
    const going = this.options.going(nowMs);
    const near = this.portals.some(({ x, z }) => Math.hypot(x - focus.x, z - focus.z) <= VIEW_M);
    const step = this.fresh ? 1 : Math.min(dtS * LOOK_RATE, 1);
    this.fresh = false;
    this.portals.forEach(({ boat, index, look }, i) => {
      const { light } = this.shown[i]!;
      const to = (value: number, goal: number, by: number) =>
        value + Math.min(Math.max(goal - value, -by), by);
      light.calling = to(light.calling, look === 'calling' && !boat ? 1 : 0, step);
      light.open = to(light.open, look === 'open' && !boat ? 1 : 0, step);
      light.surge = to(
        light.surge,
        going?.index === index && !boat ? going.share : 0,
        dtS * SURGE_RATE,
      );
    });
    this.lamps();
    const { day, gain } = fxLightNow(this.gain);
    const lights: readonly GateLight[] = this.shown.map(({ light }) => light);
    this.sheets.update(this.timeS, lights, day, gain);
    if (!near) this.sheets.mesh.visible = false;
    this.showPlate(self, keyText, going !== null);
  }

  collectPlates(out: NameplateRef[]): void {
    if (this.plate.label.visible) out.push(this.plate.ref);
  }

  leave(): void {
    this.hovered = null;
    this.fresh = true;
    this.plate.hide();
  }

  dispose(): void {
    this.leave();
    this.dark();
    this.plate.remove();
    this.sheets.dispose();
    this.group.removeFromParent();
  }

  // --- parts -------------------------------------------------------------------------------------

  /** One that sleeps offers nothing: a click goes through it to the ground. */
  private get awake(): readonly PortalNow[] {
    return this.portals.filter(({ look }) => look !== 'asleep');
  }

  private of(pickId: number): PortalNow | undefined {
    const index = PICK_IDS.portal.indexOf(pickId);
    return this.awake.find((one) => one.index === index);
  }

  private *candidates(): Iterable<PickCandidate> {
    for (const { index, x, z } of this.awake) {
      const y = this.shown[index]?.y ?? 0;
      for (let i = 0; i < PICK.parts; i += 1) {
        yield {
          id: PICK_IDS.portal.id(index),
          x,
          y: y + i * PICK.step,
          z,
          radius: PICK.radius,
          height: PICK.step,
          reachM: PICK.radius,
        };
      }
      for (const ball of this.shown[index]?.boats ?? [])
        yield { id: PICK_IDS.portal.id(index), ...ball, height: 0, reachM: ball.radius };
    }
  }

  private place(heightAt: LayerFrame['heightAt']): void {
    this.placed = true;
    this.dark();
    this.portals.forEach(({ boat, x, z }, i) => {
      this.shown[i]!.boats = boat ? boatBalls(this.props, { x, z }) : [];
    });
    this.sheets.setGates(
      this.shown.map((one) => {
        const { x, z } = one.at;
        one.y = heightAt(x, z);
        const arch = this.props.find(
          (prop) => prop.model === 'ruin_arch' && Math.hypot(prop.x - x, prop.z - z) <= ARCH_M,
        );
        const normal = new Vector3(
          heightAt(x - SLOPE_M, z) - heightAt(x + SLOPE_M, z),
          2 * SLOPE_M,
          heightAt(x, z - SLOPE_M) - heightAt(x, z + SLOPE_M),
        ).normalize();
        return { x, y: one.y, z, rot: arch?.rot ?? 0, scale: arch?.scale ?? 1, normal };
      }),
    );
  }

  /** A lamp for each arch with light in it. */
  private lamps(): void {
    this.portals.forEach(({ boat, look, x, z }, i) => {
      const one = this.shown[i]!;
      if (look === 'asleep' || boat) {
        one.darken?.();
        one.darken = null;
      } else
        one.darken ??= registerNightLight(x, one.y + LAMP.height, z, LAMP.color, LAMP.intensity);
    });
  }

  private dark(): void {
    for (const one of this.shown) {
      one.darken?.();
      one.darken = null;
    }
  }

  private showPlate(self: LayerFrame['self'], keyText: () => string | null, going: boolean): void {
    const under = this.hovered === null ? undefined : this.of(this.hovered);
    let best = under;
    let bestM = Number.POSITIVE_INFINITY;
    for (const one of under || !self ? [] : this.portals) {
      const metres = Math.hypot(one.x - self!.x, one.z - self!.z);
      const reach = one.look === 'asleep' ? ASLEEP_LABEL_M : PORTAL_LABEL_M;
      if (metres > reach || metres >= bestM) continue;
      best = one;
      bestM = metres;
    }
    if (!best || this.platesHidden || going || this.options.quiet()) return this.plate.hide();
    const { index, x, z } = best;
    const key = this.options.atHand() === index ? keyText() : null;
    const y = (this.shown[index]?.y ?? 0) + Math.min(PLATE_M, OPENING.top);
    this.plate.show({ index, x, y, z }, key, best === under, this.options.label(best));
  }
}
