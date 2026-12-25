// What the kingdoms and the smuggler sell, at bag size. Each: [name, set, shape, icon angles].
// Drawn to sit among OSRS items: one clear outline, two or three quiet colours, smooth shading, and no more
// than about 200 faces. An icon is 32 pixels: anything thinner than 2 units of about 50 is lost in it.
// Judge a change with compare.ts, which puts every icon at its real size under real items.
import { S, box } from "./kit.mjs";

const CORK = "#8a6a3c", PAPER = "#d9c795", PAPER_DARK = "#b39c66", LEATHER = "#6b4726", WOOD = "#75512c", WOOD_DARK = "#4c341c";
const GOLD = "#cf9c26", GOLD_DARK = "#94691b", SILVER = "#a9aebb", SILVER_DARK = "#747a8a", IRON = "#63656b", BLACK = "#29262a";
const TEAL = "#2b7f83", TEAL_DARK = "#1c5358", FOAM = "#a3d6cd", PEARL = "#e2ddd2", EMBER = "#d9571b", FLAME = "#f2a92c", RED = "#8f241f";
const NAVY = "#2b3468", ICE = "#8fc4de", ICE_DARK = "#5390ba", SNOW = "#e4eef2", MOON = "#e9e2b4", GREEN = "#4c8a3a", PURPLE = "#7a3fa8";

const at = (s, x, y, z = 0) => S.move(s, x, y, z);
const lathe = (profile, col, n = 8, options) => S.lathe(profile, col, n, options);
const ball = (r, c, n = 8) => lathe([[-r, 0], [-r * 0.75, r * 0.66], [0, r], [r * 0.75, r * 0.66], [r, 0]], c, n);
/** A plate drawn in z-y, turned to face the front; a round disc that does; and both ways round. */
const front = (s) => S.turn(s, "y", 90), facing = (s) => S.turn(s, "x", 90);
const flat = (outline, thick, col, rim = col) => front(S.plate(outline, thick, col, { rim, edge: 0.6 }));
const disc = (r, thick, col, n = 12) => facing(lathe([[thick, r * 0.94], [thick * 0.5, r], [-thick * 0.5, r], [-thick, r * 0.9]], col, n));
const around = (count, make, from = 0) => S.join(Array.from({ length: count }, (_v, i) => S.turn(make(i), "y", from + (i * 360) / count)));
const ring = (r, thick, col, n = 10) => front(S.tube(Array.from({ length: n + 1 }, (_v, i) => [0, -Math.cos((i / n) * 6.2832) * r, Math.sin((i / n) * 6.2832) * r]), thick, col, 4, { caps: false }));
/** A crescent facing the front, open at the top. */
const crescent = (r, wide, col, n = 8) => front(S.loft(Array.from({ length: n + 1 }, (_v, i) => {
  const a = -2.25 + (i / n) * 4.5, t = Math.max(0.04, Math.cos((a / 2.25) * 1.5));
  return [0, 1, 2, 3].map((k) => { const b = (k / 4) * 6.2832; return [Math.sin(b) * wide * 0.7 * t, Math.cos(a) * (r + Math.cos(b) * wide * t), Math.sin(a) * (r + Math.cos(b) * wide * t)]; });
}), col));
const flame = (k, inner = FLAME, outer = EMBER) => S.scale(S.join(lathe([[0, 4], [-5, 8], [-12, 6], [-19, 2.4], [-25, 0]], outer, 6), at(lathe([[0, 3], [-5, 5], [-11, 3], [-15, 0]], inner, 5), 0, 0, -4)), k);

/** Overloads: a round bottle, full to the shoulder. The colour says which. */
const overload = (liquid, collar) => S.join(lathe([[0, 10], [-4, 15], [-12, 16.5], [-20, 12], [-25, 6]], liquid, 9), lathe([[-25, 6], [-28, 7.4], [-31, 6]], collar, 8), lathe([[-31, 4.6], [-38, 5.4]], CORK, 7));
/** Endless flasks: a two-handled jug on a foot. */
const endless = (liquid, metal) => S.join(lathe([[0, 10], [-3, 9], [-7, 3.6]], metal, 8), lathe([[-7, 5], [-14, 14], [-23, 16], [-31, 11], [-36, 6]], liquid, 9), lathe([[-36, 6.4], [-44, 5], [-47, 9]], metal, 8), S.both(S.tube([[7, -43, 0], [19, -41, 0], [21, -30, 0], [14, -20, 0]], 1.9, metal, 4)));
/** One poured bar, with what's special about it on top. */
const bar = (col, top) => S.join(S.loft([[0, 14, 24], [-9, 10, 20]].map(([y, w, l]) => [[w, y, l], [w, y, -l], [-w, y, -l], [-w, y, l]]), col, { facet: true }), top);
/** Enchantments: a pointed tablet with its kingdom's sign. */
const tablet = (stone, sign) => S.join(flat([[-15, 4], [-15, -28], [-8, -38], [8, -38], [15, -28], [15, 4], [8, 12], [-8, 12]], 4, stone), at(sign, 0, -13, -4.6));
const waveSign = S.join([-8, 4].map((y) => at(front(S.tube([[0, 3, -11], [0, -3, -6], [0, 3, 0], [0, -3, 6], [0, 3, 11]], 2.4, FOAM, 4)), 0, y)));
const flameSign = S.join(flat([[-8, 8], [-9, -2], [-3, -9], [1, -19], [7, -7], [9, 1], [7, 9], [0, 13]], 1.6, FLAME));
const frostSign = S.join([0, 60, 120].map((a) => S.turn(box([-1.8, -14, -1], [1.8, 14, 1], SNOW), "z", a)));
const book = (cover, edge, sign) => S.join(box([-15, 0, -20], [15, -2.6, 20], cover), box([-13, -2.6, -20.6], [15.6, -8, 20.6], PAPER), box([-15, -8, -20], [15, -10.6, 20], cover), box([-17, 0, -21], [-12, -11, 21], edge), at(sign, 1, -10.8));

