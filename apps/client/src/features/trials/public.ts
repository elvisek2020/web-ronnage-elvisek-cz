import { serviceToken } from '@ronnage/shared';
import type { TrialTips } from '../../ui/trials/banner';

/** HN, PV1: what the banner of the own fight needs beyond the state: whether its rule is still said, and what happened a moment ago. */
export const TRIALS = serviceToken<{ tips(nowMs: number): TrialTips }>('trials.now');
