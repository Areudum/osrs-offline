// The desert smiths' camp: the great forge, their tent, carpets, fires and palms.
import { S, K, at, round, sheet, facing, ground, rect, box, dice, rock, masonry, flame, banner, crate, barrel, TIMBER, TIMBER_LIGHT } from "./parts.mjs";

const CLAY = "#b9824c", CLAY_DARK = "#8f5f36", CLAY_LIGHT = "#d0a066", LAVA = "#ff8a1f", LAVA_HOT = "#ffd45c";

/** The forge: a clay furnace five tiles wide and three deep whose mouth looks to -z. */
export function forge() {
  const parts = [masonry([-300, 0, -150], [300, -34, 170], { seed: 3, base: CLAY_DARK, row: 17, stone: 60, cols: [CLAY, "#a57244"] })];
  // The dome, with a gap at the front for the mouth.
  const n = 16, prof = [[-34, 176, 128], [-120, 170, 122], [-200, 142, 102], [-258, 98, 74], [-292, 60, 50]], ring = ([y, rx, rz]) => Array.from({ length: n }, (_v, i) => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * rx, y, 26 - Math.cos(a) * rz]; }), rings = prof.map(ring);
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) { if (r === 0 && (i === 0 || i === n - 1)) continue; const k = (i + 1) % n, q = [rings[r][i], rings[r][k], rings[r + 1][k], rings[r + 1][i]], m = (rings[r][i][0] + rings[r][k][0]) / 2; parts.push(facing(q, [m, -60, (rings[r][i][2] + rings[r][k][2]) / 2 - 26], (r * 5 + i * 3) % 7 === 0 ? CLAY_LIGHT : (r + i) % 3 ? CLAY : "#a57244")); }
  // Brass bands, the mouth's frame and the fire in it.
  for (const [y, rx, rz] of [[-122, 173, 125], [-201, 146, 105]]) parts.push(S.tube(ring([y, rx, rz]).concat([ring([y, rx, rz])[0]]), 5, K.BRASS, 4, { caps: false }));
  const mouth = [[-66, -34], [-66, -96], [-40, -128], [0, -140], [40, -128], [66, -96], [66, -34]];
  parts.push(facing(mouth.map(([x, y]) => [x, y, -92]), [0, 0, -1], "#5e1a0d"), S.tube(mouth.map(([x, y]) => [x, y, -108]), 13, "#6b4a35", 6), facing([[-46, -36, -93], [46, -36, -93], [40, -84, -93], [0, -106, -93], [-40, -84, -93]], [0, 0, -1], "#c23a10"), facing([[-30, -36, -94], [30, -36, -94], [22, -70, -94], [0, -86, -94], [-22, -70, -94]], [0, 0, -1], LAVA));
  for (let i = 0; i < 7; i++) parts.push(S.gem([-42 + i * 14, -38 - (i % 2) * 5, -102 - (i % 3) * 5], 9, 8, [LAVA, "#d9480f", LAVA_HOT][i % 3], 5));
  // Chimney with a glowing lip.
  parts.push(at(S.lathe([[-280, 54], [-400, 40], [-408, 52], [-430, 52]], ({ row, col }) => (row === 1 ? K.BRASS : (row + col) % 3 ? CLAY : CLAY_DARK), 9, { facet: true }), 0, 0, 26), at(ground(S.oval(0, 40, 40, 9).map(([x, , z]) => [x, z]), -431, LAVA), 0, 0, 26));
  // The run of molten metal down to the casting stone.
  parts.push(box([-16, -34, -190], [16, -38, -96], "#5a4636"), ground(rect(-9, -190, 9, -100), -39.5, LAVA_HOT), box([-46, 0, -238], [46, -32, -178], ["#6a5a4c", "#57493d", "#45392f"]), ground(rect(-34, -228, 34, -188), -33.5, LAVA), ground(rect(-22, -220, 22, -196), -34.5, LAVA_HOT));
  // Bellows to one side, a rack of finished blades to the other.
  const bellow = S.join(S.loft([S.oval(0, 34, 20, 8), S.oval(-20, 40, 24, 8), S.oval(-40, 34, 20, 8), S.oval(-58, 38, 23, 8), S.oval(-76, 30, 18, 8)], ({ row }) => (row % 2 ? "#7a3b22" : "#9a5230"), { facet: true }), box([-36, -76, -20], [36, -84, 20], TIMBER_LIGHT), S.tube([[0, -84, 0], [60, -120, 0]], 4, TIMBER, 5));
  parts.push(at(bellow, -232, -34, 30), S.tube([[-196, -52, 30], [-156, -62, 28]], 9, K.IRON, 6));
  const blade = (k) => S.join(sheet([[-5, 0, 0], [5, 0, 0], [7, -50, 0], [0, -70, 0], [-7, -50, 0]], ["#d9d3c4", "#c0cbd6"][k % 2], true), box([-13, 2, -3], [13, -4, 3], K.GOLD), S.tube([[0, 2, 0], [0, 20, 0]], 3.4, K.MAROON, 5));
  parts.push(S.join([188, 288].map((x) => box([x - 5, -34, -8], [x + 5, -146, 4], TIMBER)), box([184, -124, -9], [292, -134, -2], TIMBER_LIGHT), [206, 226, 246, 266].map((x, i) => S.move(S.turn(blade(i), "x", 180), x, -112, -12))));
  // An anvil with a hot bar on it.
  parts.push(at(S.join(S.lathe([[0, 30], [-26, 25]], TIMBER, 8), box([-13, -26, -11], [13, -40, 11], "#3a3d42"), box([-34, -40, -14], [30, -54, 14], ["#6b7078", "#4d5158", "#3a3d42"]), S.loft([S.oval(0, 1, 1, 5), S.oval(0, 1, 1, 5)].map((r, i) => r.map(([a, , b]) => [i ? 62 : 30, -48 + a * (i ? 1 : 6), b * (i ? 1 : 12)])), "#5b6067"), box([-22, -54, -4], [26, -59, 4], LAVA), S.tube([[-30, -60, 4], [-2, -78, 12]], 2.6, TIMBER_LIGHT, 5), box([-10, -72, 4], [8, -86, 20], "#5b6067")), 156, 0, -218, 24));
  parts.push([-262, 262].map((x) => S.join(S.tube([[x, 0, -128], [x, -206, -128]], [6, 5], TIMBER, 6), at(banner("sun", 62, 104), x, -190, -136))));
  return S.join(parts);
}
/** The fire in the forge's mouth. */
export const forgeFire = () => S.join([-24, 2, 26].map((x, i) => at(flame([1.5, 2, 1.3][i]), x, 0, (i % 2) * 6)));
/** A brazier on three legs; its flame is `fire`. */
export const brazier = () => S.join(round(S.tube([[0, -44, 14], [0, -20, 9], [0, 0, 22]], 3, K.IRON, 4), [0, 120, 240]), S.lathe([[-34, 8], [-42, 22], [-56, 28], [-60, 26], [-54, 20]], ({ row }) => (row === 2 ? K.GOLD : K.BRASS), 9, { caps: false }), Array.from({ length: 6 }, (_v, i) => { const a = i * 1.05; return S.gem([Math.sin(a) * 12, -56, Math.cos(a) * 12], 8, 7, i % 2 ? LAVA : "#7a2a12", 5); }));
export const fire = () => S.join(flame(1.25), at(flame(0.75), 9, 2, 5), at(flame(0.7), -9, 2, -3));
/** A carpet, `w` by `l` tiles, lying on the sand. */
export function carpet(w = 2, l = 3, { base = "#8c2f1f", inner = "#c8702b", trim = K.GOLD, mark = "#2f6f73" } = {}) {
  const x = w * 64 - 6, z = l * 64 - 12, parts = [ground(rect(-x, -z, x, z), -2, base), ground(rect(-x + 9, -z + 9, x - 9, z - 9), -3.2, trim), ground(rect(-x + 14, -z + 14, x - 14, z - 14), -4.4, base), ground(rect(-x + 26, -z + 26, x - 26, z - 26), -5.6, inner)];
  const n = Math.max(1, Math.round(l)), d = (cx, cz, r, k, col, y) => ground([[cx, cz - r * k], [cx - r, cz], [cx, cz + r * k], [cx + r, cz]], y, col);
  for (let i = 0; i < n; i++) { const cz = -z + 26 + ((i + 0.5) * (z * 2 - 52)) / n, r = Math.min(x - 34, 58), k = Math.min(1.1, ((z * 2 - 52) / n / 2 - 3) / r); parts.push(d(0, cz, r, k, trim, -6.6), d(0, cz, r * 0.84, k, mark, -7.4), d(0, cz, r * 0.5, k, trim, -8.2), d(0, cz, r * 0.28, k, base, -9)); }
  for (const s of [-1, 1]) for (let i = 0; i < Math.round(x / 9); i++) { const a = -x + 6 + i * 18; parts.push(ground([[a, s * z], [a + 9, s * z], [a + 4.5, s * (z + 13)]], -2, "#e6d1a0")); }
  return S.join(parts);
}
/** The smiths' striped tent, three tiles square, open to -z. */
export function tent() {
  const parts = [], n = 4, w = 168, eave = -132, cols = ["#a8361f", "#e8cf9a"];
  const edge = (i) => { const k = i % 4, c = [[-w, -w], [w, -w], [w, w], [-w, w]]; return c[k]; };
  for (let s = 0; s < 4; s++) { const [x0, z0] = edge(s), [x1, z1] = edge(s + 1), m = 8; for (let i = 0; i < m; i++) { const p = (t, u) => { const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, dip = Math.sin(u * Math.PI) * 22; return [x * (1 - u), eave + (-268 - eave) * u + dip, z * (1 - u)]; }, col = cols[i % 2], out = [(x0 + x1) / 2, -120, (z0 + z1) / 2]; for (const [a, b] of [[0, 0.45], [0.45, 0.93]]) parts.push(facing([p(i / m, a), p((i + 1) / m, a), p((i + 1) / m, b), p(i / m, b)], out, col), facing([p(i / m, a), p((i + 1) / m, a), p((i + 1) / m, b), p(i / m, b)], out.map((v) => -v), "#7a2a1a"));
      const a = p(i / m, 0), b = p((i + 1) / m, 0), mid = p((i + 0.5) / m, 0); parts.push(sheet([a, b, [b[0], b[1] + 14, b[2]], [mid[0], mid[1] + 28, mid[2]], [a[0], a[1] + 14, a[2]]], cols[(i + 1) % 2], true));
      if (s) parts.push(sheet([[a[0], a[1], a[2]], [b[0], b[1], b[2]], [b[0], 0, b[2]], [a[0], 0, a[2]]], s === 2 ? ["#8c2f1f", "#c9a86c"][i % 2] : cols[i % 2], true)); } }
  parts.push(S.tube([[0, 0, 0], [0, -290, 0]], 7, TIMBER, 6), S.gem([0, -300, 0], 9, 15, K.GOLD, 6), [-w, w].map((x) => S.join(S.tube([[x, 0, -w], [x, eave - 14, -w]], 6, TIMBER, 6), S.gem([x, eave - 20, -w], 7, 9, K.GOLD, 6))));
  // Inside: cushions round a low table with a teapot.
  parts.push(S.move(S.lathe([[-14, 44], [-20, 46], [-24, 46]], K.BRASS, 10), 0, 0, 34), at(S.lathe([[0, 14], [-14, 12]], TIMBER, 6), 0, 0, 34), at(S.lathe([[0, 8], [-9, 11], [-18, 5], [-24, 1]], K.GOLD, 7), 0, -24, 34));
  [["#2f6f73", -86, 20, 10], [K.GOLD, 84, 36, -12], ["#a8361f", -52, 106, 34], ["#6f4a8c", 58, 110, -30]].forEach(([c, x, z, r]) => parts.push(at(S.loft([S.oval(0, 24, 20, 8), S.oval(-9, 32, 27, 8), S.oval(-18, 22, 18, 8)], c, { facet: true }), x, 0, z, r)));
  parts.push(at(crate(44, { mark: K.EMBER }), 126, 0, 116, 8), at(barrel(20, 46), -128, 0, 118));
  return S.join(parts);
}
/** A palm: `h` is how tall. */
export function palm(h = 330, seed = 1) {
  const d = dice(seed), lean = d.between(24, 60), P = (t) => [lean * t * t, -h * t, 0], trunk = S.tube(Array.from({ length: 6 }, (_v, i) => P(i / 5)), [19, 15, 13, 12, 11, 12], "#8a6236", 7), rings = [0.2, 0.4, 0.6, 0.8].map((t) => S.move(S.lathe([[3, 15 - t * 2], [-4, 17 - t * 2]], "#6d4a27", 7), ...P(t)));
  const leaf = (len, drop, col) => { const Q = (t) => [Math.cos(0) * len * t, -26 * Math.sin(t * 2.2) + drop * t * t, 0], w = [6, 26, 25, 15, 1]; return S.join([0, 1, 2, 3].map((i) => [-1, 1].map((s) => { const a = Q(i / 4), b = Q((i + 1) / 4); return sheet([a, b, [b[0], b[1] + w[i + 1] * 0.45, s * w[i + 1]], [a[0], a[1] + w[i] * 0.45, s * w[i]]], s > 0 ? col[0] : col[1], true); }))); };
  const top = P(1), leaves = Array.from({ length: 8 }, (_v, i) => S.turn(leaf(d.between(130, 172), d.between(64, 120), i % 2 ? ["#5d7d34", "#4a6829"] : ["#6e8f3d", "#567831"]), "y", i * 45 + d.between(-9, 9)));
  return S.join(trunk, rings, S.move(S.join(leaves, [0, 120, 240].map((a) => S.turn(S.gem([13, 11, 0], 9, 11, "#7a4a22", 6), "y", a))), ...top));
}
/** Jars, a pile of ore and a spice table: two tiles by one. */
export function spices() {
  const jar = (k, col) => S.scale(S.lathe([[0, 9], [-12, 17], [-28, 18], [-40, 9], [-46, 9], [-50, 13]], ({ row }) => (row === 2 ? K.GOLD : col), 8), k), cone = (x, z, col) => S.join(at(S.lathe([[0, 19], [-7, 21]], K.BRASS, 8), x, -34, z), at(S.lathe([[0, 17], [-22, 1]], col, 8), x, -41, z));
  return S.join(box([-104, -28, -28], [38, -34, 28], [TIMBER_LIGHT, TIMBER, TIMBER]), [-96, 30].map((x) => box([x - 5, 0, -22], [x + 5, -28, 22], TIMBER)), cone(-76, 0, "#d9671f"), cone(-32, 2, "#e0b02f"), cone(12, 0, "#a3341f"), at(jar(1.15, "#a45a34"), 66, 0, -14), at(jar(0.9, "#c07a45"), 98, 0, 8), at(jar(0.75, "#2f6f73"), 72, 0, 22));
}
/** Sandstone rocks with a bleached skull and dry grass. */
export function dune(seed = 1) {
  const d = dice(seed), parts = [];
  for (let i = 0; i < 4; i++) parts.push(at(rock(d.between(24, 52), d.between(26, 74), ["#c08f55", "#a87845", "#d3a567"], seed * 5 + i, 7), -84 + i * 56, 4, d.between(-22, 22)));
  for (let i = 0; i < 9; i++) { const x = d.between(-110, 110), z = d.between(-54, 54), h = d.between(22, 44), a = d.between(-10, 10); parts.push(sheet([[x - 3, 0, z], [x + 3, 0, z], [x + a, -h, z + a * 0.6]], d.pick(["#b99a4c", "#a08a45", "#cfae5b"]), true)); }
  return S.join(parts);
}
/** The way in from the square: two sandstone pylons with an awning of stripes between them. */
export function sunGate() {
  const pylon = (x) => S.join(S.loft([[0, 44], [-26, 42], [-30, 34], [-226, 26], [-232, 36], [-250, 36]].map(([y, r]) => rect(x - r, -r, x + r, r).map(([a, b]) => [a, y, b])), ({ row, col }) => (row === 0 || row === 4 ? CLAY_LIGHT : row === 3 ? K.GOLD : (col + row) % 2 ? CLAY : "#a57244"), { facet: true }), at(brazierBowl(), x, -250, 0), [-1, 1].map((s) => facing([[x - 13, -120, s * 33], [x + 13, -120, s * 33], [x + 13, -160, s * 32], [x - 13, -160, s * 32]], [0, 0, s], K.GOLD)));
  const cloth = [], n = 9, P = (i, k) => [-140 + (280 * i) / n, -214 + Math.sin((i / n) * Math.PI) * 26 + k * 0, -46 + k * 92];
  for (let i = 0; i < n; i++) cloth.push(sheet([P(i, 0), P(i + 1, 0), P(i + 1, 1), P(i, 1)], i % 2 ? "#e8cf9a" : "#a8361f", true), [0, 1].map((k) => { const a = P(i, k), b = P(i + 1, k); return sheet([a, b, [(a[0] + b[0]) / 2, a[1] + 24, a[2]]], i % 2 ? "#a8361f" : "#e8cf9a", true); }));
  return S.join(pylon(-160), pylon(160), cloth, S.both(K.lantern([92, -166, 0], K.FLAME, K.BRASS, 1.9)));
}
const brazierBowl = () => S.join(S.lathe([[0, 14], [-10, 26], [-22, 30], [-14, 22]], K.BRASS, 8, { caps: false }), S.lathe([[-14, 23], [-17, 20]], "#d9480f", 8));
