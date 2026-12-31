/**
 * A `flat` value of a shader comes from one corner of the triangle. WebGL takes the last one, Direct3D and Metal the first: on Windows the browser
 * therefore sends every such triangle (near plants, painted trees, stones, houses) through a geometry shader of its own, which integrated graphics
 * feel. All our flat values are the same at all three corners, so the first corner says the same and costs nothing.
 */
interface ProvokingVertex {
  readonly FIRST_VERTEX_CONVENTION_WEBGL: number;
  provokingVertexWEBGL(mode: number): void;
}

/** For a new context, and again when a lost one came back. */
export function flatFromFirstCorner(gl: Pick<WebGL2RenderingContext, 'getExtension'>): void {
  const corners = gl.getExtension('WEBGL_provoking_vertex') as ProvokingVertex | null;
  corners?.provokingVertexWEBGL(corners.FIRST_VERTEX_CONVENTION_WEBGL);
}
