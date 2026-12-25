// The middle of the yard: the star in the paving, the fountain, the banner poles and the strings of
// lamps between them, the signpost and the caravan bays.
import { S, K, REALM, at, round, sheet, facing, ground, block, rect, box, masonry, banner, bunting, flags, dice, sign, hoop, STONE, STONE_LIGHT, STONE_DARK, PAVE, PAVE_LIGHT, PAVE_DARK, MORTAR, TIMBER, TIMBER_LIGHT } from "./parts.mjs";

/** The way to each quarter from the fountain, in degrees from north, clockwise. */
export const ARMS = { tide: 270, moon: 30, sun: 150 };
/** The banner poles by the arms, in tiles from the fountain's middle. */
export const POLES = [["tide", -5.5, 1.5], ["tide", -5.5, -1.5], ["moon", 1.5, 5.5], ["moon", 3.5, 3.5], ["sun", 3.5, -3.5], ["sun", 1.5, -5.5]];
const POLE_TOP = -262, HUB_TOP = -330;
const out = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r, Math.cos((deg * Math.PI) / 180) * r];

/** Ten tiles of round paving with a star of three arms, one in each kingdom's colours. */
export function plaza() {
  const d = dice(7), parts = [ground(Array.from({ length: 32 }, (_v, i) => out(i * 11.25, 632)), -2, MORTAR)], rings = [[118, 196, 18], [200, 292, 26], [296, 392, 34], [396, 494, 42], [498, 590, 48]];
  rings.forEach(([r0, r1, n], k) => { for (let i = 0; i < n; i++) { const a = ((i + (k % 2) / 2) * 360) / n, b = a + 360 / n - 200 / r1; parts.push(ground([out(a, r0), out(b, r0), out(b, r1), out(a, r1)], -4, d.pick([PAVE, PAVE_LIGHT, PAVE_DARK, "#8f8674", "#a1957f"]))); } });
  for (let i = 0; i < 48; i++) parts.push(ground([out(i * 7.5, 594), out(i * 7.5 + 6.9, 594), out(i * 7.5 + 6.9, 630), out(i * 7.5, 630)], -6, i % 2 ? STONE_DARK : STONE_LIGHT));
  // The star: long arms to the quarters, short ones between, each folded down its middle.
  const arm = (deg, long, wide, near, light, dark, y) => [[-1, light], [1, dark]].map(([s, col]) => ground([out(deg, 100), out(deg + s * wide, near), out(deg, long)], y, col));
  for (const [realm, deg] of Object.entries(ARMS)) parts.push(arm(deg, 600, 24, 262, REALM[realm].trim, REALM[realm].trim, -6.5), arm(deg, 566, 19, 246, REALM[realm].light, REALM[realm].dark, -8.5), arm(deg + 180, 392, 17, 216, "#cfc4a8", "#8b8069", -6));
  const ring = (r0, r1, col, y, n = 36) => Array.from({ length: n }, (_v, i) => ground([out((i * 360) / n, r0), out(((i + 1) * 360) / n, r0), out(((i + 1) * 360) / n, r1), out((i * 360) / n, r1)], y, col));
  parts.push(ring(200, 212, K.BRASS, -9), ring(392, 400, K.BRASS, -7.4, 48));
  return S.join(parts);
}