// ---------------------------------------------------------------- money and goods to sell on
const pearls = S.join(at(ball(10, "#e2e2e2", 9), -9, -10, 0), at(ball(9, "#d6cccc", 9), 10, -9, 0), at(ball(8.4, "#eeeeee", 9), 1, -22, 5), at(ball(6, "#eeeeee", 8), 1, -6, -12));
const cinder = S.loft([S.oval(0, 8, 7, 6), S.oval(-7, 11, 10, 6), S.oval(-13, 6, 6, 6)], ({ row, col }) => (row && col % 2 ? EMBER : BLACK), { facet: true });
const cinders = S.join(at(cinder, -11, 0, 2), at(S.turn(cinder, "y", 40), 11, 0, 0), at(S.turn(cinder, "y", 20), 0, -11, 2));
const mark = disc(13, 2.4, SILVER, 10);
const moonmarks = S.join(at(S.turn(mark, "y", 8), 9, -18, 5), at(mark, -4, -12, 0), at(S.turn(crescent(5.4, 2.6, NAVY, 6), "z", 70), -4, -12, -3.2));
const shard = (h, r, c) => S.loft([S.oval(0, r * 0.8, r * 0.5, 6), S.oval(-h * 0.35, r, r * 0.6, 6), S.oval(-h * 0.8, r * 0.7, r * 0.45, 6), S.oval(-h, r * 0.2, r * 0.2, 6)], c);
const seaGlass = S.join(at(S.turn(shard(32, 10, "#4f9f8c"), "z", -6), -2, 0, 3), at(S.turn(shard(22, 9, "#7fb9a4"), "z", 32), 12, 0, -2), at(S.turn(shard(20, 8, "#3f7f9c"), "z", -40), -13, 0, -2));
const spices = S.join(lathe([[0, 12], [-8, 17], [-18, 15], [-21, 17], [-24, 16]], "#a58d5e", 9), lathe([[-22, 14.6], [-29, 9], [-34, 0]], "#c0571d", 9));
const frostWax = S.join(lathe([[0, 12], [-26, 10.6], [-29, 8]], ICE, 8), S.join([[-9.6, -4, 9], [3, -10, 13]].map(([x, z, l]) => S.tube([[x, -28, z], [x * 1.04, -28 + l, z * 1.06]], [2.8, 2], SNOW, 5))), at(lathe([[0, 2], [-5, 5], [-11, 3], [-17, 0]], "#4769d8", 6), 0, -30));

