import { readFileSync } from 'node:fs';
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

  it('has a path_search_nodes bucket at the M4.2 search cap (160000) and partial/detour results', async () => {
    metrics.pathSearchNodes.observe({ zone: 'z' }, 150_000);
    metrics.pathSearches.inc({ result: 'partial' });
    metrics.pathSearches.inc({ result: 'detour' });
    const body = await (await fetch(`${base}/metrics`)).text();
    expect(body).toContain('ronnage_path_search_nodes_bucket{le="100000",zone="z"} 0');
    expect(body).toContain('ronnage_path_search_nodes_bucket{le="160000",zone="z"} 1');
    expect(body).toContain('ronnage_path_searches_total{result="partial"} 1');
    expect(body).toContain('ronnage_path_searches_total{result="detour"} 1');
  });

  it('has the M4.5 running counters without labels', async () => {
    metrics.pathRetimes.inc();
    metrics.runLockouts.inc(2);
    const body = await (await fetch(`${base}/metrics`)).text();
    expect(body).toContain('ronnage_path_retimes_total 1');
    expect(body).toContain('ronnage_run_lockouts_total 2');
  });

  it('has the M4.8 resting counters by result and reason', async () => {
    metrics.sitRequests.inc({ result: 'ok' });
    metrics.sitRequests.inc({ result: 'in_combat' });
    metrics.standUps.inc({ reason: 'action' });
    const body = await (await fetch(`${base}/metrics`)).text();
    expect(body).toContain('ronnage_sit_requests_total{result="ok"} 1');
    expect(body).toContain('ronnage_sit_requests_total{result="in_combat"} 1');
    expect(body).toContain('ronnage_stand_ups_total{reason="action"} 1');
  });

  it('exposes the M6 dialogue and trade counters', async () => {
    metrics.npc.dialogues.inc({ npc: 'npc.test_trader' });
    metrics.npc.trades.inc({ shop: 'shop.test_goods', action: 'sell', result: 'ok' });
    metrics.npc.items.inc({ action: 'sell', type: 'material' }, 12);
    const body = await (await fetch(`${base}/metrics`)).text();
    expect(body).toContain('ronnage_npc_dialogues_total{npc="npc.test_trader"} 1');
    expect(body).toMatch(/ronnage_shop_trades_total\{[^}]*shop="shop.test_goods"[^}]*\} 1/);
    expect(body).toMatch(/ronnage_shop_items_total\{[^}]*type="material"[^}]*\} 12/);
  });

  it('exposes the M6.1 quest counters', async () => {
    metrics.quests.accepted.inc({ category: 'contract' });
    metrics.quests.completed.inc({ category: 'main' });
    metrics.quests.abandoned.inc({ category: 'side' });
    metrics.quests.rejected.inc({ action: 'turn_in', reason: 'bag_full' });
    metrics.quests.mainQuest.inc({ quest: 'quest.first_steps' });
    metrics.quests.xp.inc({ category: 'main' }, 40);
    metrics.quests.xpRepaid.inc();
    metrics.quests.storeErrors.inc({ op: 'save' });
    const body = await (await fetch(`${base}/metrics`)).text();
    for (const line of [
      'ronnage_quests_accepted_total{category="contract"} 1',
      'ronnage_quests_completed_total{category="main"} 1',
      'ronnage_quests_abandoned_total{category="side"} 1',
      'ronnage_quest_rejected_total{action="turn_in",reason="bag_full"} 1',
      'ronnage_main_quest_total{quest="quest.first_steps"} 1',
      'ronnage_quest_xp_total{category="main"} 40',
      'ronnage_quest_xp_repaid_total 1',
      'ronnage_quest_store_errors_total{op="save"} 1',
    ]) {
      expect(body).toContain(line);
    }
  });

  it('exposes the 11 P1.2 maintenance and telemetry metrics with bounded labels', async () => {
    // Names (docs/milestones/P1.2.md §7) exist even before anything was observed.
    const names = [
      'ronnage_maintenance_state',
      'ronnage_maintenance_notices_total',
      'ronnage_maintenance_drain_duration_ms',
      'ronnage_maintenance_polls_total',
      'ronnage_level_ups_by_band_total',
      'ronnage_player_deaths_total',
      'ronnage_newcomer_funnel_total',
      'ronnage_session_duration_seconds',
      'ronnage_players_by_area',
      'ronnage_telemetry_heat_samples_total',
      'ronnage_telemetry_heat_flushes_total',
    ];
    const registered = (await metrics.registry.getMetricsAsJSON()).map((metric) => metric.name);
    for (const name of names) expect(registered).toContain(name);

    metrics.maintenanceState.set(1);
    metrics.maintenanceNotices.inc({ kind: 'scheduled' });
    metrics.maintenanceDrainDuration.observe(1200);
    metrics.maintenancePolls.inc({ result: 'ok' });
    metrics.levelUpsByBand.inc({ band: '2-5' });
    metrics.playerDeaths.inc({ cause: 'mob' });
    metrics.newcomerFunnel.inc({ step: 'account_created' });
    metrics.sessionDuration.observe(400);
    metrics.playersByArea.set({ zone: 'zone.start', area: 'none' }, 3);
    metrics.telemetryHeatSamples.inc(3);
    metrics.telemetryHeatFlushes.inc({ result: 'ok' });
    metrics.housekeepingDeleted.inc({ kind: 'telemetry_heat' }, 4);
    metrics.zoneJoins.inc({ result: 'maintenance' });
    const body = await (await fetch(`${base}/metrics`)).text();
    for (const line of [
      'ronnage_maintenance_state 1',
      'ronnage_maintenance_notices_total{kind="scheduled"} 1',
      'ronnage_maintenance_drain_duration_ms_bucket{le="2500"} 1',
      'ronnage_maintenance_polls_total{result="ok"} 1',
      'ronnage_level_ups_by_band_total{band="2-5"} 1',
      'ronnage_player_deaths_total{cause="mob"} 1',
      'ronnage_newcomer_funnel_total{step="account_created"} 1',
      'ronnage_session_duration_seconds_bucket{le="600"} 1',
      'ronnage_players_by_area{zone="zone.start",area="none"} 3',
      'ronnage_telemetry_heat_samples_total 3',
      'ronnage_telemetry_heat_flushes_total{result="ok"} 1',
      'ronnage_housekeeping_deleted_total{kind="telemetry_heat"} 4',
      'ronnage_zone_joins_total{result="maintenance"} 1',
    ]) {
      expect(body).toContain(line);
    }
    // Pseudonymous: the new series only have the documented bounded label names.
    const newSeries = body
      .split('\n')
      .filter((line) => names.some((name) => line.startsWith(name)));
    const labelNames = new Set(
      newSeries.flatMap((line) => [...line.matchAll(/[{,](\w+)=/g)].map((match) => match[1])),
    );
    expect([...labelNames].sort()).toEqual([
      'area',
      'band',
      'cause',
      'kind',
      'le',
      'result',
      'step',
      'zone',
    ]);
  });

  it('the Grafana dashboard only queries registered metrics; P1.2 row is complete', async () => {
    const dashboard = JSON.parse(
      readFileSync(
        new URL('../../../ops/grafana/dashboards/ronnage-server.json', import.meta.url),
        'utf8',
      ),
    ) as {
      panels: {
        id: number;
        type: string;
        title: string;
        gridPos: { y: number };
        targets?: { expr: string }[];
      }[];
    };
    const ids = dashboard.panels.map((panel) => panel.id);
    expect(new Set(ids).size).toBe(ids.length);
    const registered = new Set(
      (await metrics.registry.getMetricsAsJSON()).map((metric) => metric.name),
    );
    const referenced = new Set(
      dashboard.panels.flatMap((panel) =>
        (panel.targets ?? []).flatMap((target) =>
          [...target.expr.matchAll(/ronnage_\w+/g)].map((match) =>
            match[0].replace(/_(bucket|count|sum)$/, ''),
          ),
        ),
      ),
    );
    for (const name of referenced) expect(registered, name).toContain(name);
    const rowIndex = dashboard.panels.findIndex(
      (panel) => panel.type === 'row' && panel.title === 'Údržba a telemetrie',
    );
    // M5.1: the "Události" row follows the P1.2 row (its 9 panels).
    const nextRow = dashboard.panels.findIndex(
      (panel, index) => index > rowIndex && panel.type === 'row',
    );
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    expect(nextRow - rowIndex).toBe(10);
    const row = dashboard.panels.slice(rowIndex + 1, nextRow);
    const exprs = row.flatMap((panel) => (panel.targets ?? []).map((target) => target.expr));
    for (const name of [
      'ronnage_maintenance_state',
      'ronnage_maintenance_notices_total',
      'ronnage_maintenance_drain_duration_ms_bucket',
      'ronnage_maintenance_polls_total',
      'ronnage_newcomer_funnel_total',
      'ronnage_level_ups_by_band_total',
      'ronnage_player_deaths_total',
      'ronnage_session_duration_seconds_bucket',
      'ronnage_players_by_area',
      'ronnage_telemetry_heat_samples_total',
      'ronnage_telemetry_heat_flushes_total',
    ]) {
      expect(
        exprs.some((expr) => expr.includes(name)),
        name,
      ).toBe(true);
    }
  });

  it('the Grafana dashboard has the complete M5.1 events row', () => {
    const dashboard = JSON.parse(
      readFileSync(
        new URL('../../../ops/grafana/dashboards/ronnage-server.json', import.meta.url),
        'utf8',
      ),
    ) as { panels: { type: string; title: string; targets?: { expr: string }[] }[] };
    const rowIndex = dashboard.panels.findIndex(
      (panel) => panel.type === 'row' && panel.title === 'Události',
    );
    // M6.2: the "Svět a cestování (M6.2)" row follows the events row (its 5 panels).
    const nextRow = dashboard.panels.findIndex(
      (panel, index) => index > rowIndex && panel.type === 'row',
    );
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    expect(nextRow - rowIndex).toBe(6);
    const exprs = dashboard.panels
      .slice(rowIndex + 1, nextRow)
      .flatMap((panel) => (panel.targets ?? []).map((target) => target.expr));
    for (const name of [
      'ronnage_xp_boost_factor',
      'ronnage_event_mobs_alive',
      'ronnage_events_started_total',
      'ronnage_events_ended_total',
      'ronnage_event_rewards_total',
      'ronnage_event_requests_total',
    ]) {
      expect(
        exprs.some((expr) => expr.includes(name)),
        name,
      ).toBe(true);
    }
  });

  it('the Grafana dashboard plots every M6.2 world metric in its own row', () => {
    const dashboard = JSON.parse(
      readFileSync(
        new URL('../../../ops/grafana/dashboards/ronnage-server.json', import.meta.url),
        'utf8',
      ),
    ) as { panels: { type: string; title: string; targets?: { expr: string }[] }[] };
    const rowIndex = dashboard.panels.findIndex(
      (panel) => panel.type === 'row' && panel.title === 'Svět a cestování (M6.2)',
    );
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    const exprs = dashboard.panels
      .slice(rowIndex + 1, rowIndex + 6)
      .flatMap((panel) => (panel.targets ?? []).map((target) => target.expr));
    for (const name of [
      'ronnage_discoveries_total',
      'ronnage_respawn_points_total',
      'ronnage_waystone_travels_total',
      'ronnage_waystone_rejects_total',
      'ronnage_discovery_write_failures_total',
      'ronnage_mobs_dormant',
      'ronnage_path_window_cells_bucket',
    ]) {
      expect(
        exprs.some((expr) => expr.includes(name)),
        name,
      ).toBe(true);
    }
  });

  it('the Grafana dashboard plots every M6 shop metric in its own row', () => {
    const dashboard = JSON.parse(
      readFileSync(
        new URL('../../../ops/grafana/dashboards/ronnage-server.json', import.meta.url),
        'utf8',
      ),
    ) as { panels: { id: number; type: string; title: string; targets?: { expr: string }[] }[] };
    const { panels } = dashboard;
    expect(new Set(panels.map((panel) => panel.id)).size).toBe(panels.length);
    const rowIndex = panels.findIndex(
      (panel) => panel.type === 'row' && panel.title === 'Obchod (M6)',
    );
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    const exprs = panels
      .slice(rowIndex + 1, rowIndex + 8)
      .flatMap((panel) => (panel.targets ?? []).map((target) => target.expr));
    for (const name of [
      'ronnage_currency_flow_total{direction="in"}',
      'ronnage_currency_flow_total{direction="out"}',
      'ronnage_shop_trades_total',
      'ronnage_shop_items_total',
      'ronnage_npc_dialogues_total',
      'ronnage_join_rejected_content_total',
      'ronnage_inventory_tx_total',
    ]) {
      expect(
        exprs.some((expr) => expr.includes(name)),
        name,
      ).toBe(true);
    }
  });

  it('the Grafana dashboard has the row „Úkoly (M6.1)“ over every quest metric', () => {
    const dashboard = JSON.parse(
      readFileSync(
        new URL('../../../ops/grafana/dashboards/ronnage-server.json', import.meta.url),
        'utf8',
      ),
    ) as { panels: { type: string; title: string; targets?: { expr: string }[] }[] };
    const { panels } = dashboard;
    const row = panels.findIndex((panel) => panel.type === 'row' && panel.title === 'Úkoly (M6.1)');
    expect(row).toBeGreaterThanOrEqual(0);
    const exprs = panels
      .slice(row + 1, row + 7)
      .flatMap((panel) => (panel.targets ?? []).map((target) => target.expr))
      .join('\n');
    for (const name of [
      'ronnage_quests_accepted_total',
      'ronnage_quests_completed_total',
      'ronnage_quests_abandoned_total',
      'ronnage_quest_rejected_total',
      'ronnage_main_quest_total',
      'ronnage_quest_xp_total',
      'ronnage_xp_awarded_total',
      'ronnage_quest_xp_repaid_total',
      'ronnage_quest_store_errors_total',
      'ronnage_inventory_tx_total{reason="quest_reward"}',
    ]) {
      expect(exprs, name).toContain(name);
    }
  });

  it('has the M7 skill, cast, effect and hotbar counters', async () => {
    metrics.skillUses.inc({ skill: 'skill.heavy_blow', result: 'ok' });
    metrics.skillUses.inc({ skill: 'unknown', result: 'unknown_skill' });
    metrics.mobSkillUses.inc({ skill: 'skill.weaver_web' });
    metrics.skillCasts.inc({ result: 'interrupted' });
    metrics.castInterrupts.inc({ reason: 'moved' });
    metrics.effectsApplied.inc({ kind: 'buff' });
    metrics.hotbarSets.inc({ result: 'not_class_skill' });
    const body = await (await fetch(`${base}/metrics`)).text();
    expect(body).toContain('ronnage_skill_uses_total{skill="skill.heavy_blow",result="ok"} 1');
    expect(body).toContain('ronnage_skill_uses_total{skill="unknown",result="unknown_skill"} 1');
    expect(body).toContain('ronnage_mob_skill_uses_total{skill="skill.weaver_web"} 1');
    expect(body).toContain('ronnage_skill_casts_total{result="interrupted"} 1');
    expect(body).toContain('ronnage_cast_interrupts_total{reason="moved"} 1');
    expect(body).toContain('ronnage_effects_applied_total{kind="buff"} 1');
    expect(body).toContain('ronnage_hotbar_sets_total{result="not_class_skill"} 1');
  });

  it('answers 404 for anything else', async () => {
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(404);
  });
});