/** The fountain: three figures looking down the three arms, over a basin. */
export function fountain() {
  const six = (r) => Array.from({ length: 12 }, (_v, i) => { const [x, z] = out(i * 30 + 15, r); return [x, z]; });
  const basin = S.join(S.lathe([[0, 124], [-12, 124], [-14, 114], [-40, 110], [-46, 120], [-54, 120], [-54, 100], [-30, 96]], ({ row, col }) => (row === 0 || row === 4 ? STONE_LIGHT : col % 3 ? STONE : STONE_DARK), 14, { caps: false }), ground(six(102), -42, "#3a9fb0"), ground(six(70), -43, "#67c3c9"));
  const core = S.join(S.lathe([[-30, 40], [-70, 34], [-84, 44], [-94, 44], [-100, 28], [-190, 20], [-204, 32], [-214, 32]], ({ row, col }) => (row === 2 || row === 6 ? K.BRASS : col % 2 ? STONE_LIGHT : STONE), 9, { facet: true }), S.lathe([[-214, 10], [-300, 7]], K.BRASS, 6), S.lathe([[-300, 11], [-312, 14], [-324, 8]], K.BRASS_LIGHT, 7));
  const step = (deg, figure) => S.turn(S.join(box([-15, -94, -70], [15, -102, -34], STONE_LIGHT), box([-9, -70, -56], [9, -94, -34], STONE_DARK), S.move(figure, 0, -102, -56)), "y", deg);
  const shell = S.join(Array.from({ length: 7 }, (_v, i) => S.turn(S.plate([[-1, 0], [1, 0], [3, -36], [0, -42], [-3, -36]].map(([a, b]) => [a * 1.7, b]), 3.4, i % 2 ? K.FOAM : "#c9ded6"), "z", (i - 3) * 22)), S.move(S.lathe([[-8, 0], [-5, 6], [0, 8], [5, 6], [8, 0]], K.PEARL, 7), 0, -8, -7));
  const sun = S.move(S.join(S.turn(S.lathe([[3, 15], [-3, 15], [-5, 9]], K.GOLD, 10), "x", 90), Array.from({ length: 9 }, (_v, i) => S.turn(S.turn(S.plate([[-4.5, -14], [0, -28], [4.5, -14]], 2, i % 2 ? K.FLAME : K.EMBER), "y", 90), "z", i * 40))), 0, -30, 0);
  const moon = S.move(S.join(S.loft(Array.from({ length: 11 }, (_v, i) => { const a = -2.3 + (i / 10) * 4.6, t = Math.max(0.05, Math.cos((a / 2.3) * 1.5)); return S.oval(0, 1, 1, 5).map(([p, _q, r]) => [Math.cos(a) * (20 + p * 6 * t) - 6 * t, Math.sin(a) * (20 + p * 6 * t), r * 5 * t]); }), K.MOON), S.gem([5, 0, 0], 5, 10, K.ICE, 4)), 0, -30, 0);
  // -z is south; turn each to its own arm.
  const jets = [30, 150, 270].map((deg) => { const [x, z] = out(deg + 60, 1); return S.tube([[x * 34, -92, z * 34], [x * 52, -98, z * 52], [x * 68, -80, z * 68], [x * 76, -43, z * 76]], [3, 4, 5, 7], "#a7e0e6", 5); });
  const ropes = S.lathe([[HUB_TOP, 5], [HUB_TOP - 8, 9], [HUB_TOP - 22, 1]], K.GOLD, 6);
  return S.join(basin, core, step(180 + ARMS.tide, shell), step(180 + ARMS.sun, sun), step(180 + ARMS.moon, moon), jets, ropes);
}
/** The strings of pennants from the fountain to the poles. */
export const strings = () => S.join(POLES.map(([realm, x, z], i) => bunting([0, HUB_TOP + 6, 0], [x * 128, POLE_TOP + 8, z * 128], 64, [REALM[realm].light, REALM[realm].trim, REALM[realm].dark], { n: 11, glow: [REALM[realm].glow], size: 20, lamps: 3 + (i % 2) })));
/** The gold sphere on the fountain: rings that turn. */
export const sphere = () => S.join(S.gem([0, 0, 0], 12, 14, K.FLAME, 4), hoop(27, 2.6, K.BRASS_LIGHT), S.turn(hoop(27, 2.2, K.BRASS), "y", 90), S.turn(hoop(31, 2.4, K.GOLD), "x", 90));

export function pole(realm) {
  const { trim, glow } = REALM[realm];
  return S.join(block(S.oval(0, 25, 25, 8).map(([x, , z]) => [x, z]), 0, -14, STONE_LIGHT, STONE_DARK), S.lathe([[-14, 15], [-26, 11], [-32, 7]], STONE, 8), S.tube([[0, -30, 0], [0, POLE_TOP, 0]], [6.5, 4.6], TIMBER, 7), S.lathe([[POLE_TOP + 2, 7], [POLE_TOP - 4, 8], [POLE_TOP - 18, 1]], trim, 6),
    S.lathe([[-120, 7], [-126, 7]], K.BRASS, 7), S.tube([[0, POLE_TOP + 20, 0], [-32, POLE_TOP + 16, 0]], 3, K.BRASS, 5), S.tube([[0, POLE_TOP + 20, 0], [32, POLE_TOP + 16, 0]], 3, K.BRASS, 5), S.move(banner(realm, 56, 104, { bar: false }), 0, POLE_TOP + 20, -9), S.both(K.lantern([36, POLE_TOP + 44, 0], glow, K.BRASS, 1.25)));
}

