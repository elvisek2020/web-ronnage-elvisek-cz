/** R2.2: creatures that are people, from the shipped files and the built content; who they are is pretended here. */
import type { MobPerson } from '@ronnage/content-schema';
import type { Group } from 'three';
import { Mesh, type Object3D, Scene, SkinnedMesh } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MobSnapshot } from '../../net';
import { installFakeDocument } from '../../ui/admin/test-dom';
import type { RenderCatalog } from '../assets/catalog';
import { MobFigures } from '../mobs';
import { SelectionRing } from '../selection';
import { setWorldCover } from '../world-cover';
import { characterClips } from './character-clips';
import { loadCharacterAssets } from './character-figure';
import { forgetEmbers, setEmber } from './ember-state';
import { goneAtS } from './flight';
import { forgetBeaten, runningAt, setBeatenBy, setFreeGround } from './free-ground';
import { setMirrored } from './mirror-state';
import {
  fightsWithSpells,
  fleesWhenBeaten,
  mirrorLook,
  mobPersonLook,
  mobPersonOf,
} from './mob-person';
import { PersonMobFigure } from './person-mob-figure';
import {
  hasContent,
  shippedCatalogs,
  shippedMobPeople,
  shippedRegistry,
} from './wardrobe/shipped-fixture';

const person = (over: Partial<MobPerson> = {}): MobPerson => ({
  class: 'class.warden',
  body: 'sturdy',
  hair: 'long',
  hair_color: 'black',
  beard: 'full',
  skin_color: '#7f6b5c',
  worn: { chest: 'item.ringmail_shirt', feet: 'item.ashen_boots' },
  weapon: 'asset.weapon_war_hammer',
  scarf: '#6b645e',
  defeat: 'flee',
  ...over,
});
const STOKER = person();
const BRANDER = person({
  class: 'class.rune_mage',
  body: 'slender',
  worn: { head: 'item.ashen_cowl' },
  weapon: 'asset.staff_walk',
  defeat: 'fall',
});

const GUARDIAN = person({ scarf: undefined, defeat: 'fade' });

