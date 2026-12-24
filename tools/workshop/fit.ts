// Fits a made shape to the body: every point takes the body part of the nearest point on a real item worn
// in the same place, so it moves with the player in every animation. The female fit follows from how the
// two bodies' versions of that item differ.
import { BuilderCache } from '../content-builders/cache.ts';
import { turn } from './shapes.mjs';

const box = (vertices: number[][]) => [0, 1, 2].map((k) => { const all = vertices.map((v) => v[k]); return [Math.min(...all), Math.max(...all)]; });
/** All points near `from`'s, by distance: the label most of the three nearest share. */
function labels(vertices: number[][], reference: any) {
  return vertices.map((v) => {
    const near = reference.vertices.map((r: number[], i: number) => [Math.hypot(r[0] - v[0], r[1] - v[1], r[2] - v[2]), reference.skins[i]]).filter((n: number[]) => n[1] >= 0).sort((a: number[], b: number[]) => a[0] - b[0]);
    return near[0][1];
  });
}
/** The male mesh moved and scaled from one reference's box to the other's. */
function reshape(vertices: number[][], from: any, to: any) {
  const a = box(from.vertices), b = box(to.vertices);
  return vertices.map((v) => v.map((n, k) => b[k][0] + ((n - a[k][0]) / Math.max(1, a[k][1] - a[k][0])) * (b[k][1] - b[k][0])));
}
/** { male, female }: ready to encode. `like`: the real item whose place it takes; `label`: one body part for all of it. */
export function fit(cache: BuilderCache, shape: any, { like, label = null, priority = 0 }: any) {
  const male = cache.describe('item', like, 'male').mesh, female = cache.describe('item', like, 'female').mesh;
  const make = (vertices: number[][], reference: any) => ({
    vertices: vertices.map((v) => v.map(Math.round)), faces: shape.faces, alpha: shape.alpha,
    skins: label === null ? labels(vertices, reference) : vertices.map(() => label), priorities: shape.faces.map(() => priority),
  });
  // One body part (a weapon in the hand) sits the same on both.
  return { male: make(shape.vertices, male), female: label === null ? make(reshape(shape.vertices, male, female), female) : make(shape.vertices, male) };
}

/** As it lies in a bag: centred, with its base on the ground. The icon's zoom makes it fill the square. */
export function lying(made: any, flat = false) {
  const shape = flat ? turn(made, 'z', 90) : made; // a blade on its side
  const [x, y, z] = box(shape.vertices);
  const vertices = shape.vertices.map((v: number[]) => [v[0] - (x[0] + x[1]) / 2, v[1] - y[1], v[2] - (z[0] + z[1]) / 2].map(Math.round));
  return { vertices, faces: shape.faces, alpha: shape.alpha };
}
