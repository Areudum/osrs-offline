// Shapes for items made from nothing: every function returns { vertices: [[x, y, z]], faces: [[a, b, c, colour]], alpha: [0..255 | per face] }.
// Space is the game's: y points down (up is negative), the player looks towards -z, and one tile is 128 units.
// Colours are "#rrggbb"; a colour may also be a function ({ row, col, rows, cols }) => "#rrggbb".

/** "#rrggbb" to the game's 16-bit colour: 6 bits hue, 3 saturation, 7 lightness. */
export function colour(hex) {
  if (typeof hex === "number") return hex;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  return (Math.min(63, Math.floor(h * 64)) << 10) | (Math.min(7, Math.round(s * 7)) << 7) | Math.max(2, Math.min(126, Math.round(l * 127)));
}
const empty = () => ({ vertices: [], faces: [], alpha: [] });
const paint = (c, at) => colour(typeof c === "function" ? c(at) : c);

/** Several shapes as one. */
export function join(...shapes) {
  const out = empty();
  for (const shape of shapes.flat(Infinity).filter(Boolean)) {
    const base = out.vertices.length;
    out.vertices.push(...shape.vertices.map((v) => [...v]));
    out.faces.push(...shape.faces.map(([a, b, c, col]) => [a + base, b + base, c + base, col]));
    out.alpha.push(...shape.faces.map((_face, i) => shape.alpha?.[i] ?? 0));
  }
  return out;
}
/** Every point through a function. A mirroring one keeps its outside out. */
export function map(shape, change) {
  return { ...shape, vertices: shape.vertices.map((v) => change([...v])), faces: shape.faces.map((f) => [...f]), alpha: [...(shape.alpha ?? [])] };
}
export const move = (shape, x = 0, y = 0, z = 0) => map(shape, (v) => [v[0] + x, v[1] + y, v[2] + z]);
export const scale = (shape, x, y = x, z = x) => { const out = map(shape, (v) => [v[0] * x, v[1] * y, v[2] * z]); return x * y * z < 0 ? flip(out) : out; };
export const flip = (shape) => ({ ...shape, faces: shape.faces.map(([a, b, c, col]) => [a, c, b, col]) });
export const mirror = (shape) => scale(shape, -1, 1, 1);
/** The shape and its mirror image across the body. */
export const both = (shape) => join(shape, mirror(shape));
/** Turns about an axis, in degrees, around a point. */
export function turn(shape, axis, degrees, [px, py, pz] = [0, 0, 0]) {
  const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return map(shape, ([x, y, z]) => {
    x -= px; y -= py; z -= pz;
    const [i, j, k] = axis === "x" ? [x, y * c - z * s, y * s + z * c] : axis === "y" ? [x * c + z * s, y, -x * s + z * c] : [x * c - y * s, x * s + y * c, z];
    return [i + px, j + py, k + pz];
  });
}
/** See-through, 0 (solid) to 255. */
export const glass = (shape, alpha) => ({ ...shape, alpha: shape.faces.map(() => alpha) });

/** Shapes get their outside out, whichever way their rings run. */
function outward(shape) {
  let volume = 0;
  // From the middle, so shells open at both ends count too.
  const mid = [0, 1, 2].map((k) => shape.vertices.reduce((sum, v) => sum + v[k], 0) / shape.vertices.length);
  for (const [a, b, c] of shape.faces) {
    const [p, q, r] = [a, b, c].map((i) => shape.vertices[i].map((n, k) => n - mid[k]));
    volume += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
  }
  return volume < 0 ? flip(shape) : shape;
}

/**
 * Skin over rings of points: [[[x, y, z], ...], ...], each with as many points. `caps` closes the ends,
 * `facet` keeps every row's edges hard (rows don't share points).
 */
