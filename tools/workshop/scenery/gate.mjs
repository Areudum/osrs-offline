// The caravanserai: the gatehouse with its arch, the walls, the loading dock and its crane.
import { S, K, REALM, at, sheet, facing, ground, block, rect, box, masonry, courses, battlements, spire, gable, banner, dice, lamp, crate, barrel, planks, STONE, STONE_LIGHT, STONE_DARK, MORTAR, ROOF, ROOF_LIGHT, TIMBER, TIMBER_LIGHT } from "./parts.mjs";

const SPAN = 218, SPRING = -230, RISE = 128, DEPTH = 122;
const bow = (n = 10) => Array.from({ length: n + 1 }, (_v, i) => { const a = (i / n) * Math.PI; return [-Math.cos(a) * SPAN, SPRING - Math.sin(a) * RISE]; });
/** Eight tiles wide, two deep: the caravans' arch with a lamp-lit gallery over it, and two towers. */
export function gatehouse() {
  const parts = [], top = -440;
  // Over the arch: the wall between the curve and the parapet, front, back and underside.
  const curve = bow();
  for (let i = 0; i < curve.length - 1; i++) {
    const [x0, y0] = curve[i], [x1, y1] = curve[i + 1];
    for (const s of [-1, 1]) {
      parts.push(facing([[x0, y0, s * DEPTH], [x1, y1, s * DEPTH], [x1, top, s * DEPTH], [x0, top, s * DEPTH]], [0, 0, s], STONE));
      const k = 1.17, o = [[x0, y0], [x1, y1]].map(([x, y]) => [x * k, SPRING + (y - SPRING) * k * 1.08]);
      parts.push(facing([[x0 + 1, y0, s * (DEPTH + 7)], [x1 - 1, y1, s * (DEPTH + 7)], [o[1][0] - 1, o[1][1], s * (DEPTH + 7)], [o[0][0] + 1, o[0][1], s * (DEPTH + 7)]], [0, 0, s], i % 2 ? STONE_LIGHT : "#c9bb9c"));
    }
    parts.push(facing([[x0, y0, -DEPTH - 7], [x1, y1, -DEPTH - 7], [x1, y1, DEPTH + 7], [x0, y0, DEPTH + 7]], [-(x0 + x1), 400, 0], i % 2 ? "#6f6453" : "#7d715e"));
  }
  const key = box([-20, -350, -DEPTH - 14], [20, -404, DEPTH + 14], K.BRASS);
  // The gallery: a row of lit windows under the roof.
  parts.push(box([-SPAN - 12, top, -DEPTH - 12], [SPAN + 12, top - 14, DEPTH + 12], STONE_LIGHT), box([-SPAN + 4, top - 14, -DEPTH + 14], [SPAN - 4, top - 118, DEPTH - 14], ["#5c4a36", "#a08a68", "#8f7a5b"]));
  for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
    const x = -174 + i * 58, z = s * (DEPTH - 14), q = (w, y0, y1, dz, col) => facing([[x - w, y0, z + s * dz], [x + w, y0, z + s * dz], [x + w, y1, z + s * dz], [x - w, y1, z + s * dz]], [0, 0, s], col);
    parts.push(box([x - 29 - 3, top - 14, z - 3], [x - 29 + 3, top - 118, z + 3], TIMBER), q(17, top - 36, top - 96, 1.5, TIMBER), q(13, top - 40, top - 92, 2.5, i % 2 ? "#f0b545" : "#ffd27a"), q(1.6, top - 40, top - 92, 3.5, TIMBER), q(13, top - 64, top - 68, 3.5, TIMBER));
  }
  parts.push(at(gable(SPAN + 14, DEPTH + 26, top - 116, top - 226, [ROOF, ROOF_LIGHT, "#873d32"]), 0));
  // Two towers; the right-hand one is the watchtower.
  for (const [s, high] of [[-1, 480], [1, 620]]) {
    const x0 = Math.min(s * SPAN, s * 482), x1 = Math.max(s * SPAN, s * 482), z = 136, mid = (x0 + x1) / 2;
    parts.push(masonry([x0 - 8, 0, -z - 8], [x1 + 8, -46, z + 8], { seed: 30 + s, base: STONE_DARK, row: 23, stone: 66, cols: [STONE, "#8c7f69", "#6d6250"] }), masonry([x0, -46, -z], [x1, -high, z], { seed: 40 + s, row: 36, stone: 72, some: 0.34 }));
    parts.push(box([x0 - 12, -high, -z - 12], [x1 + 12, -high - 16, z + 12], STONE_LIGHT), battlements([x0 - 12, -high - 16, -z - 12], [x1 + 12, -z + 2]), battlements([x0 - 12, -high - 16, z - 2], [x1 + 12, z + 12]), battlements([x0 - 12, -high - 16, -z - 12], [x0 + 2, z + 12]), battlements([x1 - 2, -high - 16, -z - 12], [x1 + 12, z + 12]));
    // Slits and a door.
    for (const [y, f] of [[-190, -1], [-330, -1], [-190, 1], [-330, 1]]) if (high > 500 || y > -300) parts.push(facing([[mid - 9, y, f * (z + 2.4)], [mid + 9, y, f * (z + 2.4)], [mid + 9, y - 52, f * (z + 2.4)], [mid - 9, y - 52, f * (z + 2.4)]], [0, 0, f], "#2a221b"));
    parts.push(S.join([-1, 1].map((f) => S.join(facing([[mid - 34, -8, f * (z + 10)], [mid + 34, -8, f * (z + 10)], [mid + 34, -92, f * (z + 10)], [mid, -122, f * (z + 10)], [mid - 34, -92, f * (z + 10)]], [0, 0, f], TIMBER), [-14, 14].map((x) => facing([[mid + x - 11, -10, f * (z + 11.5)], [mid + x + 11, -10, f * (z + 11.5)], [mid + x + 11, -90, f * (z + 11.5)], [mid + x - 11, -90, f * (z + 11.5)]], [0, 0, f], TIMBER_LIGHT))))));
    // Lamps either side of the arch.
    for (const f of [-1, 1]) parts.push(S.tube([[s * (SPAN + 34), -196, f * z], [s * (SPAN + 34), -204, f * (z + 26)]], 3.5, K.IRON, 5), K.lantern([s * (SPAN + 34), -168, f * (z + 26)], K.FLAME, K.BRASS, 1.9));
  }
  // The watch: a roofed lookout with a fire in it.
  const mx = 350, base = -636;
  parts.push([[-96, -96], [96, -96], [-96, 96], [96, 96]].map(([x, z]) => box([mx + x - 9, base, z - 9], [mx + x + 9, base - 112, z + 9], TIMBER)), at(spire([[0, 176], [-46, 126], [-120, 58], [-176, 3]], 4, [ROOF, ROOF_LIGHT, "#873d32"]), mx, base - 108, 0), K.lantern([mx, base - 40, 0], K.FLAME, K.BRASS, 3.4), S.tube([[mx, base - 280, 0], [mx, base - 370, 0]], [4, 3], TIMBER, 5), S.gem([mx, base - 378, 0], 7, 10, K.GOLD, 6));
  parts.push(at(spire([[0, 176], [-40, 122], [-104, 48], [-134, 3]], 4, [ROOF, ROOF_LIGHT, "#873d32"]), -350, -520, 0), [[-104, -104], [104, -104], [-104, 104], [104, 104]].map(([x, z]) => box([-350 + x - 8, -496, z - 8], [-350 + x + 8, -524, z + 8], TIMBER)), S.tube([[-350, -648, 0], [-350, -756, 0]], [4, 3], TIMBER, 5), S.gem([-350, -762, 0], 7, 10, K.GOLD, 6), S.tube([[0, -660, 0], [0, -790, 0]], [4, 3], TIMBER, 5), S.gem([0, -796, 0], 7, 10, K.GOLD, 6));
  // The kingdoms' banners, on both faces.
  for (const deg of [0, 180]) parts.push(S.turn(S.join(at(banner("tide", 104, 196, { both: false }), -350, -452, -150), at(banner("moon", 104, 214, { both: false }), 350, -560, -150), at(banner("sun", 118, 128, { both: false }), 0, top + 2, -142)), "y", deg));
  return S.join(parts, key);
}
/** The flags on the gatehouse roofs: three strips each, for the wind. */
export const roofFlag = (col = REALM.sun.dark, trim = K.GOLD) => S.join([0, 1, 2].map((i) => sheet([[i * 34, 4 + i * 3, 0], [(i + 1) * 34, 7 + i * 3, 0], [(i + 1) * 34, 45 - i * 4, 0], [i * 34, 48 - i * 4, 0]], i === 1 ? trim : col, true)));

