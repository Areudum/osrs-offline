// The machines' court, the paddocks and the smuggler's corner.
import { S, K, REALM, at, round, sheet, facing, ground, block, rect, box, dice, rock, masonry, crate, barrel, planks, line, lamp, STONE, STONE_LIGHT, STONE_DARK, MORTAR, TIMBER, TIMBER_LIGHT } from "./parts.mjs";

const COPPER = "#a9623a", HUSH = "#a071ff", CLOTH = "#34293f", CLOTH_2 = "#463653";
/** The place a machine stands on: two tiles square, brass edged, a plaque to the front. */
export function plinth(realm = "sun") {
  const c = REALM[realm], a = 118, cut = (r, k = 26) => [[-r, -r + k], [-r + k, -r], [r - k, -r], [r, -r + k], [r, r - k], [r - k, r], [-r + k, r], [-r, r - k]];
  const parts = [block(cut(a + 6), 0, -9, STONE_DARK, "#66594a"), block(cut(a - 3), -9, -21, STONE_LIGHT, (i) => (i % 2 ? STONE : "#94866d")), ground(cut(a - 14, 22), -22, K.BRASS), ground(cut(a - 20, 20), -23, "#7c6e5a")];
  for (let i = 0; i < 8; i++) parts.push(S.turn(ground([[-20, -30], [0, -84], [20, -30], [0, -18]], -24, i % 2 ? c.dark : c.light), "y", i * 45));
  parts.push(facing([[-34, -10, -a - 0.5], [34, -10, -a - 0.5], [34, -20, -a - 0.5], [-34, -20, -a - 0.5]], [0, 0, -1], K.BRASS_LIGHT));
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(S.gem([x * (a - 13), -27, z * (a - 13)], 7, 9, c.glow, 5));
  return S.join(parts);
}
/** Under wraps: what stands on a plinth whose machine you don't own yet. */
export function covered() {
  const d = dice(21), rough = (y, r, k = 0.1) => S.oval(y, r, r, 10, { bend: () => d.between(1 - k, 1 + k) });
  const cloth = S.loft([rough(0, 72, 0.1), rough(-34, 60, 0.07), rough(-78, 52, 0.05), rough(-112, 42, 0.12), rough(-134, 20, 0.2), rough(-144, 4)], ({ row, col }) => (row === 1 && col % 5 === 0 ? "#8a7a55" : ["#a5946b", "#8f7f5b", "#b5a479"][(row + col) % 3]), { facet: true });
  const tag = S.join(box([-19, -58, -64], [19, -88, -59], TIMBER_LIGHT), facing([[-5, -64, -65], [5, -64, -65], [5, -70, -65], [-5, -70, -65]], [0, 0, -1], "#2e2318"), facing([[-7, -73, -65], [7, -73, -65], [4, -84, -65], [-4, -84, -65]], [0, 0, -1], "#2e2318"));
  return S.join(cloth, S.move(S.scale(S.turn(K.hoop(57, 3, K.ROPE, { points: 10 }), "x", 90), 1), 0, -56, 0), tag);
}
/** The court's heart: a great copper gear on a pillar with pipes along the ground to every plinth. */
export function engine() {
  const parts = [S.lathe([[0, 66], [-14, 62], [-18, 46]], ({ col }) => (col % 2 ? STONE : STONE_DARK), 10), S.lathe([[-16, 42], [-96, 38], [-104, 45], [-116, 45], [-124, 30], [-140, 12], [-172, 10], [-178, 15], [-186, 15]], ({ row }) => (row === 2 || row === 1 || row === 7 ? K.BRASS : COPPER), 11), S.move(S.turn(S.lathe([[6, 21], [-6, 21]], K.BRASS_LIGHT, 11), "x", 90), 0, -66, -40), S.move(S.turn(S.lathe([[0, 17], [-9, 17]], "#efe6cf", 11), "x", 90), 0, -66, -38), S.tube([[0, -66, -49], [8, -77, -49]], 1.8, K.MAROON, 4)];
  for (const a of [40, 160, 280]) parts.push(S.turn(S.join(S.tube([[34, -40, 0], [58, -40, 0], [62, -20, 0], [62, 0, 0]], 7, COPPER, 6), S.move(S.lathe([[0, 11], [-5, 11]], K.BRASS, 6), 62, 0, 0)), "y", a));
  parts.push(S.tube([[26, -110, 10], [44, -128, 14], [44, -196, 14]], 8, COPPER, 6), S.move(S.lathe([[0, 12], [-8, 12]], K.BRASS, 7), 44, -194, 14));
  return S.join(parts);
}
/** A gear lying flat, `r` across half; it turns about its middle. */
export const gear = (r = 60, teeth = 10, col = K.BRASS, light = K.BRASS_LIGHT) => S.join(S.lathe([[6, r * 0.8], [-6, r * 0.8]], col, teeth * 2, { caps: false }), ground(S.oval(0, r * 0.8, r * 0.8, teeth * 2).map(([x, , z]) => [x, z]), -6, light), ground(S.oval(0, r * 0.55, r * 0.55, 10).map(([x, , z]) => [x, z]), -7, COPPER), S.lathe([[-6, r * 0.2], [-16, r * 0.16]], K.IRON, 7), Array.from({ length: teeth }, (_v, i) => S.turn(box([-r * 0.11, 6, r * 0.74], [r * 0.11, -6, r], col), "y", (i * 360) / teeth)), Array.from({ length: 8 }, (_v, i) => S.turn(ground(rect(-r * 0.04, r * 0.18, r * 0.04, r * 0.52), -8, light), "y", i * 45)));
/** Copper pipes and a small gear along the court's floor: a flat strip of `l` tiles. */
export function pipes(l = 4) {
  const h = l * 64, parts = [ground(rect(-h, -20, h, 20), -2, "#5f5444")];
  for (const z of [-9, 7]) parts.push(S.tube([[-h, -8, z], [h, -8, z]], 5, z > 0 ? K.BRASS : COPPER, 6));
  for (let i = 0; i <= l; i++) parts.push(box([-h + i * 128 - 5, 0, -17], [-h + i * 128 + 5, -14, 15], "#6b5440"));
  return S.join(parts);
}
/** One tile of paddock fence along x, in a kingdom's colours. */
export function fence(realm = "sun") {
  const c = REALM[realm], wood = realm === "moon" ? ["#7f8bab", "#aeb9d2"] : realm === "tide" ? ["#4f5a55", "#7a8a80"] : [TIMBER, "#a3713e"];
  return S.join([-60, 60].map((x) => S.join(box([x - 7, 0, -7], [x + 7, -66, 7], wood[0]), S.gem([x, -72, 0], 8, 9, c.trim, 5))), [-22, -46].map((y) => box([-64, y, -3.5], [64, y - 10, 3.5], [wood[1], wood[0], wood[0]])), sheet([[-12, -58, -5], [12, -58, -5], [12, -34, -5], [0, -24, -5], [-12, -34, -5]].reverse(), c.light, true));
}
/** A trough and a heap of feed. */
export const trough = (realm = "sun") => S.join(box([-44, -6, -16], [44, -30, 16], realm === "moon" ? ["#aeb9d2", "#7f8bab", "#66718f"] : [K.WOOD_LIGHT, K.WOOD, K.WOOD_DARK]), ground(rect(-39, -12, 39, 12), -31, realm === "moon" ? K.ICE : realm === "tide" ? "#3a9fb0" : "#c9a955"), [-34, 34].map((x) => box([x - 5, 0, -19], [x + 5, -33, 19], "#574330")), realm === "sun" ? S.gem([0, -30, 0], 26, 12, "#dabd6d", 7) : null);
/** A flat pool of water, moss or ice, with stones round it: two tiles by two. */
export function pond(realm = "tide") {
  const d = dice(realm.length * 9), ring = (r) => Array.from({ length: 12 }, (_v, i) => { const a = (i / 12) * 6.283; return [Math.sin(a) * r, Math.cos(a) * r * 0.86]; }), cols = realm === "moon" ? ["#dfeaf3", "#c3d3e4", "#aebfd4"] : ["#7f837a", "#6b6f69", "#8f938a"];
  return S.join(ground(ring(104), -2, realm === "moon" ? "#86bfe0" : "#256f7d"), ground(ring(82), -3, realm === "moon" ? "#a9d9f0" : "#2f8f9c"), ground(ring(48), -4, realm === "moon" ? "#c9ebfb" : "#46aab3"), ring(106).map(([x, z], i) => at(rock(d.between(13, 22), d.between(9, 19), cols, i + 3, 6), x, 2, z)));
}

