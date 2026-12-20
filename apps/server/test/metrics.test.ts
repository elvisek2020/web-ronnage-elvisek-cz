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
    ]) {
      expect(body).toContain(name);
    }
  });

  it('answers 404 for anything else', async () => {
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(404);
  });
});
