import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMetrics, createMetricsServer } from '../src/metrics';

const metrics = createMetrics();
const server = createMetricsServer(metrics.registry);
let base = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
});

describe('metrics listener', () => {
  it('serves Prometheus text on GET /metrics', async () => {
    metrics.tickDuration.observe({ zone: 'z' }, 3);
    metrics.ccu.set(2);
    metrics.aiTickDuration.observe({ zone: 'z' }, 0.2);
    metrics.mobsAlive.set({ zone: 'z' }, 19);
    metrics.combatEvents.inc({ kind: 'hit' });
    metrics.deaths.inc({ kind: 'mob' });
    metrics.combatRejected.inc({ reason: 'not_found' });
    metrics.xpAwarded.inc(40);
    metrics.levelUps.inc();
    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    const body = await res.text();
    for (const name of [
      'ronnage_tick_duration_ms_bucket',
      'ronnage_ccu 2',
      'ronnage_msgs_in_total',
      'ronnage_bytes_out_total',
      'ronnage_entities_per_zone',
      'ronnage_ai_tick_duration_ms_bucket',
      'ronnage_mobs_alive',
      'ronnage_combat_events_total',
      'ronnage_deaths_total',
      'ronnage_combat_rejected_total',
      'ronnage_xp_awarded_total 40',
      'ronnage_level_ups_total 1',
    ]) {
      expect(body).toContain(name);
    }
  });

  it('answers 404 for anything else', async () => {
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(404);
  });
});
