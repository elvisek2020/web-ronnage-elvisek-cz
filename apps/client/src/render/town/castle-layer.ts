/**
 * H1 (docs/modules/client-castle.md): the castle Strážov in the scene. One mesh for everything that stands, one for what the wind moves and one
 * for every room, in the material of the town kit with fade slots of its own (./castle-cut) and the light of its lamps baked in
 * (./castle-light). Nothing of it is a prop of the map: the walls stand where the plan of @ronnage/shared closed the cells. Without
 * `map.floors` there is no castle and this part is empty.
 */
import { CASTLE, CASTLE_ROOMS } from '@ronnage/shared';
import { Group, Mesh, type BufferGeometry, type MeshLambertMaterial, type Vector3 } from 'three';
import { indoorRoom, setRooms } from '../atmosphere/indoors';
import { registerNightLight, registerRoomLight } from '../atmosphere/night-lights';
import { CASTLE_FADE_SLOTS, CastleCut, roomAt } from './castle-cut';
import { addRoomLight, bakeRoomLight } from './castle-light';
import { buildCastle, KITCHEN_SMOKE } from './castle-masonry';
import { KitWriter, toGeometry } from './kit-writer';
import { createSmoke } from './smoke';
import { registerTownAnimation } from './town-animation';
import {
  createTownFade,
  createTownMaterial,
  createTownUniforms,
  nightProgress,
  setTownMaterialDetail,
} from './town-material';
import { townDetailOf, type TownContext, type TownDetail, type TownPart } from './types';

/** Farther than this from the middle of the court the castle is not drawn (m): the fog of the zone has it long before. */
const FAR_M = 900;
/** … and from here on without its trim: a window is two pixels there (m). */
const PLAIN_M = 420;
/** The ward and its garden are small things: their flowers and nails end sooner (m from the camera). */
const WARD_PLAIN_M = 75;
const WARD = { x: 942, z: 584 } as const;
/** A room is drawn while the character is this near to it (m) … */
const ROOM_M = 15;
/** … a little farther when a roof is gone and one looks down into the house … */
const OPEN_ROOM_M = 28;
/** … and about as high: one looks in through a door, never through a roof (m). */
const DOOR_HIGH_M = 2.5;
/** Real light of a lamp of power 1 (three's units), its colour. */
const LAMP_LIGHT = 5.5;
const LAMP_COLOR = 0xffa552;

