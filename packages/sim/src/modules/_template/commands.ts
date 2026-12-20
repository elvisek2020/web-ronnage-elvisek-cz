import type { CommandHandler } from '../../core';
import { PingCounter } from './components';

export const pingCommand: CommandHandler<Record<string, never>> = {
  type: '_template.ping',
  handle(command, { world, bus }) {
    if (command.actor === null || !world.exists(command.actor)) {
      return { ok: false, reason: 'invalid_actor' };
    }
    const counter = world.get(command.actor, PingCounter) ?? { count: 0 };
    counter.count += 1;
    world.add(command.actor, PingCounter, counter);
    bus.emit('_template.pinged', { entity: command.actor, count: counter.count });
    return { ok: true };
  },
};
