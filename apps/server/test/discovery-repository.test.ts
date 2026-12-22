/**
 * M6.2 (ADR 0040): the in-memory DiscoveryRepository (default of room tests) against the shared
 * repository cases, plus its switchable failures.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createMemoryDiscoveryRepository } from '../src/persistence/memory-discoveries';
import { discoveryRepositoryCases } from './discovery-repository-cases';

describe('memory DiscoveryRepository', () => {
  discoveryRepositoryCases(() => ({
    repo: createMemoryDiscoveryRepository(),
    newCharacter: () => Promise.resolve(randomUUID()),
  }));

  it('fails loads and adds on demand', async () => {
    const repo = createMemoryDiscoveryRepository();
    repo.failLoads = true;
    repo.failAdds = true;
    await expect(repo.load(randomUUID(), 'zone.x')).rejects.toThrow();
    await expect(repo.add(randomUUID(), 'zone.x', [])).rejects.toThrow();
  });
});
