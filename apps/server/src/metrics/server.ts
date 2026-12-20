import { createServer, type Server } from 'node:http';
import type { Registry } from '@prometheus-io/client';

/**
 * Internal-only HTTP listener serving `GET /metrics`. It runs on its own port so the public
 * entrypoint (nginx proxying `/ws/` to the game port) can never expose it.
 */
export function createMetricsServer(registry: Registry): Server {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    registry.metrics().then(
      (body) => res.writeHead(200, { 'Content-Type': registry.contentType }).end(body),
      () => res.writeHead(500).end(),
    );
  });
}
