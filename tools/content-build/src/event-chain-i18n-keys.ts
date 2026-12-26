/**
 * i18n keys of the chains of events (docs/milestones/R2.md, part R2.3, lane „picture“): the banner of a step, the card of its
 * reward, a fire in the world, marks on the maps. Texts: content/i18n/cs.event-chain.yaml. Names and notices of a chain need no
 * line here, the content asks for them itself.
 */
export const EVENT_CHAIN_I18N_KEYS = [
  'ui.events.chain.announced',
  'ui.events.chain.douse',
  'ui.events.chain.hunt',
  'ui.events.chain.defend',
  'ui.events.chain.threat_near',
  'ui.events.chain.threat',
  'ui.events.chain.success',
  'ui.events.chain.failure',
  'ui.events.chain.reward',
  'ui.events.chain.reward_partial',
  'ui.events.chain.journal_partial',
  'ui.events.chain.fire',
  'ui.events.chain.dousing',
  'ui.events.chain.marker',
  'ui.events.chain.marker_fire',
  'ui.events.chain.legend',
] as const;
