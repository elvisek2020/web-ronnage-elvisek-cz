/**
 * Labels above the waystones (docs/milestones/M4.13.md §5.2): distance, state, declutter ids. The
 * client tests run in node, so a tiny fake `document` stands in for the label elements.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorldGuideWaystone } from '@ronnage/content-schema';
import { Scene, type Object3D } from 'three';
import { installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import { NAMEPLATE_MAX_DISTANCE_M } from '../util/targeting';
import type { NameplateRef } from './nameplate-declutter';
import { WAYSTONE_LABEL_Y_M, WaystoneLabels } from './waystone-labels';
import { PICK_IDS } from './pick-ids';

const STONES: WorldGuideWaystone[] = [
  { id: 'home', nameKey: 'waystone.home.name', x: 70, z: 128, knownByDefault: true },
  { id: 'hill', nameKey: 'waystone.hill.name', x: 200, z: 312, knownByDefault: false },
];

describe('WaystoneLabels', () => {
  let scene: Scene;
  let labels: WaystoneLabels;
  const heightAt = (x: number) => x / 10;
  const object = (id: string) => scene.getObjectByName(`waystone-label:${id}`) as Object3D;
  const element = (id: string) => (object(id) as unknown as { element: FakeElement }).element;
  const shown = () => {
    const out: NameplateRef[] = [];
    labels.collectLabels(out);
    return out;
  };

  beforeEach(() => {
    installFakeDocument();
    scene = new Scene();
    labels = new WaystoneLabels(scene, (key) => key);
    labels.setStones(STONES);
  });

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it('shows a label within the nameplate distance of the own character only', () => {
    labels.update(heightAt, { x: 70 + NAMEPLATE_MAX_DISTANCE_M, z: 128 });
    expect(shown().map((plate) => plate.id)).toEqual([PICK_IDS.waystoneLabel.id(0)]);
    expect(object('home').position.toArray()).toEqual([70, 7 + WAYSTONE_LABEL_Y_M, 128]);
    labels.update(heightAt, { x: 70 + NAMEPLATE_MAX_DISTANCE_M + 1, z: 128 });
    expect(shown()).toEqual([]);
    labels.update(heightAt, { x: 70, z: 128 });
    expect(shown()).toHaveLength(1);
    // Without an own character (lobby, connection lost) nothing shows.
    labels.update(heightAt, null);
    expect(shown()).toEqual([]);
  });

  it('floats above the top of the stone', () => {
    expect(WAYSTONE_LABEL_Y_M).toBeCloseTo(3.5);
  });

  it('names the stone and switches the state on a discovery', () => {
    expect(element('home').textContent).toBe('waystone.home.nameui.waystone_label.known');
    expect(element('hill').textContent).toBe('waystone.hill.nameui.waystone_label.unknown');
    expect(element('hill').classList.contains('nameplate--waystone-unknown')).toBe(true);
    labels.update(heightAt, { x: 200, z: 312 });
    const before = shown()[0]?.sizeKey ?? 0;
    labels.setDiscovered(new Set(['hill']));
    expect(element('hill').textContent).toBe('waystone.hill.nameui.waystone_label.known');
    expect(element('hill').classList.contains('nameplate--waystone-unknown')).toBe(false);
    expect(shown()[0]?.sizeKey).toBe(before + 1);
    // The same set again changes nothing; the default stone stays known without an entry.
    labels.setDiscovered(new Set(['hill']));
    expect(shown()[0]?.sizeKey).toBe(before + 1);
    expect(element('home').textContent).toContain('ui.waystone_label.known');
  });

  it('keeps the state for stones that arrive after the discoveries', () => {
    labels.setDiscovered(new Set(['hill']));
    labels.setStones([...STONES]);
    expect(labels.count).toBe(2);
    expect(element('hill').textContent).toContain('ui.waystone_label.known');
  });

  it('uses negative declutter ids, one per stone, never an entity id', () => {
    const ids = STONES.map((_, index) => PICK_IDS.waystoneLabel.id(index));
    expect(ids).toEqual([-1, -2]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the labels for the same stones and removes them with the zone', () => {
    const first = object('home');
    labels.setStones(STONES);
    expect(object('home')).toBe(first);
    labels.setStones([]);
    expect(labels.count).toBe(0);
    expect(scene.children).toHaveLength(0);
  });

  it('hide() takes every label off the screen until the next frame with a character', () => {
    labels.update(heightAt, { x: 70, z: 128 });
    labels.hide();
    expect(shown()).toEqual([]);
    labels.update(heightAt, { x: 70, z: 128 });
    expect(shown()).toHaveLength(1);
  });
});