// ---------------------------------------------------------------- Tidewarden
const worm = (turn) => S.turn(S.tube([[-13, 0, 0], [-7, -8, 0], [0, -3, 0], [6, -11, 0], [12, -5, 0]], [1.6, 3, 3.2, 3, 1.4], "#c9708a", 5), "y", turn);
const bait = S.join(lathe([[0, 15], [-19, 17.6], [-21, 17.6]], "#77848c", 10), lathe([[-20.6, 16], [-21.2, 0]], "#3a2a1e", 10), at(worm(15), 0, -21, -5), at(worm(-150), 2, -20, 6));
const lid = (k, x0, x1, c) => S.loft([x0, x1].map((x) => [-90, -50, 0, 50, 90].map((d) => { const a = (d * Math.PI) / 180; return [x, -15 - Math.cos(a) * 12 * k, Math.sin(a) * 14 * k]; })), c);
const drownedChest = S.join(box([-21, 0, -14], [21, -15, 14], ["#3d5a50", "#46604f", "#34493e"]), lid(1, -21, 21, "#4d6a57"), S.join([-15, 15].map((x) => S.join(box([x - 2.6, 0, -15], [x + 2.6, -15, 15], GOLD_DARK), lid(1.08, x - 2.6, x + 2.6, GOLD_DARK)))), box([-4, -9, -16.5], [4, -19, -13], GOLD));
const messageBottle = S.turn(S.turn(lathe([[22, 11], [19, 14], [10, 14.6], [-10, 14.6], [-15, 12], [-20, 5.4], [-27, 5], [-28, 6.4], [-31, 6.4]], ({ row, col }) => (row === 2 && col > 2 && col < 6 ? PAPER : "#7fb7a6"), 9), "x", 90), "y", 90);
const bottle = S.join(messageBottle, S.turn(S.turn(lathe([[-32, 4], [-39, 4.6]], CORK, 7), "x", 90), "y", 90));
const tideSteel = bar("#3f7d86", S.join([-11, 0, 11].map((z) => S.tube([[-8, -9.4, z], [-3, -9.4, z - 4], [3, -9.4, z + 4], [8, -9.4, z]], 1.5, FOAM, 4))));
const cord = (d, a) => S.turn(at(box([-1.3, -Math.sqrt(289 - d * d), -1], [1.3, Math.sqrt(289 - d * d), 1], "#a38b58"), d, 0, -2), "z", a);
const treasureNet = S.turn(S.join(disc(17, 1, "#40351f"), S.join([-9, 0, 9].map((d) => [cord(d, 0), cord(d, 90)])), ring(18.6, 2.6, WOOD, 12), S.tube([[0, 18, 0], [0, 46, 0]], 3.2, WOOD, 6), at(disc(6.6, 1.6, GOLD, 8), 1, 4, -4)), "z", -45);
const crab = S.join(S.scale(ball(9, "#b8432a", 8), 1.15, 0.62, 0.8), S.both(S.join(S.tube([[8, 0, -2], [14, -3, -7]], 1.8, "#b8432a", 4), at(S.scale(ball(5.4, "#c9553a", 6), 0.8, 0.8, 1.2), 14, -5, -10))), S.both(S.gem([3.4, -7, -5], 1.8, 2.6, BLACK, 5)));
const crabPots = S.join(lathe([[0, 17], [-20, 17]], "#33261a", 10), around(9, () => box([-2.4, 0, -19], [2.4, -20, -16], "#8c6a39")), [0, -18].map((y) => lathe([[y, 19.6], [y - 4, 19.6]], "#a88450", 10)), at(S.scale(crab, 1.35), 0, -26, 0));
const seal = S.join(S.both(flat([[-3, -4], [-13, 0], [-17, 23], [-11, 19], [-6, 24]], 1.4, RED)), at(disc(18, 3, "#28517c"), 0, -17, -3), at(front(S.join(S.tube([[0, -9, 0], [0, 10, 0]], 2, GOLD, 4), S.tube([[0, -5, -6], [0, -5, 6]], 1.9, GOLD, 4), S.tube([[0, 2, -10], [0, 9, -6], [0, 11, 0], [0, 9, 6], [0, 2, 10]], [1, 2.2, 2.4, 2.2, 1], GOLD, 4))), 0, -18, -7), at(ring(3, 1.4, GOLD, 6), 0, -30, -7));
const scallop = (outer) => S.loft([[0, 23], [-4, 25], [-6, 23]].map(([y, r]) => S.oval(y, r, r * 0.76, 12, { bend: (a) => 1 + 0.05 * Math.cos(a * 6) })), outer);
const oyster = S.join(scallop("#8b7a86"), at(lathe([[0, 20], [-0.8, 0]], "#d8bfcd", 12), 0, -6), S.turn(S.join(S.scale(S.loft([[-7, 23], [-10, 21], [-13, 12]].map(([y, r]) => S.oval(y, r, r * 0.76, 12, { bend: (a) => 1 + 0.05 * Math.cos(a * 6) })), "#8b7a86"), 1), S.flip(at(lathe([[0.8, 0], [0, 20]], "#d8bfcd", 12), 0, -6.6))), "x", -72, [0, -6, 16]), at(ball(8.4, "#eeeeee", 8), 0, -12, -3));
const turtle = S.join(S.scale(lathe([[0, 19], [-5, 20], [-13, 13], [-17, 0]], ({ row, col }) => (row === 1 && col % 2 ? "#5c7a3e" : "#46622f"), 10), 1.2, 1, 1), lathe([[0, 21], [2, 14]], "#b3a468", 10), S.tube([[-20, -3, 0], [-29, -8, 0], [-36, -8, 0]], [4.5, 5.6, 3.4], "#4f8d80", 6), [-1, 1].map((s) => S.join(at(S.turn(S.scale(ball(9, "#4f8d80", 6), 0.7, 0.28, 1.6), "y", s * 32), -14, 0, s * 22), at(S.scale(ball(7, "#4f8d80", 6), 1.1, 0.28, 0.8), 21, 0, s * 13))), S.gem([-32, -11, -4], 1.6, 1.8, BLACK, 5));

