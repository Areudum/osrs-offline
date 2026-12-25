// What the yard's scenery is made of, on top of the caravans' kit: stonework, cloth, flags, flames,
// roofs and the three kingdoms' colours. One tile is 128 units, y points down, -z is south.
import { S, box, hoop } from "../trade/kit.mjs";
import * as K from "../trade/kit.mjs";
export { S, K, box, hoop };

export const STONE = "#a3947a", STONE_LIGHT = "#bdae90", STONE_DARK = "#7b6f5c", MORTAR = "#5f5647", PAVE = "#9a917f", PAVE_LIGHT = "#aea48f", PAVE_DARK = "#7f7768";
export const ROOF = "#7a3329", ROOF_LIGHT = "#94443a", TIMBER = "#5f4126", TIMBER_LIGHT = "#83592f";
/** The kingdoms: a light and a dark side for facets, a trim and a glow. */
export const REALM = {
  tide: { light: "#2f9aa0", dark: "#17626e", trim: K.PEARL, glow: K.FOAM },
  sun: { light: "#d2762a", dark: "#8c2f1f", trim: K.GOLD, glow: K.FLAME },
  moon: { light: "#6f63b8", dark: "#38357a", trim: K.SILVER, glow: K.ICE },
};

/** Numbers that look random and are the same every build. */
export function dice(seed) {
  let n = seed * 2654435761 >>> 0;
  const next = () => { n = (Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return (n >>> 8) / 16777216; };
  return Object.assign(next, { pick: (list) => list[Math.floor(next() * list.length)], between: (a, b) => a + (b - a) * next() });
}
export const at = (shape, x = 0, y = 0, z = 0, deg = 0) => S.move(deg ? S.turn(shape, "y", deg) : shape, x, y, z);
/** Copies round the upright axis, at these degrees. */
export const round = (shape, degrees) => S.join(degrees.map((a) => S.turn(shape, "y", a)));
/** A flat patch between corners, seen from the side it's anticlockwise on; `two` shows it from both. */
export function sheet(points, col, two = false) {
  const c = S.colour(col), n = points.length, fan = Array.from({ length: n - 2 }, (_v, i) => [0, i + 1, i + 2, c]);
  const one = { vertices: points.map((p) => [...p]), faces: fan, alpha: fan.map(() => 0) };
  return two ? S.join(one, { ...one, faces: fan.map(([a, b, d, k]) => [a, d, b, k]) }) : one;
}
/** The patch turned so that it's seen from where `way` points. */
export function facing(points, way, col) {
  const [p, q, r] = points, u = q.map((n, k) => n - p[k]), v = r.map((n, k) => n - p[k]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return sheet(n[0] * way[0] + n[1] * way[1] + n[2] * way[2] < 0 ? [...points].reverse() : points, col);
}
/** A flat patch on the ground, from [x, z] corners. */
export const ground = (points, y, col) => facing(points.map(([x, z]) => [x, y, z]), [0, -1, 0], col);
/** An outline [[x, z], ...] stood up from y0 to y1, open underneath. */
export function block(points, y0, y1, top, side = top) {
  const cx = points.reduce((n, p) => n + p[0], 0) / points.length, cz = points.reduce((n, p) => n + p[1], 0) / points.length;
  return S.join(points.map(([x, z], i) => { const [p, q] = points[(i + 1) % points.length]; return facing([[x, y0, z], [p, y0, q], [p, y1, q], [x, y1, z]], [(x + p) / 2 - cx, 0, (z + q) / 2 - cz], typeof side === "function" ? side(i) : side); }), ground(points, y1, top));
}
export const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
/** A wall's face with some of its stones standing out. `face`: (along, up) to a point, both from the wall's near corner. */
export function courses(length, height, face, { seed = 1, row = 30, stone = 52, some = 0.42, cols = [STONE_LIGHT, STONE_DARK, "#94866d"], from = 0 } = {}) {
  const d = dice(seed), out = [];
  for (let up = from, r = 0; up + row <= height; up += row, r++) for (let x = r % 2 ? -stone / 2 : 0; x < length; x += stone) {
    const a = Math.max(2, x + 2), b = Math.min(length - 2, x + stone - 2);
    if (b - a < 14 || d() > some) continue;
    out.push(sheet([face(a, up + 2), face(b, up + 2), face(b, up + row - 2), face(a, up + row - 2)], d.pick(cols)));
  }
  return S.join(out);
}
/** A stone block between two corners with worked stones on its four sides. */
export function masonry([x0, y0, z0], [x1, y1, z1], { seed = 1, base = STONE, cap = null, ...how } = {}) {
  const h = y0 - y1, w = x1 - x0, l = z1 - z0, e = 1.6;
  return S.join(box([x0, y0, z0], [x1, y1, z1], base),
    courses(w, h, (a, u) => [x0 + a, y0 - u, z0 - e], { seed, ...how }), courses(w, h, (a, u) => [x1 - a, y0 - u, z1 + e], { seed: seed + 1, ...how }),
    courses(l, h, (a, u) => [x1 + e, y0 - u, z0 + a], { seed: seed + 2, ...how }), courses(l, h, (a, u) => [x0 - e, y0 - u, z1 - a], { seed: seed + 3, ...how }),
    cap && box([x0 - 6, y1, z0 - 6], [x1 + 6, y1 - 10, z1 + 6], cap));
}
/** Teeth along a wall's top. */
export const battlements = ([x0, y, z0], [x1, z1], { tooth = 26, gap = 20, high = 26, col = STONE_LIGHT } = {}) => {
  const along = x1 - x0 >= z1 - z0, length = along ? x1 - x0 : z1 - z0, n = Math.max(2, Math.round((length + gap) / (tooth + gap))), step = (length - tooth) / (n - 1);
  return S.join(Array.from({ length: n }, (_v, i) => (along ? box([x0 + i * step, y, z0], [x0 + i * step + tooth, y - high, z1], col) : box([x0, y, z0 + i * step], [x1, y - high, z0 + i * step + tooth], col))));
};
/** A tiled roof over a square or many-sided plan: [[y, radius], ...] from the eaves up. `points` 4 stands square to the walls. */
export function spire(profile, points = 8, cols = [ROOF, ROOF_LIGHT], { x = 0, z = 0 } = {}) {
  const shift = Math.PI / points, ring = ([y, r]) => Array.from({ length: points }, (_v, i) => { const a = shift + (i / points) * Math.PI * 2; return [x + Math.sin(a) * r, y, z + Math.cos(a) * r]; });
  return S.loft(profile.map(ring), ({ row, col }) => cols[(row + col) % cols.length], { facet: true });
}
/** A gabled roof along x: [half length, half depth, eaves y, ridge y]. */
export function gable(l, d, y0, y1, cols = [ROOF, ROOF_LIGHT], { rows = 4, end = TIMBER_LIGHT } = {}) {
  const out = [];
  for (const s of [-1, 1]) for (let r = 0; r < rows; r++) {
    const a = r / rows, b = (r + 1) / rows, p = (k, drop) => [y0 + (y1 - y0) * k + drop, s * d * (1 - k)];
    const [ya, za] = p(a, 0), [yb, zb] = p(b, 5), n = 5;
    for (let i = 0; i < n; i++) { const x = -l + (2 * l * i) / n, q = [[x, ya, za], [x + (2 * l) / n, ya, za], [x + (2 * l) / n, yb, zb], [x, yb, zb]]; out.push(sheet(s < 0 ? q : q.reverse(), cols[(i + r) % cols.length])); }
  }
  for (const s of [-1, 1]) { const t = [[s * (l - 8), y0, -d + 6], [s * (l - 8), y0, d - 6], [s * (l - 8), y1 + 8, 0]]; out.push(sheet(s > 0 ? t : t.reverse(), end)); }
  return S.join(out, S.tube([[-l - 2, y1 + 3, 0], [l + 2, y1 + 3, 0]], 6, TIMBER, 5));
}
/** A rope that hangs between two points; `sag` is how far. */
export const line = (a, b, sag, n = 6) => Array.from({ length: n + 1 }, (_v, i) => { const t = i / n; return [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t + (k === 1 ? sag * 4 * t * (1 - t) : 0)); });
/** A string of pennants and little lamps. */
export function bunting(a, b, sag, cols, { n = 10, size = 15, lamps = 3, glow = [K.FLAME], rope = K.ROPE } = {}) {
  const path = line(a, b, sag, n), side = [b[0] - a[0], b[2] - a[2]].map((v) => v / (Math.hypot(b[0] - a[0], b[2] - a[2]) || 1)), out = [S.tube(path, 1.2, rope, 3, { caps: false })];
  for (let i = 0; i < n; i++) {
    const m = [0, 1, 2].map((k) => (path[i][k] + path[i + 1][k]) / 2);
    if (lamps && i % lamps === 1) out.push(S.move(S.lathe([[0, 2.4], [8, 6], [15, 5], [20, 1]], [K.IRON, ...glow][1 + (i % glow.length)], 5), m[0], m[1] + 3, m[2]), S.move(S.lathe([[-2, 4], [4, 3.4]], K.IRON, 5), m[0], m[1] + 1, m[2]));
    else out.push(sheet([[m[0] - side[0] * size * 0.55, m[1], m[2] - side[1] * size * 0.55], [m[0] + side[0] * size * 0.55, m[1], m[2] + side[1] * size * 0.55], [m[0], m[1] + size * 1.35, m[2]]], cols[i % cols.length], true));
  }
  return S.join(out);
}
/** A kingdom's sign, about 40 across, flat against -z. */
export function sign(realm, k = 1) {
  const { trim, glow } = REALM[realm], flat = (outline, col, z = 0) => sheet(outline.map(([x, y]) => [x * k, y * k, z]), col), disc = (r, col, z = 0, n = 10, [x, y] = [0, 0]) => flat(Array.from({ length: n }, (_v, i) => [x + Math.sin((i / n) * 6.283) * r, y - Math.cos((i / n) * 6.283) * r]).reverse(), col, z);
  if (realm === "sun") return S.join(disc(11, trim, -1.5), disc(6.5, K.EMBER, -2.5), Array.from({ length: 8 }, (_v, i) => S.turn(flat([[4, -13], [-4, -13], [0, -21]].reverse(), i % 2 ? K.EMBER : trim, -1), "z", i * 45)));
  if (realm === "moon") return S.join(disc(17, trim, -1, 12), disc(14, REALM.moon.dark, -2, 12, [6, -4]), [[8, -4, 5], [1, 8, 3]].map(([x, y, r]) => flat([[x, y - r * 1.6], [x - r * 0.7, y], [x, y + r * 1.6], [x + r * 0.7, y]], glow, -3)));
  return S.join(Array.from({ length: 5 }, (_v, i) => S.turn(flat([[-2, 10], [2, 10], [5.5, -14], [0, -18], [-5.5, -14]], i % 2 ? glow : trim, -1 - (i % 2) * 0.6), "z", (i - 2) * 27, [0, 10 * k, 0])), disc(5, trim, -3, 7, [0, 9]));
}
/** A hanging banner, its top edge at 0, its face to -z. */
export function banner(realm, w = 64, h = 130, { bar = true, both = true } = {}) {
  const { light, dark, trim } = REALM[realm], half = w / 2, k = w / 62, bow = (y) => Math.sin((y / h) * 5) * 4;
  const rows = 4, strip = (x0, x1, col, z = 0) => S.join(Array.from({ length: rows }, (_v, i) => { const a = (h * i) / rows, b = (h * (i + 1)) / rows; return sheet([[x0, a, bow(a) - z], [x1, a, bow(a) - z], [x1, b, bow(b) - z], [x0, b, bow(b) - z]].reverse(), col, both); }));
  const tails = [-1, 0, 1].map((i) => sheet([[i * half * 0.66 - half * 0.33, h, bow(h)], [i * half * 0.66 + half * 0.33, h, bow(h)], [i * half * 0.66, h + w * 0.24, bow(h)]], i ? dark : trim, true));
  return S.join(strip(-half, -half * 0.8, trim), strip(-half * 0.8, half * 0.8, dark), strip(half * 0.8, half, trim), strip(-half * 0.42, half * 0.42, light, 0.8), S.move(sign(realm, k), 0, h * 0.42, -3), both && S.move(S.turn(sign(realm, k), "y", 180), 0, h * 0.42, 3), tails, bar && S.tube([[-half - 8, -2, 0], [half + 8, -2, 0]], 3, K.BRASS, 5));
}
/** A flame, `k` 1 is about 40 high: a clear orange outside round a bright core. */
export const flame = (k = 1, cols = [K.EMBER, K.FLAME, "#fff0b0"]) => S.scale(S.join(S.glass(S.loft([S.oval(0, 6, 6, 5), S.oval(-9, 10, 10, 5), S.oval(-22, 6, 6, 5, { x: 2 }), S.oval(-42, 0.4, 0.4, 5, { x: -2 })], cols[0], { facet: true }), 140), S.loft([S.oval(0, 4, 4, 5), S.oval(-7, 7, 7, 5), S.oval(-17, 3.4, 3.4, 5, { x: 1 }), S.oval(-30, 0.3, 0.3, 5)], cols[1], { facet: true }), S.gem([0, -7, 0], 7.6, 7, cols[2], 5)), k);
/** Flat ground stones over an area, some missing; `fits(x, z)` says where. */
export function flags(x0, z0, x1, z1, y, { seed = 3, size = 58, gap = 3, cols = [PAVE, PAVE_LIGHT, PAVE_DARK, "#8d8472"], some = 0.9, fits = () => true } = {}) {
  const d = dice(seed), out = [];
  for (let z = z0, r = 0; z + size * 0.6 <= z1; z += size * 0.8, r++) for (let x = x0 - (r % 2 ? size * 0.5 : 0); x < x1; x += size) {
    const a = Math.max(x0, x + gap / 2), b = Math.min(x1, x + size - gap / 2), t = z + gap / 2, u = Math.min(z1, z + size * 0.8 - gap / 2);
    if (b - a < 12 || !fits((a + b) / 2, (t + u) / 2) || d() > some) continue;
    const j = () => d.between(-2.5, 2.5);
    out.push(ground([[a + j(), t + j()], [b + j(), t + j()], [b + j(), u + j()], [a + j(), u + j()]], y, d.pick(cols)));
  }
  return S.join(out);
}
/** Rocks and ice: a rough lump. */
export function rock(r, h, cols, seed = 1, points = 7) {
  const d = dice(seed), ring = (y, k) => S.oval(y, r * k, r * k, points, { bend: () => d.between(0.78, 1.12) });
  return S.loft([ring(0, 1), ring(-h * 0.45, 0.92), ring(-h * 0.8, 0.6), ring(-h, 0.22)], ({ row, col }) => cols[(row * 2 + col) % cols.length], { facet: true });
}
export const shard = (h, r, col, lean = 0, turn = 0) => S.turn(S.turn(S.loft([S.oval(4, r * 0.8, r * 0.8, 6), S.oval(-h * 0.68, r, r, 6), S.oval(-h, 0.4, 0.4, 6)], typeof col === "function" ? col : ({ col: c }) => (Array.isArray(col) ? col[c % col.length] : col), { facet: true }), "z", lean), "y", turn);
/** A cluster of crystals. */
export function crystals(seed, n, high, cols = [[K.ICE, "#7fbdec", "#c9ebfb"], [K.SNOW, K.ICE, "#9fd0f2"]], spread = 34) {
  const d = dice(seed);
  return S.join(Array.from({ length: n }, (_v, i) => { const a = (i / n) * 360 + d.between(-20, 20), far = i ? spread * d.between(0.5, 1) : 0, h = i ? high * d.between(0.35, 0.72) : high; return S.turn(S.move(shard(h, h * 0.12 + 4, cols[i % cols.length], i ? d.between(8, 24) : 3, 0), far, 0, 0), "y", a); }));
}
/** A lamp on a stand: [post height, its look]. */
export function lamp(h, { glow = K.FLAME, metal = K.IRON, post = TIMBER, arm = 0, k = 1.5 } = {}) {
  return S.join(S.tube([[0, 0, 0], [0, -h, 0]], [5, 3.6], post, 6), S.lathe([[0, 10], [-9, 7], [-12, 4]], metal, 6), arm ? S.join(S.tube([[0, -h + 6, 0], [arm, -h, 0]], 2.4, metal, 4), K.lantern([arm, -h + 24 * k * 0.9, 0], glow, metal, k)) : K.lantern([0, -h, 0], glow, metal, k));
}
/** A crate for a pile: the caravans' crate with its frame painted on instead of built. */
export function crate(size, { mark = null, slat = K.WOOD_LIGHT, frame = K.WOOD_DARK } = {}) {
  const h = size / 2, e = 1.2, b = size * 0.13, out = [box([-h, 0, -h], [h, -size, h], [slat, "#8f6233", "#6b4826"])];
  const strips = [[-h, 0, h, b], [-h, size - b, h, size], [-h, b, -h + b, size - b], [h - b, b, h, size - b]];
  for (const [ox, oz] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
    const p = (a, up, d = e) => (oz ? [a, -up, oz * (h + d)] : [ox * (h + d), -up, a]);
    for (const [a0, u0, a1, u1] of strips) out.push(facing([p(a0, u0), p(a1, u0), p(a1, u1), p(a0, u1)], [ox, 0, oz], frame));
    if (mark) out.push(facing([p(0, h - size * 0.17, 1.5), p(size * 0.15, h, 1.5), p(0, h + size * 0.17, 1.5), p(-size * 0.15, h, 1.5)], [ox, 0, oz], mark));
  }
  for (const [a0, u0, a1, u1] of strips) out.push(ground(rect(a0, u0 - h, a1, u1 - h), -size - e, K.WOOD));
  return S.join(out);
}
/** A barrel for a pile. */
export const barrel = (r, h, col = K.WOOD_LIGHT, band = K.IRON) => S.join(S.lathe([[0, r * 0.82], [-h * 0.24, r * 0.98], [-h * 0.34, r * 1.02], [-h * 0.66, r * 1.02], [-h * 0.76, r * 0.98], [-h, r * 0.82]], ({ row }) => (row === 1 || row === 3 ? band : col), 9, { caps: false }), ground(S.oval(0, r * 0.82, r * 0.82, 9).map(([x, , z]) => [x, z]), -h, K.WOOD));
/** A plank deck, its boards running along x. */
export function planks(x0, z0, x1, z1, y, { seed = 1, wide = 48, thick = 9, cols = [TIMBER_LIGHT, "#8f6536", "#77502a", "#98703f"] } = {}) {
  const d = dice(seed), out = [];
  for (let z = z0; z < z1 - 4; z += wide) { const a = d.between(-4, 4), b = d.between(-4, 4), e = Math.min(z1, z + wide - 2); out.push(ground(rect(x0 + a, z, x1 + b, e), y, d.pick(cols)), facing([[x0 + a, y, z], [x0 + a, y + thick, z], [x0 + a, y + thick, e], [x0 + a, y, e]], [-1, 0, 0], TIMBER), facing([[x1 + b, y, z], [x1 + b, y + thick, z], [x1 + b, y + thick, e], [x1 + b, y, e]], [1, 0, 0], TIMBER)); }
  return S.join(out, facing([[x0, y, z0], [x1, y, z0], [x1, y + thick, z0], [x0, y + thick, z0]], [0, 0, -1], TIMBER), facing([[x0, y, z1], [x1, y, z1], [x1, y + thick, z1], [x0, y + thick, z1]], [0, 0, 1], TIMBER));
}