/** One of three marked places for a caravan, three tiles by five: cobbles, wheel ruts, a painted edge. */
export function bay(n) {
  const w = 176, l = 300, line = 9, parts = [ground(rect(-w, -l, w, l), -2, "#6d5f4c"), flags(-w + 14, -l + 14, w - 14, l - 14, -3.5, { seed: 20 + n, size: 46, some: 0.72, cols: ["#85775f", "#786b55", "#918168", "#6f634f"] })];
  for (const s of [-1, 1]) parts.push(ground(rect(s * 46 - 11, -l + 12, s * 46 + 11, l - 6), -4.6, "#54483a"), ground(rect(s * w - (s > 0 ? line : 0), -l, s * w + (s > 0 ? 0 : line), l), -5, "#d8c79b"));
  for (let i = 0; i < 9; i++) { const x = -w + (i * w * 2) / 9; parts.push(ground([[x, l - 16], [x + 22, l - 16], [x + 34, l], [x + 12, l]], -5, i % 2 ? "#d8c79b" : "#a03a2c")); }
  parts.push(ground(rect(-w, -l, w, -l + line), -5, "#d8c79b"));
  // Its number, in stones by the front edge.
  for (let i = 0; i <= n; i++) parts.push(ground(rect((i - n / 2) * 26 - 8, -l + 20, (i - n / 2) * 26 + 8, -l + 62), -5.5, "#e6d6ab"));
  return S.join(parts);
}
/** What a bay looks like while its caravan is away, or before there is one. */
export function emptyBay() {
  const d = dice(5), straw = S.join(Array.from({ length: 22 }, () => { const x = d.between(-66, 66), z = d.between(-90, 70), a = d.between(0, 3.1), l = d.between(14, 30); return ground([[x, z], [x + Math.cos(a) * l, z + Math.sin(a) * l], [x + Math.cos(a) * l + 3, z + Math.sin(a) * l + 3]], -6, d.pick(["#c9a955", "#b5923f", "#dabd6d"])); }));
  const chock = S.join(K.box([-10, 0, -8], [10, -5, 10], K.WOOD), sheet([[-10, -5, 10], [10, -5, 10], [10, -20, 10], [-10, -20, 10]], K.WOOD_LIGHT, true), sheet([[-10, -5, -8], [10, -5, -8], [10, -20, 10], [-10, -20, 10]], K.WOOD_LIGHT, true));
  const trough = S.join(box([-40, -4, -13], [40, -26, 13], [K.WOOD_DARK, K.WOOD, K.WOOD_LIGHT]), ground(rect(-36, -10, 36, 10), -27, "#4aa2b2"), S.both(box([26, 0, -16], [34, -28, 16], K.WOOD_DARK)));
  const bale = S.join(box([-26, 0, -17], [26, -32, 17], ["#d4b45f", "#c2a04c", "#b08f40"]), S.both(box([10, 1, -18], [14, -33, 18], K.ROPE)));
  return S.join(straw, S.both(at(chock, 46, 0, 40)), at(trough, 0, 0, 150), at(bale, -44, 0, 98, 14), at(bale, -40, -32, 100, -9), K.sack(13, [44, 0, 104], "#b59b6d"));
}
/** The post at a bay's corner: its number and a lamp. */
export function bayPost(n) {
  const col = [REALM.tide, REALM.sun, REALM.moon][n], strokes = Array.from({ length: n + 1 }, (_v, i) => [-1, 1].map((s) => { const x = (i - n / 2) * 15; return facing([[x - 4, -104, s * 5], [x + 4, -104, s * 5], [x + 4, -131, s * 5], [x - 4, -131, s * 5]], [0, 0, s], "#efe0b6"); }));
  const board = S.join(box([-30, -96, -4], [30, -138, 4], [TIMBER, TIMBER_LIGHT, TIMBER]), box([-34, -138, -7], [34, -145, 7], col.dark), strokes);
  return S.join(S.lathe([[0, 15], [-10, 12], [-14, 7]], STONE_DARK, 7), S.tube([[0, 0, 0], [0, -176, 0]], [6, 4.6], TIMBER, 6), board, K.lantern([0, -176, 0], K.FLAME, K.IRON, 1.5));
}
/** Three arms, one to each kingdom. */
export function signpost() {
  const arm = (realm, y, deg) => { const { light, dark, trim } = REALM[realm], outline = [[0, -11], [62, -11], [78, 0], [62, 11], [0, 11]], face = (z, col, list) => { const q = list.map(([x, v]) => [x, v, z]); return z < 0 ? sheet(q.reverse(), col) : sheet(q, col); };
    return S.move(S.turn(S.join(face(-4, light, outline), face(4, light, outline), outline.map(([x, v], i) => { const [p, q] = outline[(i + 1) % 5]; return sheet([[x, v, -4], [x, v, 4], [p, q, 4], [p, q, -4]], dark, true); }), S.move(sign(realm, 0.42), 20, 0, -5), S.move(S.turn(sign(realm, 0.42), "y", 180), 20, 0, 5), S.join([34, 44, 54].map((x) => [-5, 5].map((z) => { const q = [[x - 3, -5, z], [x + 3, -5, z], [x + 3, 5, z], [x - 3, 5, z]]; return sheet(z < 0 ? q.reverse() : q, trim); })))), "y", deg), 0, y, 0); };
  return S.join(S.lathe([[0, 26], [-14, 23], [-18, 12]], ({ col }) => (col % 2 ? STONE : STONE_DARK), 8), S.tube([[0, -12, 0], [0, -196, 0]], [7, 5], TIMBER, 7), S.lathe([[-194, 9], [-200, 9], [-216, 1]], K.BRASS, 7), arm("tide", -168, 184), arm("sun", -142, 62), arm("moon", -116, -62));
}
/** Worn flagstones over four tiles by four of a path. */
export const paving = (seed = 4) => { const d = dice(seed + 60); return flags(-252, -252, 252, 252, -2, { seed, size: 74, some: 0.8, gap: 5, cols: ["#8b8374", "#7d7567", "#979081", "#6f685c"], fits: () => d() > 0.06 }); };
/** Wind marks and pebbles on four tiles of sand, or drifts and sparkles on snow. */
export function marks(kind = "sand") {
  const d = dice(kind.length * 31), sand = kind === "sand", cols = sand ? ["#c09c68", "#ad8a58", "#b8955f"] : ["#ffffff", "#d3e2f0", "#e4edf6"], parts = [];
  // Soft patches, lighter than the ground, under the thin marks.
  for (let i = 0; i < 6; i++) { const x = d.between(-150, 150), z = d.between(-170, 170), r = d.between(52, 96); parts.push(ground(S.oval(0, r, r * 0.7, 9, { bend: () => d.between(0.7, 1.15) }).map(([p, , q]) => [p + x, q + z]), -2, sand ? ["#bd9a66", "#c5a26c"][i % 2] : ["#f3f8fc", "#dfeaf4", "#bfe0f3"][i % 3])); }
  for (let i = 0; i < 10; i++) {
    const x = d.between(-190, 190), z = d.between(-215, 215), l = d.between(46, 92), b = d.between(6, 13), a = d.between(4, 13), n = 4;
    for (let k = 0; k < n; k++) { const p = (t) => { const w = Math.sin(t * Math.PI) * b, y = z + Math.sin(t * 5 + i) * a; return [[x + (t - 0.5) * 2 * l, y - w - 0.5], [x + (t - 0.5) * 2 * l, y + w + 0.5]]; }, [q, r] = p(k / n), [u, v] = p((k + 1) / n); parts.push(ground([q, u, v, r], -4 - (i % 3) * 1.5, cols[i % 3])); }
  }
  for (let i = 0; i < 9; i++) parts.push(S.gem([d.between(-230, 230), -1, d.between(-230, 230)], d.between(4, 10), 6, sand ? "#977650" : K.ICE, 5));
  return S.join(parts);
}