// ---------------------------------------------------------------- the desert
const leaf = (x, z, a, k = 1) => at(S.turn(S.scale(flat([[-5, 0], [-7, -9], [0, -21], [7, -9], [5, 0]], 2, GREEN), k), "z", a), x, -23, z);
const burner = S.join(around(3, () => S.tube([[0, -10, -11], [0, 0, -15]], [3, 2.4], GOLD_DARK, 5), 30), lathe([[-7, 7], [-13, 17], [-22, 20], [-25, 20]], GOLD, 10), lathe([[-24.6, 18], [-25.2, 0]], BLACK, 10), leaf(-9, 2, -30), leaf(9, 2, 30), at(flame(0.95), 0, -23, -3));
const lamp = S.join(lathe([[0, 12], [-3, 11], [-6, 4]], GOLD_DARK, 9), S.scale(lathe([[-5, 6], [-11, 18], [-17, 19], [-23, 11], [-26, 8]], GOLD, 10), 1.1, 1, 0.8), lathe([[-26, 8], [-30, 5], [-33, 2], [-37, 3], [-40, 0]], RED, 7), S.tube([[17, -13, 0], [28, -16, 0], [36, -25, 0]], [6, 4, 3.4], GOLD, 6), S.tube([[-17, -20, 0], [-30, -25, 0], [-32, -14, 0], [-17, -10, 0]], 2.2, GOLD, 5), S.tube([[37, -27, 0], [43, -36, 0], [36, -45, 0], [42, -55, 0]], [2, 4.6, 4, 0.5], "#6f86c4", 5));
const marker = S.join(at(disc(20, 3, BLACK), 0, -20), at(facing(lathe([[0, 20.6], [0, 17.4]], GOLD_DARK, 12, { caps: false })), 0, -20, -3), at(flat([[-13, 0], [-6, -7], [6, -7], [13, 0], [6, 7], [-6, 7]], 1.6, GOLD), 0, -20, -4), at(S.scale(ball(5, PURPLE, 7), 1, 1, 0.6), 0, -20, -6));
const ember = bar("#4a2521", at(S.loft([[0, 7.4, 17], [-1.6, 5, 14]].map(([y, w, l]) => [[w, y, l], [w, y, -l], [-w, y, -l], [-w, y, l]]), ({ row }) => (row ? FLAME : EMBER), { facet: true }), 0, -9));
const coal = S.join(S.loft([S.oval(0, 15, 12, 7), S.oval(-9, 20, 16, 7), S.oval(-19, 14, 11, 7), S.oval(-23, 6, 5, 7)], BLACK, { facet: true }), at(flame(1.15), 0, -19));
const hourglass = S.join([0, -47].map((y) => lathe([[y, 17], [y - 5, 17]], GOLD, 9)), around(3, () => S.tube([[0, -4, -14.6], [0, -48, -14.6]], 1.9, GOLD_DARK, 4), 60), lathe([[-5, 11.5], [-14, 10], [-25, 2.4]], ({ row }) => (row ? "#a9c3c4" : "#dba63c"), 8), lathe([[-25, 2.4], [-37, 10], [-47, 11.5]], ({ row }) => (row ? "#a9c3c4" : "#dba63c"), 8));
const scarab = S.join(S.scale(lathe([[0, 15], [-6, 16], [-12, 10], [-15, 0]], "#2f7f7a", 10), 1, 1, 1.35), at(S.scale(ball(10, GOLD, 8), 1.2, 0.85, 0.75), 0, -7, -18), at(S.scale(ball(6, GOLD_DARK, 7), 1.1, 0.8, 0.8), 0, -4, -26), box([-1.3, -10, -8], [1.3, -15.8, 19], GOLD), S.both(S.join(S.tube([[10, -3, -13], [22, -5, -19], [21, 0, -29]], 2.2, BLACK, 4), S.tube([[14, -3, 1], [27, -4, 2]], 2.2, BLACK, 4), S.tube([[12, -3, 12], [22, -5, 18], [24, 0, 28]], 2.2, BLACK, 4))));
const contract = S.join(S.loft([[-46, 1], [-24, -2.4], [0, 1]].map(([y, z]) => [[-15, y, z], [15, y, z], [15, y, z + 1.6], [-15, y, z + 1.6]]), PAPER), [-48, 2].map((y) => S.tube([[-19, y, 0], [19, y, 0]], 4, PAPER_DARK, 7)), S.join([-38, -31, -24].map((y, i) => box([-10, y, -4.4], [i === 2 ? 3 : 10, y + 2.4, -2.4], LEATHER))), at(disc(6.4, 1.8, RED, 8), 6, -10, -3));
const head = (coat, dark) => S.join(S.tube([[15, -14, 0], [11, -24, 0], [5, -36, 0], [2, -43, 0]], [12, 10, 8, 7], coat, 8), S.tube([[6, -45, 0], [-6, -45, 0], [-17, -39, 0], [-24, -35, 0]], [5, 7.6, 5.4, 4.4], coat, 8), S.tube([[-22, -36, 0], [-26, -34, 0]], [4.7, 3.4], dark, 7), [-1, 1].map((s) => S.gem([-5, -47, s * 6.8], 1.8, 2, BLACK, 5)));
const camel = S.join(S.turn(S.scale(lathe([[-22, 0], [-18, 9], [-6, 12], [8, 12], [18, 8], [21, 0]], "#a8743a", 8), 1, 1, 0.8), "z", 90), at(lathe([[4, 13], [-6, 10], [-13, 0]], "#a8743a", 8), 2, -10), S.tube([[-16, 1, 0], [-27, 3, 0], [-31, -9, 0], [-31, -20, 0]], [8, 6, 5, 4.6], "#a8743a", 7), S.tube([[-28, -23, 0], [-36, -22, 0], [-44, -19, 0]], [5, 5.4, 3.6], "#a8743a", 7), S.gem([-28, -29, 0], 2.6, 5, "#7a5026", 5), S.join([[-13, -5], [-10, 5], [13, -5], [16, 5]].map(([x, z]) => S.tube([[x, 4, z], [x, 18, z], [x, 31, z]], [5, 3, 3], z < 0 ? "#a8743a" : "#7a5026", 5))), at(flame(0.95), 2, -20), at(lathe([[4, 13.6], [0, 12.4]], RED, 8), 2, -11));