/** Four tiles of the yard's wall, its inner face to -z, with a lamp. */
export function wall({ seed = 60, flag = null } = {}) {
  const parts = [masonry([-256, 0, -26], [256, -34, 26], { seed, base: STONE_DARK, row: 17, stone: 60, cols: [STONE, "#8c7f69"] }), masonry([-256, -34, -20], [256, -176, 20], { seed: seed + 9, row: 28, stone: 58, some: 0.3 }), box([-256, -176, -28], [256, -188, 28], STONE_LIGHT), battlements([-256, -188, -28], [256, 28], { tooth: 38, gap: 28, high: 24 })];
  for (const x of [-222, 222]) parts.push(masonry([x - 22, 0, -38], [x + 22, -164, -18], { seed: seed + x, row: 27, stone: 44, some: 0.3 }), sheet([[x - 22, -164, -38], [x + 22, -164, -38], [x + 22, -178, -26], [x - 22, -178, -26]].reverse(), STONE_LIGHT, true));
  if (flag) parts.push(S.move(banner(flag, 74, 108, { both: false }), 0, -170, -30)); else parts.push(S.tube([[0, -128, -20], [0, -134, -44]], 3, K.IRON, 5), K.lantern([0, -104, -44], K.FLAME, K.IRON, 1.7));
  return S.join(parts);
}
/** A squat round tower where walls meet. */
export const turret = () => S.join(S.lathe([[0, 92], [-34, 86], [-40, 76], [-250, 72], [-262, 88], [-290, 88]], ({ row, col }) => (row === 0 || row === 4 ? STONE_LIGHT : (row * 3 + col) % 4 ? STONE : STONE_DARK), 10, { facet: true }), at(spire([[0, 104], [-44, 66], [-120, 3]], 8), 0, -288, 0), S.gem([0, -412, 0], 6, 10, K.GOLD, 6));
/** A low wall for the south side, where the view comes from: four tiles. */
export function lowWall() {
  return S.join(masonry([-256, 0, -20], [256, -58, 20], { seed: 81, row: 28, stone: 56, some: 0.5 }), box([-256, -58, -27], [256, -68, 27], STONE_LIGHT), [-256, 256].map((x) => S.join(masonry([x - 24, 0, -28], [x + 24, -84, 28], { seed: 90 + x, row: 27, stone: 40 }), box([x - 30, -84, -34], [x + 30, -94, 34], STONE_LIGHT), S.gem([x, -106, 0], 13, 14, STONE, 6))));
}
/** The loading dock: a plank stage three tiles by five with a roof on posts and the goods under it. */
export function loadingDock() {
  const d = dice(12), parts = [], w = 184, l = 300, up = -38;
  for (let i = 0; i < 12; i++) { const z = -l + (i * l * 2) / 12; parts.push(box([-w, up + 10, z + 1], [w, up, z + 48], [d.pick([TIMBER_LIGHT, "#8f6536", "#77502a", "#98703f"]), TIMBER, TIMBER])); }
  parts.push(box([-w + 6, 0, -l + 6], [w - 6, up + 10, l - 6], "#3a2a1b"));
  for (const x of [-w + 8, 0, w - 8]) for (const z of [-l + 8, l - 8]) parts.push(box([x - 9, 4, z - 9], [x + 9, up + 6, z + 9], TIMBER));
  // The roof stands over the back half only, so the goods stay in sight.
  for (const [x, z] of [[-w + 14, -20], [w - 14, -20], [-w + 14, l - 14], [w - 14, l - 14]]) parts.push(box([x - 8, up, z - 8], [x + 8, up - 208, z + 8], TIMBER));
  parts.push(at(gable(w + 22, 178, up - 204, up - 288, ["#5d6b62", "#6d7d72", "#54615a"]), 0, 0, l / 2 - 14));
  parts.push(sheet([[-w + 14, up, l - 10], [w - 14, up, l - 10], [w - 14, up - 190, l - 10], [-w + 14, up - 190, l - 10]].reverse(), "#6b4a2b", true));
  const c = (size, x, y, z, mark, deg = 0) => at(crate(size, { mark }), x, up + y, z, deg);
  parts.push(c(74, -124, 0, 230, K.GLASS), c(74, -40, 0, 236, K.EMBER, 4), c(74, 46, 0, 232, K.VIOLET, -3), c(66, -88, -74, 234, K.EMBER, 8), c(66, 8, -74, 232, K.GLASS, -6), c(54, 126, 0, 236, null, 10), c(58, -128, 0, 146, null, -6), c(46, -126, -58, 148, K.VIOLET, 14));
  parts.push(at(barrel(25, 62), 122, up, 168), at(barrel(25, 62, "#2c6f78", K.BRASS), 74, up, 150), at(barrel(22, 54), 126, up, 106), K.sack(27, [-60, up, 138], "#b59b6d"), K.sack(24, [-24, up, 158], "#a78a5b"), K.sack(25, [-40, up, 104], "#c0a677"));
  parts.push(c(50, -132, 0, -10, K.EMBER, 12), K.sack(23, [-130, up, -62], "#b59b6d"));
  // Steps to the front.
  parts.push(box([40, 0, -l - 44], [130, -13, -l], [TIMBER_LIGHT, TIMBER, TIMBER]), box([40, 0, -l - 22], [130, -26, -l], [TIMBER_LIGHT, TIMBER, TIMBER]));
  parts.push(K.lantern([w - 14, up - 150, -34], K.FLAME, K.IRON, 1.7), K.lantern([-w + 14, up - 150, -34], K.FLAME, K.IRON, 1.7));
  return S.join(parts);
}
/** The crane beside the bays; its hook and load are `craneLoad`. It reaches out along +x. */
export function crane() {
  const wheel = S.join(hoopY(46, 5, TIMBER), Array.from({ length: 4 }, (_v, i) => S.turn(S.tube([[0, 0, -44], [0, 0, 44]], 3, TIMBER_LIGHT, 4), "x", i * 45)), S.tube([[-12, 0, 0], [12, 0, 0]], 8, K.IRON, 7));
  return S.join(S.lathe([[0, 56], [-16, 52], [-22, 40]], ({ col }) => (col % 2 ? STONE : STONE_DARK), 9), box([-13, -14, -13], [13, -300, 13], [TIMBER_LIGHT, TIMBER, TIMBER]), S.tube([[-60, -248, 0], [0, -296, 0], [214, -322, 0]], [8, 9, 7], TIMBER_LIGHT, 5), S.tube([[8, -190, 0], [120, -304, 0]], 6.5, TIMBER, 5), S.tube([[-60, -250, 0], [-10, -120, 0]], 2, K.ROPE, 4), box([-78, -226, -20], [-44, -266, 20], STONE_DARK), S.tube([[-8, -300, 0], [212, -334, 0]], 1.8, K.ROPE, 4), S.move(S.turn(S.lathe([[-5, 9], [5, 9]], K.IRON, 8), "x", 90), 212, -326, 0), at(wheel, -26, -92, 0), S.lathe([[-300, 17], [-310, 17], [-326, 1]], ROOF, 6));
}
const hoopY = (r, t, col) => K.hoop(r, t, col, { points: 12 });
export const craneLoad = () => S.join(S.tube([[0, 0, 0], [0, 96, 0]], 1.8, K.ROPE, 4), S.gem([0, 98, 0], 6, 8, K.IRON, 5), [[-30, -30], [30, -30], [-30, 30], [30, 30]].map(([x, z]) => S.tube([[0, 100, 0], [x, 132, z]], 1.5, K.ROPE, 3)), S.move(S.join(box([-38, 0, -38], [38, -7, 38], TIMBER), at(crate(42, { mark: K.GLASS }), -14, -7, 6), K.sack(15, [20, -7, -14]), at(barrel(12, 30), 22, -7, 20)), 0, 178, 0));
/** Crates waiting beside a bay whose caravan is home with goods for you. */
export const goods = () => S.join(at(crate(52, { mark: K.EMBER }), 0, 0, 26), at(crate(44, { mark: K.GLASS }), 4, -52, 26, 14), K.sack(21, [-14, 0, -26]), K.sack(17, [20, 0, -22], "#a78a5b"));
