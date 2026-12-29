/** Check of content/visuals/figure.yaml (docs/modules/client-figure.md): every build belongs to a body somebody can have. */
import type { FigureVisuals } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export function checkFigure(
  { value, source }: Loaded<FigureVisuals>,
  bodies: ReadonlySet<string>,
): ContentIssue[] {
  return Object.keys(value.bodies)
    .filter((body) => !bodies.has(body))
    .map((body) => issueAt(source, ['bodies', body], `unknown body ${body}`));
}