// ---------------------------------------------------------------- the mages
const pane = S.join(flat([[-15, 0], [-19, -17], [-9, -40], [3, -46], [10, -31], [18, -22], [14, -2], [2, 3]], 6, ({ col }) => (col % 3 ? ICE : ICE_DARK), ICE_DARK));
const loom = S.join(S.both(box([17, 0, -3], [22, -48, 3], WOOD)), [-46, -4].map((y) => box([-25, y, -3.6], [25, y - 5, 3.6], WOOD_DARK)), box([-16, -9, -0.6], [16, -29, 0.6], NAVY), S.join([-12, -4, 4, 12].map((x) => box([x - 1.2, -29, -0.8], [x + 1.2, -46, 0.8], SNOW))), at(S.scale(frostSign, 0.5), 0, -19, -1.6));
const lens = S.turn(S.join(at(facing(lathe([[1.6, 16], [1, 16.6], [-1, 16.6], [-2, 12], [-3, 0]], ({ row }) => (row > 2 ? SNOW : ICE), 10)), 0, -40), at(ring(17.6, 2.8, SILVER, 12), 0, -40), S.tube([[0, -21, 0], [0, 3, 0]], [3, 4], NAVY, 6)), "z", 30, [0, -22, 0]);
const mirror = S.join(at(disc(15, 2.4, "#6fa3c4"), 0, -26), at(S.turn(box([-1.6, -8, -0.8], [1.6, 8, 0.4], SNOW), "z", 40), -3, -29, -3), at(crescent(18.4, 5.6, MOON, 10), 0, -26), lathe([[4, 13], [1, 12], [-4, 4]], SILVER_DARK, 8));
const prism = S.join(S.loft([[0, 21], [-38, 0.5]].map(([y, r]) => [0, 1, 2, 3].map((i) => [Math.sin(i * 1.5708) * r, y, -Math.cos(i * 1.5708) * r])), ({ col }) => ["#8a6cc4", "#5e459c", "#5e459c", "#a78bd6"][col % 4], { facet: true }), S.loft([[3, 22.6], [-5, 19.6]].map(([y, r]) => [0, 1, 2, 3].map((i) => [Math.sin(i * 1.5708) * r, y, -Math.cos(i * 1.5708) * r])), GOLD, { facet: true }));
const still = S.join(lathe([[0, 13], [-6, 18], [-17, 17], [-26, 8], [-33, 5]], "#a8622f", 9), S.tube([[0, -31, 0], [3, -41, 0], [16, -42, 0], [27, -34, 0], [30, -21, 0]], [5, 4.4, 3.4, 2.8, 2.4], "#a8622f", 6), at(S.join(lathe([[0, 8], [-4, 9], [-14, 4]], "#3fa58c", 7), lathe([[-14, 4], [-19, 4.6]], SILVER, 7)), 30, 0));
const antler = S.join(S.tube([[4, -50, 5], [9, -62, 11], [4, -76, 15]], [3.4, 2.8, 1.6], SNOW, 4), S.tube([[8, -61, 10], [19, -70, 13]], [2.6, 1.4], SNOW, 4), S.tube([[6, -55, 8], [-6, -64, 11]], [2.6, 1.4], SNOW, 4));
const elk = S.join(head("#7ba3bd", "#4c6f8c"), antler, S.scale(antler, 1, 1, -1), [-1, 1].map((s) => S.gem([9, -50, s * 7], 2.4, 5, "#7ba3bd", 5)), S.tube([[16, -12, 0], [11, -23, 0]], [13.4, 11.4], SNOW, 8));

