import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPER_STATE_OFF, type SuperStateMessage } from '@ronnage/protocol';
import { superModeCommand } from '../admin/super-mode';
import { findAll, installFakeDocument, type FakeElement } from './admin/test-dom';
import { createSuperBadge, superBadgeLabel } from './super-badge';

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key;
const state = (on: Partial<SuperStateMessage>): SuperStateMessage => ({
  ...SUPER_STATE_OFF,
  ...on,
});

describe('super badge (M4.15 §6.2)', () => {
  beforeEach(() => installFakeDocument());

  it('is hidden until a switch is on; one icon per switch', () => {
    const open = vi.fn();
    const badge = createSuperBadge(t, open);
    const node = badge.element as unknown as FakeElement;
    const icons = () => findAll(node, (child) => child.tagName === 'SVG').length;
    expect(node.hidden).toBe(true);
    badge.update(SUPER_STATE_OFF);
    expect(node.hidden).toBe(true);
    badge.update(state({ speed: true, speedFactor: 3, oneHit: true }));
    expect(node.hidden).toBe(false);
    expect(icons()).toBe(2);
    expect(node.getAttribute('aria-label')).toContain(
      'ui.super_badge.speed, ui.super_badge.one_hit',
    );
    badge.update(state({ health: true }));
    expect(icons()).toBe(1);
    badge.update(SUPER_STATE_OFF);
    expect(node.hidden).toBe(true);
  });

  it('a click opens the tab', () => {
    const open = vi.fn();
    (createSuperBadge(t, open).element as unknown as FakeElement).dispatch('click');
    expect(open).toHaveBeenCalledOnce();
  });

  it('names what is on', () => {
    expect(superBadgeLabel(t, state({ health: true }))).toBe(
      'ui.super_badge.label{"list":"ui.super_badge.health"}',
    );
  });
});

describe('superModeCommand', () => {
  it('flips one switch or sets it; all: off only when all are on', () => {
    const some = state({ speed: true, speedFactor: 3 });
    expect(superModeCommand('speed', null, some)).toEqual({ cmd: 'super_mode', speed: false });
    expect(superModeCommand('health', true, some)).toEqual({ cmd: 'super_mode', health: true });
    expect(superModeCommand('all', null, some)).toMatchObject({ speed: true, oneHit: true });
    const all = state({ speed: true, health: true, oneHit: true, speedFactor: 3 });
    expect(superModeCommand('all', null, all)).toMatchObject({ speed: false, oneHit: false });
  });
});
