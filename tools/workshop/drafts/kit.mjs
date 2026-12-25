// Parts the caravan drafts share: boxes, wheels, crates, barrels, animals. One tile is 128 units.
import * as S from "../shapes.mjs";
export { S };

export const WOOD = "#7d5530", WOOD_LIGHT = "#a5753f", WOOD_DARK = "#4d3219", IRON = "#5b5f66", ROPE = "#b89a62";
export const BRASS = "#b8862f", BRASS_LIGHT = "#e3bd5c", SEA = "#1d8791", DEEP = "#0f4a58", FOAM = "#9fe6dc", GLASS = "#3fc3bd", PEARL = "#efe6da";
export const SAND = "#cda55e", SAND_DARK = "#96703a", GOLD = "#e0ab2f", EMBER = "#ee5a1c", FLAME = "#ffb32e", MAROON = "#7d1f1c", COAL = "#26201f";
export const SILVER = "#b7c0d8", NIGHT = "#2a2c66", VIOLET = "#6a4bb5", ICE = "#a6dcf6", SNOW = "#eef6fb", MOON = "#f1ecc4";

/** A box with hard edges, between two corners. `col`: one colour, or [top, front/back, sides]. */
export function box([x0, y0, z0], [x1, y1, z1], col) {
  const [top, front, side] = Array.isArray(col) ? col : [col, col, col], v = [], f = [];
  const quad = (a, b, c, d, paint) => { const n = v.length, k = S.colour(paint); v.push(a, b, c, d); f.push([n, n + 1, n + 2, k], [n, n + 2, n + 3, k]); };
  const [xa, xb, ya, yb, za, zb] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1), Math.min(z0, z1), Math.max(z0, z1)];
  quad([xa, ya, za], [xb, ya, za], [xb, ya, zb], [xa, ya, zb], top); quad([xa, yb, za], [xa, yb, zb], [xb, yb, zb], [xb, yb, za], side);
  quad([xa, ya, za], [xa, yb, za], [xb, yb, za], [xb, ya, za], front); quad([xa, ya, zb], [xb, ya, zb], [xb, yb, zb], [xa, yb, zb], front);
  quad([xa, ya, za], [xa, ya, zb], [xa, yb, zb], [xa, yb, za], side); quad([xb, ya, za], [xb, yb, za], [xb, yb, zb], [xb, ya, zb], side);
  const shape = { vertices: v, faces: f, alpha: f.map(() => 0) };
  let volume = 0; for (const [a, b, c] of f) { const [p, q, r] = [v[a], v[b], v[c]]; const m = [(xa + xb) / 2, (ya + yb) / 2, (za + zb) / 2]; const [d, e, g] = [p, q, r].map((n) => n.map((k, i) => k - m[i])); volume += d[0] * (e[1] * g[2] - e[2] * g[1]) - d[1] * (e[0] * g[2] - e[2] * g[0]) + d[2] * (e[0] * g[1] - e[1] * g[0]); }
  return volume < 0 ? S.flip(shape) : shape;
}
/** A closed ring of tube in the z-y plane. */
export function hoop(r, thick, col, { x = 0, y = 0, z = 0, points = 12, from = 0, to = 360 } = {}) {
  const n = Math.max(3, Math.round((points * (to - from)) / 360));
  return S.tube(Array.from({ length: n + 1 }, (_v, i) => { const a = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [x, y - Math.cos(a) * r, z - Math.sin(a) * r]; }), thick, col, 5, { caps: to - from < 360 });
}
export function wheel(r, x, z, { rim = WOOD_DARK, spoke = WOOD_LIGHT, hub = IRON, spokes = 6, thick = 4 } = {}) {
  const parts = [hoop(r - thick, thick, rim, { x, y: -r, z, points: 14 })];
  for (let i = 0; i < spokes; i++) { const a = (i / spokes) * Math.PI * 2; parts.push(S.tube([[x, -r, z], [x, -r - Math.cos(a) * (r - thick), z - Math.sin(a) * (r - thick)]], thick * 0.5, spoke, 4)); }
  parts.push(S.tube([[x - thick * 1.6, -r, z], [x + thick * 1.6, -r, z]], thick * 1.5, hub, 7));
  return S.join(parts);
}
export function crate(size, [x, y, z], { slat = WOOD_LIGHT, frame = WOOD, mark = null } = {}) {
  const h = size / 2, e = size * 0.09, o = [];
  o.push(box([x - h + e, y, z - h + e], [x + h - e, y - size + e * 0.6, z + h - e], slat));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.push(box([x + sx * h, y, z + sz * h], [x + sx * (h - e * 2), y - size, z + sz * (h - e * 2)], frame));
  for (const yy of [y, y - size + e * 2]) for (const s of [-1, 1]) { o.push(box([x - h, yy, z + s * h], [x + h, yy - e * 2, z + s * (h - e * 1.6)], frame)); o.push(box([x + s * h, yy, z - h], [x + s * (h - e * 1.6), yy - e * 2, z + h], frame)); }
  if (mark) for (const s of [-1, 1]) o.push(S.move(S.turn(S.gem([0, 0, 0], size * 0.17, size * 0.17, mark, 4), "y", 45), x + s * (h - e), y - size * 0.45, z), S.move(S.gem([0, 0, 0], size * 0.17, size * 0.17, mark, 4), x, y - size * 0.45, z + s * (h - e)));
  return S.join(o);
}
export function barrel(r, h, [x, y, z], col = WOOD_LIGHT, band = IRON, lid = WOOD) {
  return S.move(S.join(S.lathe([[0, r * 0.82], [-h * 0.25, r], [-h * 0.75, r], [-h, r * 0.82]], ({ col: c }) => (c % 2 ? col : WOOD), 9), S.lathe([[-h * 0.18, r * 0.99], [-h * 0.27, r * 1.05]], band, 9, { caps: false }), S.lathe([[-h * 0.73, r * 1.05], [-h * 0.82, r * 0.99]], band, 9, { caps: false }), S.lathe([[-h * 0.98, r * 0.78], [-h * 1.01, r * 0.74]], lid, 9)), x, y, z);
}
export const sack = (r, [x, y, z], col = "#b59b6d", tie = ROPE) => S.move(S.join(S.lathe([[0, r * 0.8], [-r * 0.5, r], [-r * 1.1, r * 0.8], [-r * 1.5, r * 0.32], [-r * 1.85, r * 0.5]], col, 7), S.lathe([[-r * 1.42, r * 0.38], [-r * 1.58, r * 0.38]], tie, 7)), x, y, z);
export const lantern = ([x, y, z], glow = FLAME, metal = IRON, k = 1) => S.move(S.scale(S.join(S.lathe([[0, 5], [-2, 5.4]], metal, 6), S.lathe([[-2, 3.6], [-7, 4.4], [-12, 3.4]], glow, 6), S.join([0, 90, 180, 270].map((a) => S.turn(S.tube([[0, -1, -4.8], [0, -13, -4.8]], 0.7, metal, 4), "y", a))), S.lathe([[-12, 5.6], [-17, 1.4], [-20, 1]], metal, 6)), k), x, y, z);
/** Rings of points across the body, for animals: along z. */
export const ringZ = (z, y, rx, ry, n = 9) => Array.from({ length: n }, (_v, i) => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * rx, y - Math.cos(a) * ry, z]; });
/** Four legs: [x, z, hip y, knee z shift]. */
export const legs = (list, r, col, hoof) => S.both(S.join(list.map(([x, z, top, bend]) => S.join(S.tube([[x, top, z], [x + 1, top * 0.55, z + bend], [x, -9, z]], [r * 1.6, r, r * 0.75], col, 6), S.lathe([[0, r * 1.15], [-9, r * 0.85]], hoof, 6) && S.move(S.lathe([[0, r * 1.15], [-9, r * 0.85]], hoof, 6), x, 0, z)))));
/** Cloth over hoops, along z: [z, half width, top height, sag]. */
export function canopy(stations, base, stripes, { points = 9 } = {}) {
  const ring = ([z, w, top], k) => Array.from({ length: points }, (_v, i) => { const a = Math.PI * (i / (points - 1)) - Math.PI / 2; return [Math.sin(a) * w * k, base - Math.cos(a) * (base - top) * k, z]; });
  const row = (list, k) => list.map((s) => ring(s, k));
  const outer = row(stations, 1), inner = row(stations, 0.95), out = [];
  for (let r = 0; r < stations.length - 1; r++) for (let i = 0; i < points - 1; i++) {
    const c = S.colour(stripes[r % stripes.length]), a = [outer[r][i], outer[r][i + 1], outer[r + 1][i + 1], outer[r + 1][i]], b = [inner[r][i], inner[r + 1][i], inner[r + 1][i + 1], inner[r][i + 1]];
    for (const q of [a, b]) out.push({ vertices: q.map((v) => [...v]), faces: [[0, 1, 2, c], [0, 2, 3, c]], alpha: [0, 0] }, { vertices: q.map((v) => [...v]), faces: [[0, 2, 1, c], [0, 3, 2, c]], alpha: [0, 0] });
  }
  return S.join(out);
}