// ---------------------------------------------------------------- the smuggler
const crown = S.join(lathe([[0, 17], [-8, 18]], GOLD, 10, { caps: false }), S.flip(lathe([[0, 15.6], [-8, 16.6]], GOLD_DARK, 10, { caps: false })), around(5, () => S.join(at(flat([[-10, 1], [-4, -7], [0, -20], [4, -7], [10, 1]], 1.6, GOLD, GOLD_DARK), 0, -8, -16), at(ball(3, PEARL, 6), 0, -29, -16))), around(5, () => S.gem([0, -3, -18], 3.2, 4, TEAL, 5)));
const gear = S.join(facing(lathe([[4.5, 17], [-4.5, 17]], IRON, 12)), S.join(Array.from({ length: 8 }, (_v, i) => S.turn(box([-4, -16, -4], [4, -23, 4], IRON), "z", i * 45))), at(facing(lathe([[0, 12], [-1, 11]], BLACK, 10)), 0, 0, -4), at(S.scale(ball(10, PURPLE, 6), 0.95, 1.1, 0.7), 0, 0, -6));
const twin = S.join(S.loft([S.oval(-44, 0.1, 0.1, 6), S.oval(-26, 14, 12, 6), S.oval(-17, 14, 12, 6), S.oval(0, 0.1, 0.1, 6)], ({ col }) => (col < 3 ? ICE_DARK : EMBER), { facet: true }), lathe([[-19, 14.6], [-24, 14.6]], GOLD, 6, { caps: false }));
const goblet = S.join(lathe([[0, 12], [-3, 10], [-6, 3.6], [-15, 3.2], [-19, 7]], GOLD, 9), lathe([[-19, 7], [-26, 14], [-42, 16]], GOLD, 9, { caps: false }), lathe([[-41, 15.4], [-41.4, 0]], TEAL_DARK, 9), around(5, () => S.gem([0, -32, -15], 3.4, 5, TEAL, 5)));
const idol = S.join(box([-14, 0, -9], [14, -8, 9], "#7a5a34"), box([-5, -8, -4], [5, -18, 4], GOLD_DARK), S.join(Array.from({ length: 8 }, (_v, i) => at(S.turn(flat([[-5, -11], [0, -23], [5, -11]], 1.8, GOLD_DARK), "z", i * 45), 0, -34))), at(disc(13, 3.4, GOLD), 0, -34), [-1, 1].map((s) => at(box([s * 5 - 1.8, -37, -5], [s * 5 + 1.8, -34, -3], LEATHER), 0, 0)), box([-4, -29.6, -5], [4, -27.4, -3], LEATHER));
const orb = S.join(lathe([[0, 13], [-4, 12], [-8, 8], [-11, 9]], SILVER_DARK, 8), at(ball(16, "#b9cddb", 10), 0, -24), at(S.turn(crescent(9, 2.6, SNOW, 6), "z", 50), 0, -25, -14));
const sceptre = S.turn(S.join(S.tube([[0, 4, 0], [0, -46, 0]], 2.8, TEAL, 6), lathe([[8, 1], [4, 4.4], [0, 3]], GOLD, 7), lathe([[-43, 3], [-48, 6.4], [-52, 4]], GOLD, 7), S.tube([[-13, -70, 0], [-12, -56, 0], [0, -51, 0], [12, -56, 0], [13, -70, 0]], [1, 3, 3.4, 3, 1], GOLD, 5), S.tube([[0, -50, 0], [0, -76, 0]], [3, 1], GOLD, 5), at(ball(5, PEARL, 7), 0, -57, -3)), "z", 40, [0, -36, 0]);
const egg = S.join(lathe([[0, 7], [-7, 15], [-19, 18], [-31, 14], [-40, 7], [-44, 0]], ({ row }) => (row > 2 ? SNOW : ICE_DARK), 10), around(4, (i) => S.turn(S.gem([0, -4, -16], 6, 10 + (i % 2) * 5, ICE, 5), "x", 14, [0, 0, -15]), 20));
const sunHeart = S.join(front(S.plate([[0, 0], [-15, -16], [-20, -28], [-16, -38], [-8, -41], [0, -34], [8, -41], [16, -38], [20, -28], [15, -16]], 12, ({ row, col }) => (col === 4 || col === 5 || col === 6 ? FLAME : col % 2 ? EMBER : "#e87a22"), { middle: [0, -25], rim: EMBER, edge: 0.3 })));
const thronePearl = S.join(S.join([-64, -32, 0, 32, 64].map((a, i) => S.turn(at(flat([[-8, 0], [-11, -22], [0, -36], [11, -22], [8, 0]], 2.4, i % 2 ? "#b77f8b" : "#cf9aa3"), 0, 0, 10 + (i % 2)), "z", a, [0, -4, 0]))), S.scale(lathe([[2, 14], [-3, 18], [-6, 15]], GOLD, 10), 1.1, 1, 0.8), at(ball(13, PEARL, 9), 0, -18, -3));

