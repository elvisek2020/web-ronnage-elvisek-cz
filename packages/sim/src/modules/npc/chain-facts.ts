/**
 * R2.3: what people know about the chains of events (condition `event` of a dialogue). Listens by name, without a dependency on
 * the module `events`, like the walkers.
 */
import type { ChainFacts } from '@ronnage/shared';
import type { EventBus, SimContext } from '../../core';
import { npcStateOf } from './state';

export function subscribeChainFacts(bus: EventBus, { world }: SimContext): void {
  const change = (id: string, facts: Partial<ChainFacts>): void => {
    const { events } = npcStateOf(world);
    const next = { step: null, aftermath: null, ...events.get(id), ...facts };
    if (next.step === null && next.aftermath === null) events.delete(id);
    else events.set(id, next);
  };
  bus.on('events.phase_changed', ({ eventId, step, phase }) => {
    if (step === undefined) return;
    change(eventId, { step: phase === 'announced' || phase === 'running' ? step : null });
  });
  bus.on('events.aftermath_changed', ({ chainId, aftermath }) => change(chainId, { aftermath }));
}
