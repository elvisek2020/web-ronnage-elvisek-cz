/** What the painters write into the `props` layer (split out of ./world in M6.4: ./decks reads it as well). */
import type { PropModel, PropStyle } from '@ronnage/content-schema';

/** A prop to write into the Tiled `props` layer (see ./index.ts `buildTiledMap`). */
export interface PropSpec {
  model: PropModel;
  x: number;
  z: number;
  /** Clockwise degrees as seen in Tiled. */
  rotationDeg?: number;
  scale?: number;
  width?: number;
  depth?: number;
  height?: number;
  /** Write as an axis-aligned rectangle (footprint) instead of a point. */
  rect?: boolean;
  /** `signpost` only: i18n key of the board text (string property `label_key`, M4.2). */
  labelKey?: string;
  /** M6.3: look of a styled town prop (`PROP_STYLES_OF`), string property `style`. */
  style?: PropStyle;
  /** M6.3: `town_house` only, int property `storeys`. */
  storeys?: number;
}
