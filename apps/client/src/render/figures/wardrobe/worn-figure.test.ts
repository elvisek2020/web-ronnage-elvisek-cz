/** M6.5: a whole `CharacterFigure` in worn pieces, from the shipped files. */
import {
  type BufferGeometry,
  type Color,
  type EventDispatcher,
  Mesh,
  type MeshLambertMaterial,
  Quaternion,
  Scene,
  ShaderLib,
  SkinnedMesh,
  Vector3,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../../../ui/admin/test-dom';
import { crowdOf } from '../../photo/photo-crowd';
import { PlayerFigures } from '../../players';
import { setWorldCover } from '../../world-cover';
import {
  equippedGearOf,
  multiplyColors,
  resolveLook,
  type EquippedGear,
} from '../appearance-render';
import { CharacterFigure } from '../character-figure';
import { DRESS_ATTRIBUTE, TONE_HEAD } from './dress';
import { dressCacheOf, UNUSED_DRESSES } from './dress-cache';
import { pieceStoreOf } from './piece-store';
import { piecesOf, piecesOfWorn, type WornItem, type WornItems, type WornSlot } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';

const NOTHING: EquippedGear = { weapon: null, offhand: null };
const HELD: EquippedGear = { weapon: 'asset.weapon_guild_mace', offhand: 'asset.shield_guild' };
const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const familyItem = (look: string) => ({ itemId: `item.${look}_x`, look });
const STILL = { walkedM: 0, moving: false, full: true };

describe.skipIf(!hasContent)('a figure in worn pieces', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const lookOf = (classId: string, worn: WornItems, appearance = {}, held = NOTHING) =>
    resolveLook(
      render,
      classId,
      '#888888',
      appearance,
      held,
      piecesOf(render.visuals.wardrobe, classId, worn),
    );
  const figureOf = (look: ReturnType<typeof lookOf>, registry = shippedRegistry(render)) =>
    new CharacterFigure(look, { registry, catalog: render, models: true });
  const meshesOf = (figure: CharacterFigure): Mesh[] => {
    const list: Mesh[] = [];
    // The first child is the procedural body.
    figure.root.children[1]?.traverse((node) => {
      if (node instanceof Mesh) list.push(node as Mesh);
    });
    return list;
  };
  const bodyOf = (figure: CharacterFigure) =>
    meshesOf(figure).filter(({ userData }) => userData.role === 'person') as SkinnedMesh[];
  /** What the material hands to the shader. */
  const uniformsOf = (mesh: Mesh) => {
    const shader = { ...ShaderLib.lambert, uniforms: {} as Record<string, { value: unknown }> };
    (mesh.material as MeshLambertMaterial).onBeforeCompile(shader as never, null as never);
    return shader.uniforms;
  };
  const shown = (figure: CharacterFigure) =>
    vi.waitFor(() => {
      expect(figure.modelShown).toBe(true);
    });

  afterEach(() => setWorldCover('none'));

  it('is one mesh on one skeleton, with weapon and shield three', async () => {
    const figure = figureOf(
      lookOf(WARDEN, { head: familyItem('glade'), chest: familyItem('ridge') }, {}, HELD),
    );
    await shown(figure);
    expect(meshesOf(figure).map(({ userData }) => userData.role as string)).toEqual(
      expect.arrayContaining(['person', 'gear', 'gear']),
    );
    expect(meshesOf(figure)).toHaveLength(3);
    expect(figure.meshCount).toBe(3);
    for (const { material, userData } of meshesOf(figure)) {
      if (userData.role !== 'gear') continue;
      const program = (material as MeshLambertMaterial).customProgramCacheKey();
      expect(program).toMatch(/shade-fill\|armour$/);
    }
    const [body] = bodyOf(figure);
    const bones = new Set<unknown>();
    figure.root.children[1]!.traverse((node) => {
      if ((node as { isBone?: boolean }).isBone) bones.add(node);
    });
    expect(body!.skeleton.bones).toHaveLength(bones.size);
    for (const bone of body!.skeleton.bones) expect(bones.has(bone)).toBe(true);
    // The fixed culling sphere, in metres: the bind matrix of the mesh must not blow it up.
    expect(body!.boundingSphere?.radius).toBeCloseTo(2.1);
    expect(body!.castShadow).toBe(true);
    figure.dispose();
  });

  it('keeps a charm upright from the first frame on, whatever the figure plays', async () => {
    const held = { weapon: null, offhand: 'asset.chalk_rune_focus' };
    const figure = figureOf(lookOf(MAGE, {}, { body: 'slender' }, held));
    await shown(figure);
    const charm = meshesOf(figure).find(({ userData }) => userData.role === 'gear')!;
    const upright = () => {
      figure.root.updateMatrixWorld(true);
      return new Vector3(0, 1, 0).applyQuaternion(charm.getWorldQuaternion(new Quaternion())).y;
    };
    const lean = Math.cos((13 * Math.PI) / 180);
    expect(upright()).toBeCloseTo(lean, 3);
    figure.attack(0);
    for (let ms = 0; ms < 1000; ms += 50) {
      figure.update(0.05, ms, STILL);
      expect(upright()).toBeCloseTo(lean, 3);
    }
    figure.dispose();
  });

  it('draws a piece of the other class as a second mesh with that atlas', async () => {
    const hood = { head: { itemId: 'item.linen_hood', look: 'plain' } };
    const figure = figureOf(lookOf(WARDEN, hood, {}, HELD));
    await shown(figure);
    const meshes = bodyOf(figure);
    expect(meshesOf(figure)).toHaveLength(4);
    expect(meshes).toHaveLength(2);
    expect(meshes[0]!.skeleton).toBe(meshes[1]!.skeleton);
    const [own, other] = meshes.map(({ material }) => (material as MeshLambertMaterial).map);
    expect(own).not.toBe(other);
    // The head stays with the clothes of the own class; drawn in both it would flicker.
    const headed = meshes.map(({ geometry }) => {
      const paint = geometry.getAttribute(DRESS_ATTRIBUTE);
      return paint.array.some((tone, i) => i % 4 === 3 && tone >= TONE_HEAD);
    });
    expect(headed).toEqual([true, false]);
    figure.dispose();
  });

  it('stays within the triangles of the plan: 14 000 on average, 17 000 in a gathering', async () => {
    const registry = shippedRegistry(render);
    const trianglesOf = async (look: ReturnType<typeof lookOf>) => {
      const figure = figureOf(look, registry);
      await shown(figure);
      const count = bodyOf(figure).reduce(
        (sum, { geometry }) => sum + geometry.index!.count / 3,
        0,
      );
      figure.dispose();
      return count;
    };
    const mix: number[] = [];
    for (const { snapshot } of crowdOf(60, items, render, { x: 0, z: 0 })) {
      const { worn, classId, appearance } = snapshot;
      const pieces = piecesOfWorn(worn, classId, render.visuals.wardrobe, items);
      mix.push(
        await trianglesOf(resolveLook(render, classId, '#888888', appearance, NOTHING, pieces)),
      );
    }
    expect(mix.reduce((sum, count) => sum + count, 0) / mix.length).toBeLessThan(14_000);
    expect(Math.max(...mix)).toBeLessThan(17_000);

    // The dearest person there can be is a little above that: the slender body has more triangles, buns the most hair.
    // Slot by slot the piece with the most triangles the class may wear, with every headgear and without one.
    const body = { body: 'slender', hair: 'none', beard: 'none' };
    const armour = Object.values(items.items).flatMap(({ id, slot, classes, look }) =>
      look === undefined ? [] : [{ slot, classes, item: { itemId: id, look } }],
    );
    for (const classId of [WARDEN, MAGE]) {
      const mine = (slot: WornSlot) =>
        armour
          .filter((piece) => piece.slot === slot && (piece.classes?.includes(classId) ?? true))
          .map(({ item }) => item);
      const best: Partial<Record<WornSlot, WornItem>> = {};
      for (const slot of ['chest', 'legs', 'hands', 'feet'] as const) {
        let most = 0;
        for (const item of mine(slot)) {
          const count = await trianglesOf(lookOf(classId, { [slot]: item }, body));
          if (count > most) [most, best[slot]] = [count, item];
        }
      }
      for (const head of [null, ...mine('head')]) {
        const look = lookOf(classId, { ...best, head }, { ...body, hair: 'buns', beard: 'full' });
        expect(await trianglesOf(look), head?.itemId).toBeLessThan(18_000);
      }
    }
  }, 60_000);

  it('dyes simple cloth and colours skin and hair in place, on a shared shape', async () => {
    const registry = shippedRegistry(render);
    const clothes = { chest: familyItem('ridge') };
    const look = (extra: object) =>
      lookOf(WARDEN, clothes, { hair: 'long', body: 'sturdy', ...extra });
    const figure = figureOf(look({ outfit_color: 'wine', skin: 'deep' }), registry);
    const other = figureOf(look({ outfit_color: 'natural', skin: 'fair' }), registry);
    await shown(figure);
    await shown(other);
    const [mine, theirs] = [bodyOf(figure)[0]!, bodyOf(other)[0]!];
    expect(mine.geometry).toBe(theirs.geometry);
    expect(mine.material).not.toBe(theirs.material);
    const { outfit_tint_strength: strength } = render.visuals.characters.rules;
    const colors = (mesh: Mesh) =>
      (uniformsOf(mesh).uTones!.value as Color[]).map((color) => color.getHexString());
    expect(uniformsOf(mine).uOutfitTintStrength!.value).toBe(strength);
    expect(uniformsOf(theirs).uOutfitTintStrength!.value).toBe(0);
    expect(colors(mine)).not.toEqual(colors(theirs));
    figure.setLook(look({ outfit_color: 'natural', skin: 'fair' }));
    expect(bodyOf(figure)[0]).toBe(mine);
    expect(uniformsOf(mine).uOutfitTintStrength!.value).toBe(0);
    expect(colors(mine)).toEqual(colors(theirs));
    // Every role of the head has the colour the single meshes had.
    const { tints } = look({ skin: 'fair' });
    expect(colors(mine)).toContain(tints.skin.slice(1));
    expect(colors(mine)).toContain(tints.hair.slice(1));
    // Eyebrows are grey under the colour of the hair.
    expect(colors(mine)).toContain(multiplyColors('#cbcbcb', tints.hair).slice(1));
    // Another haircut is another shape.
    const short = figureOf(look({ hair: 'short' }), registry);
    await shown(short);
    expect(bodyOf(short)[0]!.geometry).not.toBe(mine.geometry);
    short.dispose();
    figure.dispose();
    other.dispose();
  });

  it('keeps the old clothes until the new ones are in, whatever comes first', async () => {
    const registry = shippedRegistry(render);
    const figure = figureOf(lookOf(MAGE, {}), registry);
    await shown(figure);
    const before = bodyOf(figure)[0]!.geometry;
    const freed = vi.fn();
    before.addEventListener('dispose', freed);
    for (const family of ['guild', 'glade', 'ashen', 'beacon']) {
      figure.setLook(lookOf(MAGE, { chest: familyItem(family) }));
      expect(bodyOf(figure)[0]!.geometry).toBe(before);
    }
    await vi.waitFor(() => expect(bodyOf(figure)[0]!.geometry).not.toBe(before));
    const beacon = bodyOf(figure)[0]!.geometry;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bodyOf(figure)[0]!.geometry).toBe(beacon);
    // Only what was worn has been joined, and it is kept for the next time.
    expect(dressCacheOf(registry).size).toBe(2);
    expect(freed).not.toHaveBeenCalled();

    // Everything is ready now: the next one appears at once and does not fade in.
    const second = figureOf(lookOf(MAGE, { chest: familyItem('beacon') }), registry);
    expect(second.modelShown).toBe(true);
    expect(bodyOf(second)[0]!.geometry).toBe(beacon);
    figure.dispose();
    second.dispose();
  });

  it('frees the old clothes only after a picture with the new ones, or their shader would be compiled again', async () => {
    const figure = figureOf(lookOf(WARDEN, { head: familyItem('glade') }));
    await shown(figure);
    const freed: string[] = [];
    const watch = (name: string) => {
      const [mesh] = bodyOf(figure);
      const material = mesh!.material as MeshLambertMaterial;
      material.addEventListener('dispose', () => freed.push(name));
      return mesh!.geometry;
    };
    const change = async (worn: WornItems, name: string) => {
      const before = watch(name);
      figure.setLook(lookOf(WARDEN, worn));
      await vi.waitFor(() => expect(bodyOf(figure)[0]?.geometry).not.toBe(before));
      expect(figure.root.children).toHaveLength(2);
    };
    await change({}, 'first');
    figure.update(0.016, 0, STILL);
    expect(freed).toEqual([]);
    figure.update(0.016, 16, STILL);
    expect(freed).toEqual(['first']);
    // Without a frame loop at most one waits, and none stays behind.
    await change({ head: familyItem('glade') }, 'second');
    await change({}, 'third');
    expect(freed).toEqual(['first', 'second']);
    watch('fourth');
    figure.dispose();
    expect(freed.slice(2).sort()).toEqual(['fourth', 'third']);
  });

  it('joins one person a frame when a crowd appears with everything loaded', async () => {
    const registry = shippedRegistry(render);
    const families = ['guild', 'glade', 'lakeside', 'ridge', 'highland'];
    const looks = families.map((family) => lookOf(WARDEN, { chest: familyItem(family) }));
    await Promise.all(
      families.map((name) =>
        pieceStoreOf(registry).family(`asset.wear_warden_${name}`, looks[0]!.worn!.body),
      ),
    );
    const warm = figureOf(lookOf(WARDEN, {}), registry);
    await shown(warm);
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
    try {
      const crowd = looks.map((look) => figureOf(look, registry));
      const inSight = () => crowd.filter(({ modelShown }) => modelShown).length;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(inSight()).toBe(0);
      frames.shift()!();
      expect(inSight()).toBe(1);
      frames.shift()!();
      expect(inSight()).toBe(2);
      // Somebody who left does not cost a frame.
      crowd[2]!.dispose();
      frames.shift()!();
      expect(inSight()).toBe(3);
      expect(crowd[3]!.modelShown).toBe(true);
      for (const figure of crowd) figure.dispose();
      warm.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('gives back everything when 200 people come, change clothes and go', async () => {
    const registry = shippedRegistry(render);
    const cache = dressCacheOf(registry);
    const alive = {
      material: new Set<object>(),
      bones: new Set<object>(),
      shape: new Set<object>(),
    };
    const seen = { material: 0, shape: 0 };
    const watch = (set: Set<object>, thing: EventDispatcher<{ dispose: object }>) => {
      if (set.has(thing)) return false;
      set.add(thing);
      thing.addEventListener('dispose', () => set.delete(thing));
      return true;
    };
    const note = (figure: CharacterFigure) => {
      for (const mesh of meshesOf(figure)) {
        if (watch(alive.material, mesh.material as MeshLambertMaterial)) seen.material += 1;
        if (!(mesh instanceof SkinnedMesh)) continue;
        if (watch(alive.shape, mesh.geometry as BufferGeometry)) seen.shape += 1;
        if (!mesh.skeleton.boneTexture) mesh.skeleton.computeBoneTexture();
        watch(alive.bones, mesh.skeleton.boneTexture!);
      }
    };
    const people = crowdOf(200, items, render, { x: 0, z: 0 });
    const dressed = ({ snapshot }: (typeof people)[number]) =>
      resolveLook(
        render,
        snapshot.classId,
        '#888888',
        snapshot.appearance,
        equippedGearOf(snapshot.weapon, snapshot.offhand, items),
        piecesOfWorn(snapshot.worn, snapshot.classId, render.visuals.wardrobe, items),
      );
    for (let at = 0; at < people.length; at += 50) {
      const group = people.slice(at, at + 50).map((person) => figureOf(dressed(person), registry));
      await vi.waitFor(() => expect(group.every((figure) => figure.modelShown)).toBe(true), 20_000);
      group.forEach(note);
      // Ten changes in a row; low and back while dressed; half of them leaves in the middle of it.
      group.slice(0, 5).forEach((figure, i) => {
        for (let k = 1; k <= 10; k += 1) figure.setLook(dressed(people[(at + i + k * 7) % 200]!));
        figure.setModels(false);
        expect(figure.modelShown).toBe(false);
        figure.setModels(true);
        if (i % 2) figure.dispose();
      });
      const staying = [group[0]!, group[2]!, group[4]!];
      await vi.waitFor(() => expect(staying.every((one) => one.modelShown)).toBe(true), 20_000);
      group.forEach(note);
      for (const figure of group) figure.dispose();
      expect(alive.material.size).toBe(0);
      expect(alive.bones.size).toBe(0);
      expect(alive.shape.size).toBeLessThanOrEqual(UNUSED_DRESSES);
    }
    expect(cache.queue.length).toBe(0);
    expect(cache.size).toBeLessThanOrEqual(UNUSED_DRESSES);
    expect(seen.material).toBeGreaterThan(400);
    expect(seen.shape).toBeGreaterThan(150);
  }, 60_000);

  it('dresses the players of the world in what they wear', async () => {
    const registry = shippedRegistry(render);
    // Without a canvas the heads stay unpainted; made before there is a document that has none.
    dressCacheOf(registry);
    installFakeDocument();
    try {
      const scene = new Scene();
      const figures = new PlayerFigures(
        scene,
        () => '#888888',
        (key) => key,
        {
          registry,
          catalog: render,
          itemCatalog: items,
        },
      );
      for (const id of [1, 2]) {
        const player = { id, name: '', classId: WARDEN, appearance: '', weapon: '', offhand: '' };
        const still = { x: 0, z: 0, heading: 0, moving: false, level: 1, hpPct: 100, dead: false };
        const idle = { sitting: false, casting: '', castMs: 0, targetId: 0 };
        const worn = id === 1 ? { worn: ',ridge_armor,,,' } : {};
        figures.upsert({ ...player, ...still, ...idle, ...worn }, 0);
      }
      expect(figures.waiting).toBe(2);
      await vi.waitFor(() => expect(figures.waiting).toBe(0));
      expect(registry.requests).toContain('game/wear/warden/ridge.glb');
      // Somebody without pieces keeps the outfit of the class.
      expect(registry.requests.some((file) => file.includes('ranger'))).toBe(true);

      // The state says what the second one wears, later that it took everything off: it changes clothes both times.
      const second = figures.snapshot(2)!;
      const shape = () => {
        let geometry: BufferGeometry | null = null;
        scene.getObjectByName('player:2')!.traverse((node) => {
          if (node.userData.role === 'person') geometry = (node as Mesh).geometry;
        });
        return geometry;
      };
      expect(shape()).toBeNull();
      figures.upsert({ ...second, worn: 'guild_helm,glade_jerkin,,,' }, 1);
      await vi.waitFor(() => expect(shape()).not.toBeNull());
      expect(registry.requests).toContain('game/wear/warden/glade.glb');
      const dressed = shape();
      figures.upsert({ ...second, worn: '' }, 2);
      await vi.waitFor(() => expect(shape()).not.toBe(dressed));
      expect(shape()).not.toBeNull();
      figures.clear();
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('stands there dressed whatever the server says it wears and holds', async () => {
    const registry = shippedRegistry(render);
    dressCacheOf(registry);
    installFakeDocument();
    try {
      const scene = new Scene();
      const options = { registry, catalog: render, itemCatalog: items };
      const figures = new PlayerFigures(
        scene,
        () => '#888888',
        (key) => key,
        options,
      );
      // Things of a later release, things in a foreign slot, garbage, and nothing said at all.
      const texts = [
        'helm_of_tomorrow,armor_of_tomorrow,legs_of_tomorrow,gloves_of_tomorrow,boots_of_tomorrow',
        'guild_armor,guild_helm,oak_cudgel,,',
        '__proto__,constructor,,,',
        ',,,,,,,,',
        'x'.repeat(400),
        ' Guild_Helm ,…,,,',
        undefined,
      ];
      const still = { x: 0, z: 0, heading: 0, moving: false, level: 1, hpPct: 100, dead: false };
      const idle = { sitting: false, casting: '', castMs: 0, targetId: 0 };
      const held = { weapon: 'item.sword_of_tomorrow', offhand: 'item.guild_helm' };
      texts.forEach((worn, i) => {
        const classId = i % 2 ? WARDEN : 'class.of_tomorrow';
        const player = { id: i + 1, name: '', classId, appearance: 'body=of_tomorrow' };
        const said = worn === undefined ? {} : { worn };
        figures.upsert({ ...player, ...still, ...idle, ...held, ...said }, 0);
      });
      await vi.waitFor(() => expect(figures.waiting).toBe(0));
      expect(figures.stats().models).toBe(texts.length);
      figures.clear();
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('takes the own helmet off at once, nobody else’s, and puts it back', async () => {
    const registry = shippedRegistry(render);
    dressCacheOf(registry);
    installFakeDocument();
    try {
      const scene = new Scene();
      const options = { registry, catalog: render, itemCatalog: items };
      const figures = new PlayerFigures(
        scene,
        () => '#888888',
        (key) => key,
        options,
      );
      const still = { x: 0, z: 0, heading: 0, moving: false, level: 1, hpPct: 100, dead: false };
      const idle = { sitting: false, casting: '', castMs: 0, targetId: 0 };
      const same = {
        classId: WARDEN,
        appearance: '',
        weapon: '',
        offhand: '',
        worn: 'guild_helm,,,,',
      };
      for (const id of [1, 2]) figures.upsert({ id, name: '', ...same, ...still, ...idle }, 0);
      const shapeOf = (id: number) => {
        let geometry: BufferGeometry | null = null;
        scene.getObjectByName(`player:${id}`)!.traverse((node) => {
          if (node.userData.role === 'person') geometry = (node as Mesh).geometry;
        });
        return geometry;
      };
      await vi.waitFor(() => expect(figures.waiting).toBe(0));
      const helmet = shapeOf(1);
      expect(shapeOf(2)).toBe(helmet);

      figures.setSelf(1);
      figures.setOwnHeadHidden(true);
      await vi.waitFor(() => expect(shapeOf(1)).not.toBe(helmet));
      expect(shapeOf(2)).toBe(helmet);
      // Another entity is the own one now (a new room): the wish goes with it.
      figures.setSelf(2);
      await vi.waitFor(() => expect(shapeOf(2)).not.toBe(helmet));
      await vi.waitFor(() => expect(shapeOf(1)).toBe(helmet));
      figures.setOwnHeadHidden(false);
      await vi.waitFor(() => expect(shapeOf(2)).toBe(helmet));
      // A new room: the state comes before `self`, and no helmet shows until it is known whose it is.
      figures.clear();
      figures.setOwnHeadHidden(true);
      for (const id of [1, 2]) figures.upsert({ id, name: '', ...same, ...still, ...idle }, 0);
      await vi.waitFor(() => expect(figures.waiting).toBe(0));
      expect([shapeOf(1), shapeOf(2)]).not.toContain(helmet);
      figures.setSelf(1);
      await vi.waitFor(() => expect(shapeOf(2)).toBe(helmet));
      expect(shapeOf(1)).not.toBe(helmet);
      figures.clear();
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('shows the procedural body when not even simple clothes can be loaded', async () => {
    const registry = shippedRegistry(render, ['game/wear/warden.webp']);
    const figure = figureOf(lookOf(WARDEN, {}), registry);
    expect(figure.bodyShown).toBe(false);
    await vi.waitFor(() => expect(figure.bodyShown).toBe(true));
    expect(figure.modelShown).toBe(false);
    figure.update(0.016, 0, STILL);
    figure.dispose();
  });
});
