import { describe, expect, it } from 'vitest';
import { CLIENT_MESSAGE_RATE_LIMITS, CLIENT_MESSAGE_TYPES, type ServerMessageType } from './index';

/**
 * Golden lists of M4.20 (docs/milestones/M4.20.md §3): who adds, renames or drops a message changes a file in
 * `__golden__` and says so in the commit. Sorted, because the order means nothing on the wire and two areas that add
 * a message at the same time then merge by themselves. Write anew: `pnpm vitest run --project protocol -u`.
 */

/** S→C messages exist only as types: this record makes the compiler name a missing or a superfluous one. */
const SERVER_MESSAGES: Record<ServerMessageType, true> = {
  auto_attack: true,
  blinked: true,
  block_list: true,
  branch_rejected: true,
  branch_state: true,
  buckle_rejected: true,
  buckles: true,
  cast: true,
  cast_end: true,
  chat_message: true,
  chat_rejected: true,
  chat_status: true,
  chest_delta: true,
  chest_open: true,
  chest_rejected: true,
  combat_events: true,
  combat_rejected: true,
  companion_body: true,
  companion_brought: true,
  companion_food: true,
  companion_pebble: true,
  companion_rejected: true,
  companion_state: true,
  cooldowns: true,
  died: true,
  discoveries: true,
  discovery_found: true,
  effects: true,
  encounter_fighters: true,
  encounter_rejected: true,
  encounter_state: true,
  error: true,
  event_aftermath: true,
  event_progress: true,
  event_reward: true,
  event_state: true,
  find_found: true,
  finds: true,
  gm_announcements: true,
  gm_bots: true,
  gm_bots_reports: true,
  gm_bug_report: true,
  gm_bug_reports: true,
  gm_guests: true,
  gm_maintenance_history: true,
  gm_map: true,
  gm_player: true,
  gm_result: true,
  gm_who: true,
  ground_mark: true,
  ground_mark_end: true,
  hazard_state: true,
  hotbar: true,
  hotbar_rejected: true,
  inventory: true,
  inventory_delta: true,
  inventory_rejected: true,
  lamps: true,
  level_up: true,
  loot_rejected: true,
  move_rejected: true,
  npc_closed: true,
  npc_dialogue: true,
  npc_rejected: true,
  party_called: true,
  party_invited: true,
  party_list: true,
  party_loot: true,
  party_rejected: true,
  party_state: true,
  path: true,
  progress: true,
  quest_completed: true,
  quest_log: true,
  quest_rejected: true,
  quest_update: true,
  quest_use_state: true,
  rare_sighting: true,
  route_ended: true,
  run_state: true,
  self: true,
  server_notice: true,
  server_perf: true,
  shield_state: true,
  shop_buyback_list: true,
  shop_open: true,
  shop_rejected: true,
  sit_rejected: true,
  sit_state: true,
  skill_approach: true,
  skill_rejected: true,
  skills: true,
  social_result: true,
  stats: true,
  steer_ack: true,
  super_state: true,
  system_msg: true,
  tide_carry: true,
  travel_rejected: true,
  travel_state: true,
  vitals: true,
  walker_state: true,
  walkers: true,
  welcome: true,
  xp_gain: true,
};

const lines = (rows: readonly string[]): string => `${[...rows].sort().join('\n')}\n`;

describe('golden lists: messages', () => {
  it('client → server: names and limits per second', async () => {
    await expect(
      lines(CLIENT_MESSAGE_TYPES.map((type) => `${type} ${CLIENT_MESSAGE_RATE_LIMITS[type]}/s`)),
    ).toMatchFileSnapshot('./__golden__/client-messages.txt');
  });

  it('server → client: names', async () => {
    await expect(lines(Object.keys(SERVER_MESSAGES))).toMatchFileSnapshot(
      './__golden__/server-messages.txt',
    );
  });
});