export function createCastle(
  context: TownContext,
  landAt: (x: number, z: number) => number,
): TownPart {
  const group = new Group();
  group.name = 'castle';
  const uniforms = createTownUniforms(createTownFade(CASTLE_FADE_SLOTS), context.layers);
  // Under a roof it never rains and the lamps burn by day.
  const indoorAir = { ...context.uniforms, uWetness: { value: 0 }, uNightLights: { value: 1 } };
  const material = createTownMaterial({ uniforms, atmosphere: context.uniforms, room: true });
  const roomMaterial = createTownMaterial({ uniforms, atmosphere: indoorAir, room: true });
  const movingMaterial = registerTownAnimation(
    createTownMaterial({ uniforms, atmosphere: context.uniforms, room: true }),
    context.uniforms,
  );
  const materials: MeshLambertMaterial[] = [material, roomMaterial, movingMaterial];
  const geometries: BufferGeometry[] = [];
  const rooms: { readonly mesh: Mesh; readonly at: (typeof CASTLE_ROOMS)[number] }[] = [];
  const hung: { readonly mesh: Mesh; readonly id: string }[] = [];
  const lights: (() => void)[] = [];
  const smoke = createSmoke([KITCHEN_SMOKE], context.uniforms);
  let cut: CastleCut | null = null;
  let detail: TownDetail = 'low';
  let textured = false;
  let last = 0;
  let plume = 0;
  /** From afar only the masonry is drawn, without mouldings, panes and nails: each mesh with trim and where that begins. */
  const parts: { plain: boolean; readonly x: number; readonly z: number; readonly from: number }[] =
    [];
  const simplify: (() => void)[] = [];

  const add = (geometry: BufferGeometry | null, surface: MeshLambertMaterial, name: string) => {
    if (!geometry) return null;
    geometries.push(geometry);
    const mesh = new Mesh(geometry, surface);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  };
  /** Trim throws no shadow of its own (`town-layer.ts`) and is not drawn from afar. */
  const trimmed = (mesh: Mesh | null, writer: KitWriter, x: number, z: number, from: number) => {
    if (!mesh) return;
    const { geometry } = mesh;
    const solid = writer.solidIndices;
    const part = { plain: false, x, z, from };
    parts.push(part);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.onBeforeShadow = () => geometry.setDrawRange(0, solid);
    // three asks for the range before `onBeforeRender`: it is set by whoever was drawn last.
    mesh.onAfterShadow = () => geometry.setDrawRange(0, part.plain ? solid : Infinity);
    simplify.push(() => geometry.setDrawRange(0, part.plain ? solid : Infinity));
  };
  const build = (): void => {
    const [still, moving, ward] = [new KitWriter(), new KitWriter(true), new KitWriter()];
    const castle = buildCastle(still, moving, ward, landAt);
    cut = new CastleCut(castle.pieces, uniforms.townFade.value);
    // For the laboratory (docs/touch-tools.md): how many pieces give way.
    group.userData.cut = cut;
    const lit = (writer: KitWriter) => {
      const geometry = toGeometry(writer);
      if (geometry) addRoomLight(geometry, bakeRoomLight(writer, castle.lamps, castle.windows));
      return geometry;
    };
    const { x: mx, z: mz } = CASTLE;
    trimmed(add(lit(still), material, 'castle:kit'), still, mx, mz, PLAIN_M);
    trimmed(add(lit(ward), material, 'castle:ward'), ward, WARD.x, WARD.z, WARD_PLAIN_M);
    trimmed(add(lit(moving), movingMaterial, 'castle:moving'), moving, mx, mz, FAR_M);
    for (const { id, w } of castle.rooms) {
      const mesh = add(lit(w), roomMaterial, `castle:${id}`);
      const at = CASTLE_ROOMS.find((room) => room.id === id);
      if (!mesh || !at) continue;
      // Under the roof lies its shadow anyway, so nothing in the room throws one.
      mesh.receiveShadow = true;
      mesh.visible = false;
      rooms.push({ mesh, at });
    }
    for (const { id, w } of castle.hung) {
      const mesh = add(lit(w), roomMaterial, `castle:${id}_hung`);
      if (mesh) hung.push({ mesh, id });
    }
    for (const { x, y, z, power } of castle.lamps)
      lights.push(
        registerRoomLight(
          CASTLE.x + x,
          CASTLE.court + y,
          CASTLE.z + z,
          LAMP_COLOR,
          LAMP_LIGHT * power,
        ),
      );
    for (const { x, y, z, power, piece } of castle.lanterns)
      lights.push(
        registerNightLight(
          ...([CASTLE.x + x, CASTLE.court + y, CASTLE.z + z, 0xffb060, power] as const),
          () => cut?.isGone(piece) ?? false,
        ),
      );
    if (smoke) group.add(smoke.points);
  };
  const applyDetail = (): void => {
    for (const surface of materials) setTownMaterialDetail(surface, detail, textured);
  };
  const showRooms = (focus: Vector3, open: boolean): void => {
    const { x, y, z } = focus;
    const inside = roomAt(focus)?.id;
    // Chains that hang from a roof nobody draws would stand in the court like poles.
    for (const { mesh, id } of hung) mesh.visible = id === inside;
    for (const { mesh, at } of rooms)
      mesh.visible =
        (open || Math.abs(y - CASTLE.court - at.y) < DOOR_HIGH_M) &&
        Math.hypot(Math.max(at.x0 - x, 0, x - at.x1), Math.max(at.z0 - z, 0, z - at.z1)) <
          (open ? OPEN_ROOM_M : ROOM_M);
  };
  const exists = (context.scene.floors?.length ?? 0) > 0;
  // Whoever draws the houses of a zone says where its rooms are, also that there are none.
  setRooms(context.scene.floors);

  return {
    group,
    setQuality(quality) {
      detail = townDetailOf(quality);
      plume = quality.particleBudget;
      applyDetail();
    },
    updateView(camera, focus) {
      if (!exists) return;
      if (!cut) build();
      // The town layer makes the textures (and new ones after a change of quality).
      if (textured !== (uniforms.townLayers.value !== null)) {
        textured = !textured;
        applyDetail();
      }
      group.visible = Math.hypot(camera.x - CASTLE.x, camera.z - CASTLE.z) < FAR_M;
      parts.forEach((part, i) => {
        const away = Math.hypot(camera.x - part.x, camera.z - part.z);
        const plain = away > part.from - (part.plain ? 6 : 0);
        if (plain === part.plain) return;
        part.plain = plain;
        simplify[i]?.();
      });
      uniforms.townNight.value = nightProgress(
        context.uniforms.uSunDirection.value,
        context.uniforms.uSunColor.value,
      );
      // Whoever stands under the roof that is not drawn sees no smoke hang over it.
      smoke?.setBudget(indoorRoom() === null ? plume : 0);
      const now = performance.now();
      cut?.update(camera, focus, last > 0 ? Math.min((now - last) / 1000, 0.1) : 0);
      last = now;
      showRooms(focus, cut?.open ?? false);
    },
    pendingWork: () => (exists && !cut ? 1 : 0),
    dispose() {
      for (const remove of lights) remove();
      for (const geometry of geometries) geometry.dispose();
      for (const surface of materials) surface.dispose();
      smoke?.dispose();
      group.removeFromParent();
    },
  };
}