export function loft(rings, col, { caps = true, facet = false } = {}) {
  const out = empty(), rows = rings.length - 1, cols = rings[0].length;
  const at = facet
    ? (row, side, i) => (row * 2 + side) * cols + (i % cols)
    : (row, side, i) => (row + side) * cols + (i % cols);
  if (facet) for (let r = 0; r < rows; r++) out.vertices.push(...rings[r].map((v) => [...v]), ...rings[r + 1].map((v) => [...v]));
  else out.vertices.push(...rings.flat().map((v) => [...v]));
  for (let row = 0; row < rows; row++) for (let i = 0; i < cols; i++) {
    const c = paint(col, { row, col: i, rows, cols });
    out.faces.push([at(row, 0, i), at(row, 0, i + 1), at(row, 1, i + 1), c], [at(row, 0, i), at(row, 1, i + 1), at(row, 1, i), c]);
  }
  if (caps) for (const [ring, row, turned] of [[rings[0], 0, true], [rings.at(-1), rows - 1, false]]) {
    const base = out.vertices.length, c = paint(col, { row, col: 0, rows, cols });
    out.vertices.push(...ring.map((v) => [...v]), [0, 1, 2].map((k) => ring.reduce((sum, v) => sum + v[k], 0) / cols));
    for (let i = 0; i < cols; i++) out.faces.push(turned ? [base + ((i + 1) % cols), base + i, base + cols, c] : [base + i, base + ((i + 1) % cols), base + cols, c]);
  }
  return clean(outward(out));
}
/** Drops faces with no area (rings that end in a point). */
function clean(shape) {
  const keep = shape.faces.map(([a, b, c]) => {
    const [p, q, r] = [a, b, c].map((i) => shape.vertices[i]), u = q.map((n, i) => n - p[i]), v = r.map((n, i) => n - p[i]);
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 1e-6;
  });
  return { vertices: shape.vertices, faces: shape.faces.filter((_f, i) => keep[i]), alpha: shape.faces.filter((_f, i) => keep[i]).map(() => 0) };
}
/** An oval ring round an upright axis; `shape(angle)` may push the radius in and out. Angle 0 is the front. */
export function oval(y, rx, rz, points = 10, { x = 0, z = 0, bend = () => 1, lift = () => 0 } = {}) {
  return Array.from({ length: points }, (_v, i) => {
    const a = (i / points) * Math.PI * 2, r = bend(a);
    return [x + Math.sin(a) * rx * r, y + lift(a), z - Math.cos(a) * rz * r];
  });
}
/** Turned on a lathe: [[y, radius], ...] round the upright axis. */
export const lathe = (profile, col, points = 8, options = {}) => loft(profile.map(([y, r]) => oval(y, Math.max(r, 0.01), Math.max(r, 0.01), points)), col, options);
/** A round bar along points; `radius` is one number or one per point. */
export function tube(path, radius, col, points = 6, options = {}) {
  const rings = path.map((p, i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], d = unit(b.map((n, k) => n - a[k]));
    const side = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), up = cross(side, d);
    const r = Array.isArray(radius) ? radius[i] : radius;
    return Array.from({ length: points }, (_v, j) => { const t = (j / points) * Math.PI * 2; return [0, 1, 2].map((k) => p[k] + (side[k] * Math.cos(t) + up[k] * Math.sin(t)) * r); });
  });
  return loft(rings, col, options);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((k) => k / n); };
/** A flat outline [[a, b], ...] given thickness and a raised middle: blades, plates, fins. In the z-y plane, x is its thickness. */
export function plate(outline, thickness, col, { middle = null, edge = 0.15, rim = null } = {}) {
  const centre = middle ?? [0, 1].map((k) => outline.reduce((sum, p) => sum + p[k], 0) / outline.length);
  const out = empty(), n = outline.length;
  for (const side of [1, -1]) {
    const base = out.vertices.length;
    out.vertices.push(...outline.map(([z, y]) => [side * thickness * edge, y, z]), [side * thickness, centre[1], centre[0]]);
    for (let i = 0; i < n; i++) out.faces.push(side > 0 ? [base + i, base + ((i + 1) % n), base + n, paint(col, { row: 0, col: i, rows: 1, cols: n })] : [base + ((i + 1) % n), base + i, base + n, paint(col, { row: 1, col: i, rows: 1, cols: n })]);
  }
  const second = n + 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, c = paint(rim ?? col, { row: 2, col: i, rows: 1, cols: n });
    out.faces.push([i, second + i, second + j, c], [i, second + j, j, c]);
  }
  return clean(outward(out));
}
/**
 * A blade along a curve: stations [{ at: [z, y], edge: [z, y], thick }] from grip to tip. `at` is its spine,
 * `edge` its cutting side. Colours: the flat by the spine, the ground bevel and the spine itself.
 */
export function blade(stations, { flat, bevel, spine, ridge = 0.45 }) {
  const rings = stations.map(({ at, edge, thick }) => {
    const mid = at.map((n, i) => n + (edge[i] - n) * ridge);
    return [[thick * 0.5, at[1], at[0]], [thick, mid[1], mid[0]], [0, edge[1], edge[0]], [-thick, mid[1], mid[0]], [-thick * 0.5, at[1], at[0]]];
  });
  return loft(rings, ({ row, rows, col }) => paint([flat, bevel, bevel, flat, spine][col], { row, rows, col }), { facet: false });
}
/** A loose cut gem: a stretched double pyramid. */
export function gem([x, y, z], r, h, col, points = 5) {
  return loft([oval(y - h, 0.01, 0.01, points, { x, z }), oval(y, r, r, points, { x, z }), oval(y + h * 0.7, 0.01, 0.01, points, { x, z })], col, { facet: true, caps: false });
}