/** The smuggler's lean-to: a patched awning over goods nobody should ask about. Three tiles by two. */
export function hideout() {
  const parts = [], poles = [[-176, -96, -150], [176, -96, -138], [-176, 108, -214], [176, 108, -204]];
  for (const [x, z, y] of poles) parts.push(S.tube([[x, 0, z], [x * 0.98, y, z]], 6, "#3e2e22", 5));
  const P = (i, k) => { const t = i / 6, u = k / 3, [a, b, c, d] = poles, y = (a[2] * (1 - t) + b[2] * t) * (1 - u) + (c[2] * (1 - t) + d[2] * t) * u; return [-184 + 368 * t, y + Math.sin(t * Math.PI) * 14 + Math.sin(u * Math.PI) * 18, -114 + 230 * u]; };
  for (let i = 0; i < 6; i++) for (let k = 0; k < 3; k++) parts.push(sheet([P(i, k), P(i + 1, k), P(i + 1, k + 1), P(i, k + 1)], (i * 5 + k * 3) % 7 === 0 ? "#6a4b7c" : (i + k) % 2 ? CLOTH : CLOTH_2, true));
  for (let i = 0; i < 6; i++) { const a = P(i, 0), b = P(i + 1, 0); parts.push(sheet([a, b, [b[0], b[1] + 12, b[2]], [(a[0] + b[0]) / 2, a[1] + 28 + (i % 3) * 8, a[2]], [a[0], a[1] + 12, a[2]]], i % 2 ? "#5a3f6b" : CLOTH, true)); }
  parts.push([[-120, -150], [10, -140], [132, -146]].map(([x, y], i) => S.join(S.tube([[x, y + 4, -104], [x, y + 26, -104]], 1.2, K.ROPE, 3), K.lantern([x, y + 58 + (i % 2) * 8, -104], HUSH, "#4b4358", 1.6))));
  // A counter of planks on barrels with his wares, and covered heaps behind it.
  parts.push(at(barrel(23, 52), -92, 0, -40), at(barrel(23, 52), 70, 0, -40), box([-124, -52, -66], [104, -59, -14], ["#5b4432", "#46341f", "#3a2b1c"]), sheet([[-60, -60, -67], [30, -60, -67], [30, -26, -67], [-15, -14, -67], [-60, -26, -67]].reverse(), "#5a3f6b", true), ground(rect(-60, -66, 30, -14), -60.4, "#6a4b7c"));
  parts.push([["#7fe36b", -46], [HUSH, -22], ["#ff6d8d", 2]].map(([c, x]) => at(S.lathe([[0, 6], [-10, 8], [-18, 3], [-25, 3], [-27, 4]], ({ row }) => (row < 2 ? c : "#cfc7da"), 6), x, -60, -40)), S.gem([72, -72, -36], 11, 13, HUSH, 6), at(S.lathe([[0, 14], [-5, 11]], K.BRASS, 7), 72, -59, -36));
  const heap = (seed, w, h, l) => { const d = dice(seed); return S.loft([0, 0.45, 0.85, 1].map((t, r) => S.oval(-h * t, w * [1, 0.92, 0.7, 0.16][r], l * [1, 0.92, 0.7, 0.16][r], 8, { bend: () => d.between(0.88, 1.1) })), ({ row, col }) => ((row + col) % 3 ? CLOTH_2 : CLOTH), { facet: true }); };
  parts.push(at(heap(2, 66, 92, 48), -96, 0, 60), at(heap(5, 58, 74, 46), 98, 0, 56), at(crate(48, { mark: HUSH }), 6, 0, 66, 9), at(crate(36, { mark: HUSH }), 10, -48, 68, -14), S.tube([[-160, -30, 32], [-96, -90, 12], [-34, -30, 32]], 2.2, K.ROPE, 4));
  return S.join(parts);
}
/** A hook with a purple lamp: the sign that somebody is trading. */
export const hushLamp = () => S.join(S.tube([[0, 0, 0], [2, -120, 0], [16, -146, 0], [36, -142, 0]], [6, 5, 4, 3], "#3e2e22", 5), S.lathe([[0, 13], [-9, 9]], "#4d4a52", 6), K.lantern([36, -112, 0], HUSH, "#4b4358", 1.75), at(barrel(17, 40, "#4d3a2b"), -30, 0, 14), K.sack(15, [-26, 0, -20], "#4f4459", "#6a4b7c"));
/** Ragged cloth hung over the way into the alley. */
export function curtain() {
  const parts = [S.tube([[-140, -214, 0], [0, -206, 0], [140, -214, 0]], 5, "#3e2e22", 5)];
  for (let i = 0; i < 8; i++) { const x = -132 + i * 33, l = 62 + ((i * 37) % 5) * 13, m = i === 3 || i === 4 ? 0.6 : 1; parts.push([0, 1].map((k) => sheet([[x, -210 + (k * l * m) / 2, k * 4], [x + 31, -210 + (k * l * m) / 2, k * 4], [x + 29, -210 + ((k + 1) * l * m) / 2, (k + 1) * 4], [x + 3, -210 + ((k + 1) * l * m) / 2, (k + 1) * 4]], [CLOTH, CLOTH_2, "#5a3f6b"][(i + k) % 3], true))); }
  return S.join(parts, S.tube([[0, -206, 0], [0, -160, 0]], 1.3, K.ROPE, 3), K.lantern([0, -126, 0], HUSH, "#4b4358", 1.6));
}
/** The board with the news of the roads: two tiles wide. */
export function newsBoard() {
  const parts = [S.both(S.join(S.tube([[100, 0, 0], [100, -190, 0]], 8, TIMBER, 6), S.gem([100, -200, 0], 9, 12, K.GOLD, 6))), box([-100, -62, -6], [100, -164, 6], ["#8f6536", "#7a5128", TIMBER]), box([-108, -58, -9], [108, -66, 9], TIMBER_LIGHT), box([-108, -160, -9], [108, -168, 9], TIMBER_LIGHT)];
  for (const s of [-1, 1]) { const q = [[-128, -176, 0], [128, -176, 0], [120, -166, s * 30], [-120, -166, s * 30]]; parts.push(sheet(q, "#7a3329", true)); }
  const note = (x, y, w, h, col, tilt, mark) => S.move(S.turn(S.join(facing([[-w, -h, -8], [w, -h, -8], [w, h, -8], [-w, h, -8]], [0, 0, -1], col), [-0.5, -0.1, 0.3, 0.6].map((t) => facing([[-w * 0.7, h * t - 1.3, -9], [w * (t > 0.5 ? 0.2 : 0.7), h * t - 1.3, -9], [w * (t > 0.5 ? 0.2 : 0.7), h * t + 1.3, -9], [-w * 0.7, h * t + 1.3, -9]], [0, 0, -1], "#8a7a5e")), S.gem([0, -h + 4, -10], 3.6, 3.6, mark, 5)), "z", tilt), x, y, 0);
  parts.push(note(-66, -112, 24, 34, "#efe3c2", -4, REALM.tide.light), note(-10, -118, 26, 30, "#e6d6ab", 3, K.EMBER), note(50, -110, 24, 36, "#efe3c2", -2, REALM.moon.light), note(84, -136, 11, 14, "#d9e6ea", 8, K.GOLD));
  return S.join(parts, S.both(K.lantern([114, -140, 0], K.FLAME, K.BRASS, 1.5)), at(crate(34, { mark: null }), 74, 0, 22, 12));
}
/** Dark rocks that shut the cove in, three tiles long; `h` is how high. */
export function cliff(h = 190, seed = 5) {
  const d = dice(seed + 100), cols = ["#4a4750", "#3b3941", "#58545e", "#454049"];
  return S.join(Array.from({ length: 5 }, (_v, i) => at(rock(d.between(56, 74), h * d.between(0.62, 1), cols, seed * 9 + i, 7), -152 + i * 76, 10, d.between(-10, 10), d.between(0, 50))), [-90, 60].map((x, i) => at(rock(24, 26, cols, seed + i, 6), x, 2, -58)), S.gem([20, -12, -62], 6, 12, HUSH, 5), S.gem([32, -7, -58], 4, 8, "#c9a8ff", 5));
}