// ---------------------------------------------------------------- for strangers, and what only the road has
const fishSign = S.join(S.scale(ball(6, FOAM, 7), 0.9, 0.3, 1.3), S.loft([[[-1, 0, 5], [1, 0, 5], [1, -1.6, 5], [-1, -1.6, 5]], [[-6, 0, 13], [6, 0, 13], [6, -1.6, 13], [-6, -1.6, 13]]], FOAM));
const hammerSign = S.join(box([-2, 0, -4], [2, -1.6, 13], PAPER), box([-8, 0, -11], [8, -2.4, -3], SILVER));
const roll = S.join(S.tube([[-22, -8, 0], [22, -8, 0]], 8, PAPER, 9), [-1, 1].map((s) => S.tube([[s * 22, -8, 0], [s * 22.6, -8, 0]], [5, 4.6], PAPER_DARK, 8)), S.tube([[-4, -8, 0], [4, -8, 0]], 8.8, NAVY, 9), at(ball(4.4, SILVER, 6), 0, -10, -8.6));
const ear = (x, z, lean) => S.join(S.tube([[x * 0.4, -24, z], [x, -36, z], [x * lean, -44, z]], 1.5, "#a08a3a", 4), at(S.turn(S.scale(ball(5, "#d1ac45", 6), 0.8, 1.7, 0.8), "z", x * 2.4), x * lean * 1.1, -50, z));
const camelFeed = S.join(lathe([[0, 13], [-8, 17], [-18, 14], [-23, 6], [-28, 9]], "#9c7a45", 9), lathe([[-21.6, 7.4], [-25, 7.4]], RED, 8), ear(-8, 2, 1.5), ear(1, -2, 1.1), ear(9, 2, 1.5));
const points = (n, a, b) => Array.from({ length: n * 2 }, (_v, i) => { const t = (i / n) * Math.PI, r = i % 2 ? b : a; return [Math.sin(t) * r, -Math.cos(t) * r]; });
const star = at(front(S.plate(points(5, 22, 10), 6.5, ({ row, col }) => (col % 2 ? "#e3bd4c" : "#c99a2e"), { rim: GOLD_DARK, edge: 0.2 })), 0, -22);
const sheet = (paper, dark) => S.join(S.loft([[-22, -2], [-11, -4], [0, -1], [11, -4], [22, -2]].map(([x, y]) => [[x, y, -16], [x, y, 16], [x, y + 1.6, 16], [x, y + 1.6, -16]]), paper), [-23, 23].map((x) => S.tube([[x, -3, -18], [x, -3, 18]], 3.6, dark, 6)));
const cross = S.join(S.turn(box([-7, -4.4, -1.6], [7, -6, 1.6], "#a52a1c"), "y", 45), S.turn(box([-7, -4.4, -1.6], [7, -6, 1.6], "#a52a1c"), "y", -45));
const chart = S.join(sheet(PAPER, PAPER_DARK), at(cross, 9, 0, -5), S.join([[-15, 8], [-8, 3], [-2, 6]].map(([x, z]) => box([x - 2, -4, z - 1.2], [x + 2, -5.6, z + 1.2], LEATHER))));
const spyglass = S.turn(S.join(S.tube([[0, 0, -30], [0, 0, -7]], 9, LEATHER, 9), S.tube([[0, 0, -7], [0, 0, 12]], 7, GOLD_DARK, 9), S.tube([[0, 0, 12], [0, 0, 29]], 5.2, GOLD, 9), S.tube([[0, 0, -33], [0, 0, -29]], 10.4, GOLD, 9), S.tube([[0, 0, -33.6], [0, 0, -33]], 8, ICE, 9)), "x", -24);
const compass = S.join(lathe([[0, 18], [-4, 21], [-8, 21], [-10, 18]], GOLD, 12), lathe([[-9.8, 17], [-10.4, 0]], "#dccb9b", 12), [0, 90, 180, 270].map((a) => S.turn(box([-1.3, -10, -15.5], [1.3, -11.4, -11.5], LEATHER), "y", a)), S.turn(S.join(S.loft([[[-3.6, -11, 0], [3.6, -11, 0], [0, -13.6, 0]], [[-0.3, -11, -14], [0.3, -11, -14], [0, -11.6, -14]]], RED, { facet: true }), S.loft([[[-0.3, -11, 14], [0.3, -11, 14], [0, -11.6, 14]], [[-3.6, -11, 0], [3.6, -11, 0], [0, -13.6, 0]]], IRON, { facet: true })), "y", 32), at(S.turn(ring(5, 1.9, GOLD, 8), "x", 90), 0, -5, -26));
const pan = (x, y) => S.join(at(lathe([[2, 3], [-1, 9], [-3, 12]], GOLD, 9), x, y), [-1, 1].map((s) => S.tube([[x + s * 11, y - 3, 0], [x, y - 24, 0]], 1, GOLD_DARK, 3)));
const scales = S.join(lathe([[0, 13], [-4, 11], [-7, 3]], GOLD_DARK, 8), S.tube([[0, -6, 0], [0, -47, 0]], 2.6, GOLD_DARK, 6), at(ball(4, GOLD, 7), 0, -49), S.tube([[-22, -39, 0], [0, -44, 0], [22, -47, 0]], 2.2, GOLD, 5), pan(-22, -15), pan(22, -23));
const dot = (x, z, r) => at(S.turn(S.plate(points(4, r, r * 0.4), 0.9, MOON), "z", 90), x, -4.8, z);
const starMap = S.join(sheet("#2c3566", SILVER_DARK), dot(-12, 6, 6), dot(1, -7, 7), dot(13, 5, 6));
const lantern = S.join(lathe([[0, 14], [-5, 13]], IRON, 6), lathe([[-5, 10], [-28, 10]], ICE, 6), at(lathe([[0, 3], [-6, 5], [-15, 0]], SNOW, 5), 0, -8, -7), around(6, () => S.tube([[0, -4, -11.4], [0, -29, -11.4]], 1.6, IRON, 4), 30), lathe([[-28, 14], [-32, 12], [-39, 4]], IRON, 6), at(ring(6, 1.7, IRON, 8), 0, -45));

const eyes = { xan2d: 150, yan2d: 130 }, face = { xan2d: 90, yan2d: 90 }, plain = { xan2d: 40, yan2d: 130 }, above = { xan2d: 330, yan2d: 170 }, slab = { xan2d: 230, yan2d: 260 }, side = { xan2d: 60, yan2d: 150 };

