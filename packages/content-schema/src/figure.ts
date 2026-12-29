/**
 * `content/visuals/figure.yaml` → `ContentBundle.visuals.figure`: the build of the two bodies (docs/modules/client-figure.md). The
 * files of bodies and clothes stay as they are; the client moves every point of them by these numbers when a file is loaded. Client only.
 */
import { z } from 'zod';
import { AppearanceId } from './appearance';

/** Points `[where, value]`, `where` rising; between them a smooth curve that never overshoots, outside of them the last value. */
export const FigureCurveSchema = z
  .array(z.tuple([z.number(), z.number()]))
  .min(2)
  .refine((points) => points.every(([at], i) => i === 0 || at > points[i - 1]![0]), {
    error: 'the first numbers must rise',
  });
export type FigureCurve = z.output<typeof FigureCurveSchema>;

const ShareCurve = FigureCurveSchema.refine(
  (points) => points.every(([, share]) => share > 0.4 && share < 1.6),
  { error: 'a share must stay between 0.4 and 1.6' },
);
/** Where something begins and where it is there completely (m). */
const Ramp = z
  .tuple([z.number(), z.number()])
  .refine(([from, to]) => from < to, { error: 'must rise' });

/** Metres in the rest pose of the files: feet at 0, arms straight out, y up, z ahead. */
export const BodyFigureSchema = z.strictObject({
  /** Height in the file → height drawn. Its ends must be the same height, or feet leave the ground and hair the head. */
  heights: FigureCurveSchema.refine(
    (points) => points.every(([, to], i) => i === 0 || to > points[i - 1]![1]),
    { error: 'the drawn heights must rise too' },
  ).refine((points) => [points[0]!, points.at(-1)!].every(([from, to]) => from === to), {
    error: 'the first and the last height must stay',
  }),
  /** By height: share of the width, share of the depth and the z the depth is measured from. */
  trunk: z.strictObject({
    width: ShareCurve,
    depth: ShareCurve,
    middle: FigureCurveSchema,
    /** Instead of these for the old clothes (townspeople), whose waist may be slim in the file already. Below the hips the same. */
    outfits: z.strictObject({ width: ShareCurve, depth: ShareCurve }).optional(),
  }),
  /** Each leg about its own line: `apart_m` = x of hip, knee and ankle, `line` = its z by height, `reach_m` = how thick a leg is taken to be. */
  legs: z.strictObject({
    apart_m: z.number().positive(),
    line: FigureCurveSchema,
    girth: ShareCurve,
    /** Instead of `girth` for trousers: slimmer where every coat covers them, so that a raised thigh stays inside of the skirt. */
    trousers: ShareCurve.optional(),
    reach_m: z.number().positive(),
  }),
  /** Each arm about its own line at this height and z; `girth` by the distance from the middle of the body. */
  arms: z.strictObject({
    height_m: z.number().positive(),
    z_m: z.number(),
    /** Where the trunk ends and the arm begins: distance from the middle, and height (sleeves hang down, skirts are wide). */
    from_m: Ramp,
    above_m: Ramp,
    girth: ShareCurve,
    reach_m: z.number().positive(),
  }),
});
export type BodyFigure = z.output<typeof BodyFigureSchema>;

export const FigureVisualsSchema = z.strictObject({
  /** Option of the slot `body` → its build. A body without an entry is drawn as its files are. */
  bodies: z.record(AppearanceId, BodyFigureSchema),
});
export type FigureVisuals = z.output<typeof FigureVisualsSchema>;
