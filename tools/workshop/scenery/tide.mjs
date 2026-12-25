// The Tidewarden's landing: the jetty, their boat, the light on its rocks and what the sea leaves behind.
import { S, K, at, sheet, facing, ground, rect, box, dice, rock, crate, barrel, planks, banner, line, STONE_LIGHT, TIMBER, TIMBER_LIGHT, ROOF, ROOF_LIGHT } from "./parts.mjs";

const PILE = "#4b3a2a", MOSS = "#4f6b45", CORAL = "#d86a5c", CORAL_2 = "#e59a6d", KELP = "#3f7a52";
const post = (x, z, top, deep = 70, cap = K.BRASS) => S.join(S.tube([[x, deep, z], [x, top, z]], 9, PILE, 6), S.tube([[x, 24, z], [x, 6, z]], 10, MOSS, 6, { caps: false }), S.move(S.lathe([[1, 11], [-6, 11], [-11, 3]], cap, 6), x, top, z));
const coil = (r, col = K.ROPE) => S.join([0, 1, 2].map((i) => S.move(S.turn(K.hoop(r - i * 2, 3.6, i % 2 ? "#a3874f" : col, { points: 8 }), "x", 90), 0, -4 - i * 6, 0)));
export const conch = (k = 1) => S.scale(S.turn(S.lathe([[0, 1], [-8, 11], [-15, 13], [-20, 8], [-24, 9.5], [-28, 5], [-31, 5.6], [-36, 0.8]], ({ row }) => (row % 2 ? "#e2a98f" : K.PEARL), 8), "z", 78), k);
const starfish = (r, col) => S.join(Array.from({ length: 5 }, (_v, i) => S.turn(facing([[-r * 0.24, -2, -r * 0.2], [0, -6, 0], [r * 0.24, -2, -r * 0.2], [0, -1, -r]], [0, -1, 0], col), "y", i * 72)));
const coral = (seed, h, col) => { const d = dice(seed); return S.join(Array.from({ length: 5 }, (_v, i) => { const a = i * 72 + d.between(-20, 20), x = Math.sin(a) * h * 0.1, l = d.between(0.55, 1) * h; return S.turn(S.join(S.tube([[0, 0, 0], [h * 0.12, -l * 0.5, 0], [h * 0.3, -l, 0]], [h * 0.09, h * 0.07, h * 0.04], col, 5), S.tube([[h * 0.12, -l * 0.5, 0], [h * 0.06 + x * 0.2, -l * 0.86, h * 0.1]], [h * 0.06, h * 0.03], col, 4)), "y", a); })); };