export default [
  ["Pearls", "currency", pearls, eyes], ["Cinders", "currency", cinders, { xan2d: 180, yan2d: 130 }], ["Moonmarks", "currency", moonmarks, { xan2d: 60, yan2d: 90 }],
  ["Sea glass", "resell", seaGlass, face], ["Spices", "resell", spices, { xan2d: 170, yan2d: 130 }], ["Frost wax", "resell", frostWax, eyes],
  ["Ranged overload", "tide", overload("#2f7d4a", GOLD_DARK), eyes], ["Deepwater bait", "tide", bait, { xan2d: 230, yan2d: 60 }], ["Drowned chest", "tide", drownedChest, { xan2d: 170, yan2d: 170 }], ["Message in a bottle", "tide", bottle, { xan2d: 130, yan2d: 90, zan2d: 1900 }],
  ["Tide steel", "tide", tideSteel, slab], ["Treasure net", "tide", treasureNet, { xan2d: 30, yan2d: 80 }], ["Crab pots", "tide", crabPots, { xan2d: 170, yan2d: 130 }], ["Tide enchantment", "tide", tablet(TEAL_DARK, waveSign), plain],
  ["Harbour seal", "tide", seal, { xan2d: 40, yan2d: 90 }], ["Giant oyster", "tide", oyster, { xan2d: 130, yan2d: 120 }], ["Endless ranged flask", "tide", endless("#2f7d4a", GOLD_DARK), face], ["Sea turtle", "tide", turtle, { xan2d: 210, yan2d: 1850 }],
  ["Melee overload", "desert", overload("#a02c22", GOLD_DARK), eyes], ["Herb burner", "desert", burner, { xan2d: 150, yan2d: 60 }], ["Djinn lamp", "desert", lamp, { xan2d: 90, yan2d: 1980 }], ["Smuggler's marker", "desert", marker, plain],
  ["Ember", "desert", ember, slab], ["Everburning coal", "desert", coal, { xan2d: 110, yan2d: 90 }], ["Sun King's hourglass", "desert", hourglass, { xan2d: 80, yan2d: 90 }], ["Scarab miners", "desert", scarab, { xan2d: 360, yan2d: 150 }],
  ["Ember enchantment", "desert", tablet("#6b2420", flameSign), plain], ["Forgemaster's contract", "desert", contract, plain], ["Endless melee flask", "desert", endless("#a02c22", GOLD), face], ["Fire camel", "desert", camel, { xan2d: 60, yan2d: 110 }],
  ["Magic overload", "mage", overload("#3448a0", SILVER_DARK), eyes], ["Prayer overload", "mage", overload("#d3cb9a", SILVER_DARK), eyes], ["Frostfire potion", "mage", overload("#c96a2a", ICE), eyes], ["Frostglass", "mage", pane, side],
  ["Rune loom", "mage", loom, { xan2d: 60, yan2d: 130 }], ["Moonstone lens", "mage", lens, { xan2d: 30, yan2d: 90 }], ["Moon mirror", "mage", mirror, { xan2d: 40, yan2d: 100 }], ["Core prism", "mage", prism, { xan2d: 130, yan2d: 180 }],
  ["Frost enchantment", "mage", tablet("#34548a", frostSign), plain], ["Potion still", "mage", still, face], ["Endless magic flask", "mage", endless("#3448a0", SILVER), face], ["Frost elk", "mage", elk, { xan2d: 60, yan2d: 170 }],
  ["Endless overload", "smuggler", endless("#6b3596", GOLD), face],
  ["Drowned King's crown", "smuggler", crown, { xan2d: 170, yan2d: 60 }], ["Forge heart", "smuggler", gear, { xan2d: 40, yan2d: 140 }], ["Twin-soul gem", "smuggler", twin, { xan2d: 70, yan2d: 30 }],
  ["Drowned King's goblet", "smuggler", goblet, { xan2d: 120, yan2d: 90 }], ["Sun idol", "smuggler", idol, { xan2d: 60, yan2d: 110 }], ["Moonstone orb", "smuggler", orb, face], ["Drowned King's sceptre", "smuggler", sceptre, { xan2d: 40, yan2d: 60 }],
  ["Frozen dragon egg", "smuggler", egg, eyes], ["Heart of the first sun", "smuggler", sunHeart, { xan2d: 40, yan2d: 160 }], ["The Throne Pearl", "smuggler", thronePearl, { xan2d: 80, yan2d: 80 }],
  ["Fisher's tale", "tide", book("#2f5f74", GOLD_DARK, fishSign), above], ["Camel feed", "desert", camelFeed, face], ["Smith's notes", "desert", book("#6e3a22", IRON, hammerSign), above],
  ["Apprentice's scroll", "mage", roll, { xan2d: 220, yan2d: 220 }], ["Lucky star", "mage", star, plain],
  ["Old sea chart", "road", chart, { xan2d: 340, yan2d: 130 }], ["Captain's spyglass", "road", spyglass, { xan2d: 130, yan2d: 330 }], ["Sun compass", "road", compass, { xan2d: 340, yan2d: 120 }],
  ["Merchant's scales", "road", scales, { xan2d: 60, yan2d: 80 }], ["Star map", "road", starMap, { xan2d: 340, yan2d: 130 }], ["Frozen lantern", "road", lantern, { xan2d: 90, yan2d: 90 }],
];
