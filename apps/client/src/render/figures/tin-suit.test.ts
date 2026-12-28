/** HN: Nikdo from the shipped files and the built content. */
import type { MobPerson } from '@ronnage/content-schema';
import { Group, type Mesh, type Object3D, Vector3 } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCharacterAssets, proceduralColorsOf } from './character-figure';
import { forgetEmbers } from './ember-state';
import { mobPersonLook } from './mob-person';
import { PersonMobFigure } from './person-mob-figure';
import { forgetSkins, setSkin } from './skin-state';
import { TinSuit } from './tin-suit';
import { dressKey } from './wardrobe/dressed-body';
import { dressedParts } from './wardrobe/dressed-character';
import { hasContent, shippedCatalogs, shippedRegistry } from './wardrobe/shipped-fixture';

afterEach(() => {
  forgetSkins();
  forgetEmbers();
});

describe.skipIf(!hasContent)('an empty suit of armour (HN)', () => {
  const { items, render: catalog } = hasContent ? shippedCatalogs() : ({} as never);
  // As `content/mobs/nobody.yaml` dresses him.
  const person: MobPerson = {
    ...{ class: 'class.warden', body: 'sturdy', hair: 'short', hair_color: 'ash' },
    skin_color: '#0c1114',
    worn: {
      ...{ head: 'item.highland_helm', chest: 'item.highland_armor', feet: 'item.highland_boots' },
      ...{ legs: 'item.highland_leggings', hands: 'item.highland_gloves' },
    },
    weapon: 'asset.weapon_spear',
    defeat: 'fade',
  };
  const id = 77;

  it('is what the content puts on, without a head, a hair and the helm of the set', async () => {
    const worn = mobPersonLook(catalog, items, person, '#8a8f94');
    const look = TinSuit.dress(worn);
    expect(look.worn?.pieces.map(({ slot }) => slot)).toEqual(['chest', 'legs', 'hands', 'feet']);
    expect([look.headless, look.parts, look.gear, look.hasHair]).toEqual([true, [], [], false]);
    expect(proceduralColorsOf(look)).toMatchObject({ headless: true, hair: null });
    const registry = shippedRegistry(catalog);
    const keyOf = async (of: typeof look) =>
      dressKey(dressedParts(await loadCharacterAssets(of, registry, catalog)));
    // Nobody else in these clothes may be drawn from its shape.
    const { headless: _, ...withHead } = look;
    expect(await keyOf(look)).not.toBe(await keyOf(withHead));
  });

  it('the helm comes off, falls beside him and stays there when he walks on', () => {
    const root = new Group();
    const figure = new PersonMobFigure(person, '#8a8f94', {
      ...{ registry: shippedRegistry(catalog), catalog, items, models: false },
      ...{ id, templateId: 'mob.nobody' },
    });
    root.add(figure.root, figure.ground);
    const step = (nowMs: number) => {
      figure.update(0.05, nowMs, 0, false, 1.8, true);
      root.updateMatrixWorld(true);
    };
    const helm = () => root.getObjectByName('tin:helm') as Mesh;
    const heightOf = (thing: Object3D) => new Vector3().setFromMatrixPosition(thing.matrixWorld);
    figure.setDead(false, 0);
    step(100);
    const worn = heightOf(helm()).y;
    expect([worn > 1.2, figure.ground.children.length]).toEqual([true, 0]);
    setSkin(id, { bare: { sinceMs: 1_000 } });
    step(1_010);
    step(4_000);
    const lies = heightOf(helm());
    expect(lies.y).toBeLessThan(0.4);
    root.position.set(6, 0, -3);
    root.rotation.y = 2;
    step(4_100);
    root.updateMatrixWorld(true);
    step(4_150);
    expect(heightOf(helm()).distanceTo(lies)).toBeLessThan(0.01);
  });

  it('whoever comes back into the last phase finds him bare, and no helm', () => {
    const figure = new PersonMobFigure(person, '#8a8f94', {
      ...{ registry: shippedRegistry(catalog), catalog, items, models: false },
      ...{ id, templateId: 'mob.nobody' },
    });
    setSkin(id, { bare: { sinceMs: null } });
    figure.setDead(false, 0);
    figure.update(0.05, 100, 0, false, 1.8, true);
    const helm = figure.root.getObjectByName('tin:helm');
    expect(helm === undefined || !helm.visible).toBe(true);
  });

  it('beaten it kneels as long as the server keeps it and leaves without a fall', () => {
    const figure = new PersonMobFigure(person, '#8a8f94', {
      ...{ registry: shippedRegistry(catalog), catalog, items, models: false },
      ...{ id, templateId: 'mob.nobody' },
    });
    new Group().add(figure.root);
    const step = (nowMs: number) => figure.update(0.05, nowMs, 0, false, 1.8, true);
    figure.setDead(false, 0);
    step(100);
    const helm = figure.root.getObjectByName('tin:helm')!;
    const stoodM = helm.position.y;
    figure.setDead(true, 1_000);
    for (let ms = 1_050; ms <= 3_900; ms += 50) step(ms);
    expect(figure.out).toBe(false);
    // Without bones the whole body gets lower, and the helm stays on it.
    expect(helm.position.y).toBeLessThan(stoodM - 0.3);
    step(4_950);
    expect(figure.out).toBe(true);
  });
});
