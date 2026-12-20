/**
 * Copyable module template (PRD §11). NOT registered in modules/registry.ts.
 * Copy the folder to modules/<id>/, rename ids (`_template.*` -> `<id>.*`), add the module to
 * modules/registry.ts, write docs/modules/<id>.md, adapt template.test.ts (scenario tests).
 * This index.ts is the module's only public surface for other modules; cross-module
 * communication goes through events (SimEvents augmentation in events.ts).
 */
import type { GameModule } from '../../core';
import './events';
import { pingCommand } from './commands';
import { PingCounter } from './components';
import { noopSystem } from './systems';

export { PingCounter } from './components';

export const templateModule: GameModule = {
  id: '_template',
  dependsOn: [],
  components: [PingCounter],
  commands: [pingCommand],
  systems: [noopSystem],
};
