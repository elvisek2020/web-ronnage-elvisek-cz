/**
 * M6.2 (docs/milestones/M6.2.md §6.6): pure parts of the room's world adapter: sim travel codes →
 * protocol reasons and the `travel_rejected` shape; every protocol reason has an i18n key.
 */
import { TRAVEL_REJECT_REASONS } from '@ronnage/protocol';
import { TRAVEL_ERRORS } from '@ronnage/sim';
import { describe, expect, it } from 'vitest';
import { travelRejectedMessage, travelRejectReasonOf } from '../src/rooms/zone-world';

describe('zone world: travel_rejected', () => {
  it('maps every sim code: actor/payload/disabled/unknown codes → invalid, the rest 1:1', () => {
    const mapped = Object.values(TRAVEL_ERRORS).map((code) => [code, travelRejectReasonOf(code)]);
    expect(Object.fromEntries(mapped)).toEqual({
      invalid_actor: 'invalid',
      invalid_payload: 'invalid',
      disabled: 'invalid',
      unknown: 'unknown',
      dead: 'dead',
      sitting: 'sitting',
      busy: 'busy',
      in_combat: 'in_combat',
      cooldown: 'cooldown',
      not_at_waystone: 'not_at_waystone',
      not_discovered: 'not_discovered',
      same: 'same',
      not_at_portal: 'not_at_portal', // R2.4
      locked: 'locked',
    });
    expect(travelRejectReasonOf('not_implemented')).toBe('invalid');
    expect(travelRejectReasonOf('toString')).toBe('invalid');
  });

  it('adds seconds (ceil, at least 1) only to cooldown and echoes seq when given', () => {
    expect(travelRejectedMessage('cooldown', 7, 12_001)).toEqual({
      reason: 'cooldown',
      i18nKey: 'error.travel_cooldown',
      params: { seconds: 13 },
      seq: 7,
    });
    expect(travelRejectedMessage('cooldown', undefined, 0).params).toEqual({ seconds: 1 });
    expect(travelRejectedMessage('busy', undefined, 5000)).toEqual({
      reason: 'busy',
      i18nKey: TRAVEL_REJECT_REASONS.busy.i18nKey,
    });
    expect(travelRejectedMessage('invalid_payload', 0, 0)).toEqual({
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
      seq: 0,
    });
  });
});
