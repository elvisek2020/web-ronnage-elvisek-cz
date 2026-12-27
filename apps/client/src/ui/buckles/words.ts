import type { Translate } from '../../i18n/translator';
import type { TooltipStat } from '../../inventory/tooltip-model';
import { metaLine } from '../ledger/text';

/** „Obrana +1 · Životy +4“, in the short words of `ui.buckles.stat`. */
export const bucklesText = (stats: readonly TooltipStat[], t: Translate): string =>
  metaLine(
    stats.map(
      ({ stat, value }) => `${t(`ui.buckles.stat.${stat}`)} ${t(value.i18nKey, value.params)}`,
    ),
  );
