/**
 * The answer of a character and the buttons it changes (R3, ADR 0093, docs/modules/branches.md): `ZoneAnswers` behind the host. Nobody asks
 * yet: `branch_choose` and `branch_learn` are refused by the simulation, and only staff may lend itself an answer (`rooms/zone-lent-answer.ts`).
 */
import { BRANCHES_COMMANDS } from '@ronnage/sim';
import type { StoredAnswer } from '../../characters/types';
import { defineServerFeature } from '../../rooms/host/room-host';
import { PROGRESS_SAVES } from '../../rooms/host/tokens';
import { ZoneAnswers } from './zone-answers';

export const answersFeature = defineServerFeature<StoredAnswer>({
  id: 'answers',
  // A candle is a change of the bag, a trial an encounter: what they say goes first. `bar` and `chest` keep their places in the chain.
  after: ['bar', 'chest', 'encounters'],
  commands: {
    branch_choose: BRANCHES_COMMANDS.choose,
    branch_learn: BRANCHES_COMMANDS.learn,
  },
  // It lies in the row of the character, which the join has read already; null = no answer yet.
  load: (_deps, { character: { answer, answerRank } }) =>
    Promise.resolve(answer === null ? null : { answer, rank: answerRank }),
  room(ctx) {
    const answers = new ZoneAnswers(ctx, ctx.use(PROGRESS_SAVES));
    return {
      subscribe: () => answers.subscribe(),
      stageJoin: (characterId, stored) => answers.stageJoin(characterId, stored),
      spawned: (characterId, entity) => answers.spawned(characterId, entity),
      joinState: (member) => answers.sendJoinState(member),
      ownerState: (member) => answers.sendDue(member),
      left: (_characterId, entity) => answers.left(entity),
      report: (report) => answers.report(report),
    };
  },
});