/** The jetty: eight tiles out over the water, three wide; +x is the land. */
export function jetty() {
  const parts = [planks(-512, -190, 512, 190, -12, { seed: 4 })];
  for (const x of [-500, -330, -160, 10, 180]) for (const z of [-184, 184]) parts.push(post(x, z, -58));
  for (const z of [-184, 184]) for (let i = 0; i < 4; i++) parts.push(S.tube(line([-500 + i * 170, -46, z], [-330 + i * 170, -46, z], 20, 4), 3, K.ROPE, 4, { caps: false }));
  // At the head: a hoist of nets, coils, barrels and the lamps you steer by.
  parts.push(at(coil(24), -440, -12, -120), at(barrel(24, 58, "#2c6f78", K.BRASS), -452, -12, 128), at(barrel(22, 54), -404, -12, 146), at(crate(50, { mark: K.GLASS }), -346, -12, 142, 12), at(conch(1.15), -412, -14, -60, 60), at(coil(19), 60, -12, 146));
  for (const [x, z] of [[-500, -184], [-500, 184], [180, -184], [180, 184]]) parts.push(at(K.lantern([0, 0, 0], K.FOAM, K.BRASS, 2.1), x, -68, z));
  parts.push(ground(rect(200, -34, 512, 34), -13.5, "#2c7f8a"), ground(rect(200, -34, 512, -27), -14.5, K.PEARL), ground(rect(200, 27, 512, 34), -14.5, K.PEARL));
  return S.join(parts);
}
/** The moored boat: it lies along x, bow to the west, sail furled on a slanted yard. */
export function boat() {
  const rib = ([x, w, top, keel]) => [[x, top, -w], [x, top * 0.35 + keel * 0.2, -w * 0.92], [x, keel, -w * 0.3], [x, keel, w * 0.3], [x, top * 0.35 + keel * 0.2, w * 0.92], [x, top, w]];
  const ribs = [[-292, 3, -112, -30], [-236, 44, -78, 22], [-140, 78, -56, 34], [0, 88, -48, 36], [130, 80, -56, 34], [214, 58, -76, 26]].map(rib);
  const side = (a, b, i, inner) => a.slice(0, -1).map((p, k) => { const q = [p, a[k + 1], b[k + 1], b[k]], m = [0, (p[1] + a[k + 1][1]) / 2 + 20, (p[2] + a[k + 1][2]) / 2]; return facing(q, inner ? [0, -m[1] - 60, -m[2]] : [0, k === 2 ? 1 : 0.2, m[2] || 0.01].map((n, j) => (k === 2 && j === 2 ? 0 : n)), inner ? (i % 2 ? "#8a6238" : "#7a5530") : k === 2 ? "#3b2c20" : (k === 0 || k === 4 ? ["#1f7a83", "#25909a"] : ["#7d5530", "#8f6536"])[i % 2]); });
  const hull = ribs.slice(0, -1).map((r, i) => [side(r, ribs[i + 1], i, false), side(r, ribs[i + 1], i, true)]);
  const stern = ribs[5], rail = [0, 5].map((k) => S.tube(ribs.map((r) => r[k]), 5, K.PEARL, 5));
  const deck = [planks(-150, -44, 176, 44, 8, { seed: 9, wide: 22, thick: 3 })];
  const mast = S.join(S.tube([[-30, 10, 0], [-24, -330, 0]], [8, 5], TIMBER, 6), S.tube([[-150, -196, 14], [110, -318, -8]], [4.5, 3.5], TIMBER_LIGHT, 5), S.tube([[-24, -330, 0], [-288, -110, 0]], 1.4, K.ROPE, 3), S.tube([[-24, -330, 0], [206, -80, 0]], 1.4, K.ROPE, 3));
  // The sail: a tall triangle under the slanted yard, bellied a little, in two colours.
  const sail = [], n = 6, P = (t, u) => { const top = [-146 + 250 * t, -194 - 117 * t, 12 - 20 * t], foot = [-120 + 210 * t, -92 + 6 * t, 30]; const y = top[1] + (foot[1] - top[1]) * u; return [top[0] + (foot[0] - top[0]) * u, y, top[2] + (foot[2] - top[2]) * u + Math.sin(u * Math.PI) * 34 * Math.sin((t * 0.8 + 0.1) * Math.PI)]; };
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sail.push(sheet([P(i / n, k / 3), P((i + 1) / n, k / 3), P((i + 1) / n, (k + 1) / 3), P(i / n, (k + 1) / 3)], i % 2 ? "#2f9aa0" : K.PEARL, true));
  return S.join(hull, sheet(stern, "#2f9aa0", true), rail, deck, mast, sail, K.lantern([214, -96, 0], K.FOAM, K.BRASS, 2.2), at(barrel(18, 42), 130, 8, -16), at(crate(38, { mark: K.GLASS }), 80, 8, 14, 14), S.gem([-292, -122, 0], 9, 14, K.BRASS, 6), S.move(S.scale(coil(20), 0.9), -120, 0, 12));
}
/** The lighthouse on its rocks, four tiles across. The lamp itself is `beam`. */
export function lighthouse() {
  const stripe = [K.PEARL, "#d8cdbb"], blue = ["#1f7a83", "#17626e"], prof = [[-96, 86], [-190, 78], [-284, 70], [-378, 63], [-472, 57], [-566, 52]];
  const parts = [at(rock(248, 70, ["#6f7470", "#5c615f", "#828781", "#6a6f68"], 4, 11), 0, 30, 0), at(rock(170, 116, ["#7b807a", "#676c68", "#8c918a"], 9, 9), 14, 6, 10), at(rock(76, 70, ["#6f7470", "#5c615f"], 5), -200, 34, -110), at(rock(66, 84, ["#7b807a", "#5c615f"], 6), 186, 30, 120), at(rock(50, 46, ["#828781", "#676c68"], 7), 150, 34, -190)];
  parts.push(S.lathe(prof, ({ row, col }) => (row % 2 ? blue : stripe)[col % 2], 10, { facet: true }), S.lathe([[-92, 96], [-104, 96]], STONE_LIGHT, 10), S.lathe([[-560, 58], [-572, 80], [-584, 80]], STONE_LIGHT, 10));
  // The gallery's rail, the glass room's posts and its roof.
  for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; parts.push(S.tube([[Math.sin(a) * 75, -584, Math.cos(a) * 75], [Math.sin(a) * 75, -616, Math.cos(a) * 75]], 2.4, K.BRASS, 4)); if (i % 2) parts.push(S.tube([[Math.sin(a) * 45, -584, Math.cos(a) * 45], [Math.sin(a) * 45, -668, Math.cos(a) * 45]], 3.4, K.IRON, 4)); }
  parts.push(S.move(S.turn(K.hoop(75, 3, K.BRASS, { points: 10 }), "x", 90), 0, -616, 0), S.move(S.lathe([[0, 58], [-10, 58], [-42, 30], [-62, 4]], ({ col }) => [ROOF, ROOF_LIGHT][col % 2], 10, { facet: true }), 0, -664, 0), S.gem([0, -736, 0], 7, 12, K.GOLD, 6));
  for (const [y, deg] of [[-240, 160], [-330, 200], [-430, 160]]) parts.push(S.turn(S.join(box([-13, y, -82], [13, y - 36, -50], STONE_LIGHT), facing([[-8, y - 5, -83], [8, y - 5, -83], [8, y - 31, -83], [-8, y - 31, -83]], [0, 0, -1], "#ffcf73")), "y", deg));
  parts.push(S.turn(S.join(box([-26, -96, -96], [26, -170, -70], STONE_LIGHT), facing([[-18, -96, -97.5], [18, -96, -97.5], [18, -158, -97.5], [-18, -158, -97.5]], [0, 0, -1], TIMBER)), "y", 200));
  return S.join(parts);
}
/** The light: a lens and two soft beams, seen through. */
export function beam() {
  const lens = S.lathe([[24, 10], [10, 22], [-10, 22], [-24, 10]], ["#fff2bd", "#ffdf86"][0], 8);
  const ray = S.glass(S.loft([S.oval(0, 14, 12, 6), S.oval(0, 74, 62, 6)].map((ring, i) => ring.map(([x, , z]) => [i ? 620 : 20, z, x])), "#ffedb0", { caps: false, facet: true }), 206);
  return S.join(lens, ray, S.turn(ray, "y", 180));
}
/** The shore's edge: rocks, coral and shells, three tiles long. */
export function shore(seed = 1) {
  const d = dice(seed + 40), parts = [], cols = ["#7f837a", "#6b6f69", "#8f938a"];
  for (let i = 0; i < 5; i++) parts.push(at(rock(d.between(17, 38), d.between(18, 44), cols, seed * 7 + i, 6), -150 + i * 74 + d.between(-14, 14), 4, d.between(-26, 26)));
  parts.push(at(coral(seed + 2, 62, CORAL), -112, 0, 34), at(coral(seed + 5, 46, CORAL_2), 112, 0, -26), at(conch(0.85), 30, -8, 40, 40 + seed * 50), at(starfish(17, "#e0a03c"), -40, -4, -44), at(starfish(14, CORAL), 82, -3, 46));
  for (let i = 0; i < 5; i++) { const x = d.between(-160, 160), z = d.between(-50, 50), h = d.between(34, 66); parts.push(sheet([[x - 4, 0, z], [x + 4, 0, z], [x + 7, -h * 0.6, z + 5], [x, -h, z + 9], [x - 2, -h * 0.6, z + 4]], KELP, true)); }
  return S.join(parts);
}
/** Nets, pots and floats drying on a frame: two tiles by one. */
export function netRack() {
  const parts = [S.both(S.join(S.tube([[104, 0, -18], [104, -118, 0]], 5, TIMBER, 5), S.tube([[104, 0, 22], [104, -118, 0]], 5, TIMBER, 5))), S.tube([[-116, -116, 0], [116, -116, 0]], 5, TIMBER_LIGHT, 5)];
  const P = (i, k) => [-96 + i * 32, -112 + k * 27 + Math.sin((i / 6) * Math.PI) * k * 5, Math.sin(i * 1.7) * 5 + k * 5 - 6];
  for (let i = 0; i <= 6; i++) for (let k = 0; k < 3; k++) { if (i < 6) parts.push(S.tube([P(i, k), P(i + 1, k + 1)], 1.4, "#b9a67c", 3, { caps: false }), S.tube([P(i + 1, k), P(i, k + 1)], 1.4, "#9c8a63", 3, { caps: false })); }
  [-80, -34, 16, 66].forEach((x, i) => parts.push(S.gem([x, -24 + (i % 2) * 6, 8], 10, 10, [CORAL, K.GLASS, "#e0a03c", K.PEARL][i], 6)));
  parts.push(at(barrel(20, 46, "#2c6f78", K.BRASS), -66, 0, 44), at(crate(40, { mark: K.GLASS }), 60, 0, 46, 10), at(conch(0.9), 8, -10, 46, 70));
  return S.join(parts);
}
/** Whale bones over the way in from the square. */
export function boneArch() {
  const rib = (s) => S.tube([[s * 150, 6, 0], [s * 166, -92, 0], [s * 130, -190, 0], [s * 62, -254, 0], [s * 8, -276, 0]], [19, 18, 15, 11, 6], ["#e8dfc8", "#e8dfc8"][0], 7);
  const row = [-1, 1].map((s) => S.join(rib(s), at(rock(42, 30, ["#7f837a", "#6b6f69"], 3 + s, 7), s * 152, 4, 0)));
  return S.join(row, S.move(banner("tide", 76, 84, { both: true }), 0, -262, 0), S.both(K.lantern([92, -186, 0], K.FOAM, K.BRASS, 1.9)), S.both(S.tube([[92, -186, 0], [94, -226, 0]], 1.6, K.ROPE, 3)), at(coral(5, 56, CORAL), -190, 0, -22), at(coral(6, 48, CORAL_2), 188, 0, 18));
}
/** A gull that sits on a post. */
export const gull = () => S.join(S.turn(S.lathe([[14, 1.5], [6, 7.5], [-6, 7], [-15, 1]], ({ row }) => (row === 0 ? "#565c62" : "#eef0ee"), 7), "x", -72), S.gem([0, -12, -13], 5.4, 6, "#f4f5f2", 6), S.tube([[0, -12, -17], [0, -10.6, -25]], [1.8, 0.5], "#e0a03c", 4), S.both(sheet([[6.4, -6, -8], [8.4, -2, 4], [3, -4, 18], [5, -7, 4]], "#9aa1a6", true)));