describe.skipIf(!hasContent)('a creature that is a person', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const catalog: RenderCatalog = {
    ...render,
    people: { 'mob.stoker': STOKER, 'mob.brander': BRANDER, 'mob.guardian': GUARDIAN },
  };
  const rules = catalog.visuals?.characters.people?.flight;
  const lookOf = (of: MobPerson) => mobPersonLook(catalog, items, of, '#4a423c');

  afterEach(() => {
    vi.unstubAllGlobals();
    setWorldCover('none');
    setFreeGround(null);
    forgetBeaten();
  });

  it('is found by its template, everybody else is an ordinary creature', () => {
    expect(mobPersonOf(catalog, 'mob.stoker')).toBe(STOKER);
    expect(mobPersonOf(catalog, 'mob.wolf')).toBeNull();
    expect(mobPersonOf(null, 'mob.stoker')).toBeNull();
    expect([STOKER, BRANDER].map((one) => fightsWithSpells(catalog, one))).toEqual([false, true]);
    expect(
      ['mob.stoker', 'mob.brander', 'mob.wolf'].map((id) => fleesWhenBeaten(catalog, id)),
    ).toEqual([true, false, false]);
  });

  it('wears what the content says, with sooty skin and the lighter head', () => {
    const look = lookOf(STOKER);
    expect(look.body).toBe('asset.body_sturdy_lite');
    expect(look.tints.skin).toBe('#7f6b5c');
    expect(look.worn?.pieces.map(({ family, slot }) => `${slot} ${family}`)).toEqual([
      'chest ringmail',
      'legs plain',
      'hands plain',
      'feet ashen',
    ]);
    expect(look.gear.map(({ assetId }) => assetId)).toEqual(['asset.weapon_war_hammer']);
    // Whole hair has a lighter version, the cut under a hood has none.
    expect(look.parts).toContain('asset.hair_long_lite');
    expect(lookOf(BRANDER).worn?.hair).toEqual(['asset.hair_long']);
  });

  it('nobody of the land shows the first clothes of a player', () => {
    // A long robe hides the trousers; a shadow looks like whoever fights it.
    const seen = shippedMobPeople().filter(({ person: one }) => one.mirror !== true);
    expect(seen.length).toBeGreaterThan(15);
    for (const { id, person: one } of seen) {
      const plain = lookOf(one).worn!.pieces.filter(({ family }) => family === 'plain');
      const slots = plain.map(({ slot }) => slot).filter((slot) => slot !== 'head');
      const robe = one.worn.chest === 'item.ashen_robe';
      expect(slots, id).toEqual(robe ? ['legs'] : []);
    }
  });

  it('every clip it names is there: its blow, its casts, its flight', async () => {
    const look = lookOf(STOKER);
    const assets = await loadCharacterAssets(look, shippedRegistry(catalog), catalog);
    const clips = characterClips(look, assets.body, assets.animations, catalog);
    expect(clips.attack?.name).toBe('Sword_Heavy_Combo');
    expect(Object.keys(look.acts ?? {}).length).toBeGreaterThan(5);
    for (const name of Object.keys(look.acts ?? {}).filter((act) => act !== 'attack'))
      expect(clips, name).toHaveProperty([`act:${name}`]);
  });

  const find = (root: Object3D, name: string) => root.getObjectByName(name);
  const figureOf = (of: MobPerson, models = true) =>
    new PersonMobFigure(of, '#4a423c', {
      registry: shippedRegistry(catalog),
      catalog,
      items,
      models,
    });
  const shown = (figure: { modelShown: boolean }) =>
    vi.waitFor(() => expect(figure.modelShown).toBe(true), { timeout: 5000 });

  it('is a body, a weapon and a scarf on the head; on `low` the scarf is on the plain figure', async () => {
    const figure = figureOf(STOKER);
    await shown(figure);
    const drawn: string[] = [];
    figure.root.traverse((node) => {
      let seen: Object3D | null = node;
      while (seen?.visible) seen = seen.parent;
      if (node instanceof Mesh && seen === null)
        drawn.push(node instanceof SkinnedMesh ? 'body' : node.name === 'scarf' ? 'scarf' : 'gear');
    });
    expect(drawn.sort()).toEqual(['body', 'gear', 'scarf']);
    expect(find(figure.root, 'scarf')?.parent?.name).toBe('Head');
    figure.setModels(false);
    expect(find(figure.root, 'scarf')?.parent?.name).not.toBe('Head');
    figure.dispose();
    const bare = figureOf(person({ scarf: undefined }), false);
    expect(find(bare.root, 'scarf')).toBeUndefined();
    bare.dispose();
  });

  const MOB: MobSnapshot = {
    id: 40,
    templateId: 'mob.stoker',
    nameKey: 'mob.stoker.name',
    level: 17,
    model: 'person',
    color: '#4a423c',
    scale: 1,
    x: 10,
    z: 20,
    heading: 0,
    moving: false,
    hpPct: 100,
    dead: false,
    aggressive: true,
    targetId: 0,
    rare: false,
    casting: '',
    castMs: 0,
    eventMob: false,
  };
  const ringShown = (at: ReturnType<MobFigures['position']>) => {
    const scene = new Scene();
    new SelectionRing(scene).place(at, 'mob', 0.05);
    return scene.children[0]!.visible;
  };
  function world(models = false) {
    installFakeDocument();
    const scene = new Scene();
    const mobs = new MobFigures(scene, (key) => key, {
      registry: shippedRegistry(catalog),
      catalog,
      items,
      models,
    });
    let nowMs = 1000;
    const frames = (s: number, x = 10) => {
      for (let i = 0; i < s * 20; i += 1) {
        nowMs += 50;
        mobs.update(0.05, nowMs, () => 0, { x, z: 20 });
      }
    };
    const told = (over: Partial<MobSnapshot> = {}) => mobs.upsert({ ...MOB, ...over }, nowMs);
    const root = () => find(scene, 'mob:40')!;
    const bodyAt = () => {
      root().updateMatrixWorld(true);
      const { x, z } = (root().children[0] as Group).getWorldPosition(root().position.clone());
      return { x, z };
    };
    return { mobs, frames, told, root, bodyAt };
  }

  it('beaten it tears the scarf off, runs away from its enemy and is gone; its place and loot stay', () => {
    const { mobs, frames, told, root, bodyAt } = world();
    told();
    frames(0.5);
    expect([...mobs.pickCandidates()]).toHaveLength(1);
    expect(ringShown(mobs.position(40))).toBe(true);
    told({ dead: true, hpPct: 0 });
    // It looks south, so it runs north; the smoke waits for it there.
    const { smoke } = mobs.position(40)!;
    expect(smoke!.dz).toBeLessThan(-4);
    expect(smoke!.dx).toBeCloseTo(0);
    frames(0.2);
    expect(bodyAt()).toEqual({ x: 10, z: 20 });
    expect(find(root(), 'scarf')?.parent?.name).not.toBe('person-ground');
    frames(smoke!.afterS);
    expect(bodyAt().z).toBeLessThan(20 - 4);
    expect(find(root(), 'scarf')?.parent?.name).toBe('person-ground');
    expect(mobs.position(40)).toMatchObject({ x: 10, z: 20 });
    // His last words go with him, the ring of the target does not lie round an empty place.
    expect(runningAt(40)).toMatchObject(bodyAt());
    expect(ringShown(mobs.position(40))).toBe(false);
    // Nobody to click on, no name over an empty place.
    expect([...mobs.pickCandidates()]).toEqual([]);
    const plates: unknown[] = [];
    mobs.collectNameplates(plates as never);
    expect(plates).toEqual([]);
    frames(goneAtS(rules!));
    expect(find(root(), 'character-model')?.parent?.visible).toBe(false);
    expect(find(root(), 'scarf')?.visible).toBe(true);
    frames(rules!.scarf_lies_s);
    expect(find(root(), 'scarf')?.visible).toBe(false);
  });

  it('struck from behind it runs from whoever struck it, and nobody else does', () => {
    const { mobs, frames, told, bodyAt } = world();
    told();
    frames(0.5);
    setBeatenBy(41, { x: 10, z: 25 });
    setBeatenBy(40, { x: 10, z: 18 });
    told({ dead: true, hpPct: 0 });
    expect(mobs.position(40)?.smoke?.dz).toBeGreaterThan(4);
    frames(1.5);
    expect(bodyAt().z).toBeGreaterThan(24);
  });

  it('one that was beaten before it came into sight is not there any more', () => {
    const { mobs, frames, told, root } = world();
    told({ dead: true, hpPct: 0 });
    frames(1);
    expect(mobs.position(40)?.smoke).toBeUndefined();
    expect(find(root(), 'character-model')?.parent?.visible).toBe(false);
    expect(find(root(), 'scarf')?.visible).toBe(false);
  });

  it('R2.4: whoever is made of fire kneels where it stands and goes out: no smoke, no flight, nothing left to click', () => {
    const { mobs, frames, told, root, bodyAt } = world();
    const { kneel_s: kneelS, out_s: outS } = catalog.visuals.characters.people!.fade!;
    const fire = { templateId: 'mob.guardian' };
    told(fire);
    frames(0.5);
    expect([...mobs.pickCandidates()]).toHaveLength(1);
    told({ ...fire, dead: true, hpPct: 0 });
    frames(kneelS);
    expect(mobs.position(40)?.smoke).toBeUndefined();
    expect(runningAt(40)).toBeNull();
    expect(bodyAt()).toEqual({ x: 10, z: 20 });
    const body = () => find(root(), 'character-model')?.parent?.visible;
    expect(body()).toBe(true);
    frames(outS + 0.3);
    expect(body()).toBe(false);
    expect([...mobs.pickCandidates()]).toEqual([]);
    expect(ringShown(mobs.position(40))).toBe(false);
    // Found like that: he is not there at all.
    const late = world();
    late.told({ ...fire, dead: true, hpPct: 0 });
    late.frames(0.2);
    expect(find(late.root(), 'character-model')?.parent?.visible).toBe(false);
  });

  it('R3: a shadow has the body, the clothes and the colours of nobody but who fights it', () => {
    const shadow = person({ defeat: 'fade', mirror: true, worn: {} });
    const player = {
      ...{ classId: 'class.rune_mage', appearance: '', weapon: '', offhand: '' },
      worn: undefined as string | undefined,
    };
    const own = mirrorLook(catalog, items, shadow, player, '#10161a');
    expect(own.body).not.toBe(lookOf(shadow).body);
    expect(own.acts).toHaveProperty('kneel');
    setMirrored(player);
    const registry = shippedRegistry(catalog);
    const options = { registry, catalog, items, models: false };
    expect(new PersonMobFigure(shadow, '#10161a', options).fightsWith).toBe('spells');
    setMirrored(null);
    // Nobody known yet: the person of the content.
    expect(new PersonMobFigure(shadow, '#10161a', options).fightsWith).toBe('weapon');
  });

  it('R2.4: without the model (`low`) he goes down, too, when his cast is broken and at his end', () => {
    const { mobs, frames, told, root } = world();
    const fire = { templateId: 'mob.guardian' };
    const tall = () => mobs.position(40)!.top;
    const shown = () => {
      let meshes = 0;
      root().traverseVisible((node) => void (meshes += node instanceof Mesh ? 1 : 0));
      return meshes;
    };
    told(fire);
    frames(0.5);
    const stands = tall();
    const parts = shown();
    setEmber(40, { kneelsUntilMs: 1000 + 500 + 1500 });
    frames(1);
    expect(tall()).toBeLessThan(stands - 0.2);
    // He kneels: the crossed legs of a warden who rests are not his.
    expect(shown()).toBe(parts);
    frames(1.5);
    expect(tall()).toBeCloseTo(stands);
    told({ ...fire, dead: true, hpPct: 0 });
    frames(0.8);
    expect(tall()).toBeLessThan(stands - 0.2);
    forgetEmbers();
  });

  it('whoever falls lies there like a creature, and one that is alive again stands', () => {
    const { mobs, frames, told, bodyAt } = world();
    told({ templateId: 'mob.brander' });
    told({ templateId: 'mob.brander', dead: true });
    frames(1);
    expect(mobs.position(40)?.smoke).toBeUndefined();
    expect(bodyAt()).toEqual({ x: 10, z: 20 });
    const runner = world();
    runner.told();
    runner.told({ dead: true });
    runner.frames(3);
    runner.told();
    runner.frames(0.2);
    expect(runner.bodyAt()).toEqual({ x: 10, z: 20 });
    expect(runningAt(40)).toBeNull();
    expect(ringShown(runner.mobs.position(40))).toBe(true);
    expect([...runner.mobs.pickCandidates()]).toHaveLength(1);
    expect(find(runner.root(), 'character-model')?.parent?.visible).toBe(true);
  });

  it('P2: all the Bdělí are tired and go into the fog, the woman too; nobody else does', () => {
    const inFog = shippedMobPeople().flatMap(({ id, band, person: of }) => {
      if (of.defeat !== 'flee') return [];
      const figure = figureOf(of, false);
      figure.setDead(false, 1000);
      figure.flee({ x: 0, z: 0, heading: 0 }, 1, 1100);
      expect(figure.smoke, id).not.toBeNull();
      const fog = figure.smoke?.look === 'skill.vigil_lullaby';
      expect(fog, id).toBe(band === 'vigil' || band === 'vigil_raiders');
      return fog ? [id] : [];
    });
    expect(inFog).toContain('mob.vigil_singer');
    expect(inFog).toHaveLength(8);
  });

  it('it is no creature of claws', () => {
    const { mobs, told } = world();
    told();
    expect(mobs.position(40)?.fightsWith).toBe('weapon');
  });
});
