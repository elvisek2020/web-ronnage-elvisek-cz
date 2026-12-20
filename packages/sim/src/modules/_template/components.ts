import { defineComponent } from '../../core';

export interface PingCounter {
  count: number;
}

export const PingCounter = defineComponent<PingCounter>('_template.ping_counter');
