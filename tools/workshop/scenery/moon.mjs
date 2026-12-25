// The frozen mages' terrace: ice, tall crystals, the moon's ring and the lights under the snow.
import { S, K, REALM, at, round, sheet, facing, ground, block, rect, box, dice, rock, shard, crystals, masonry, banner, line } from "./parts.mjs";

const SNOW = "#e6eef4", SNOW_2 = "#d3e0ec", SNOW_3 = "#c3d3e4", FROST = "#8f9bb8", FROST_LIGHT = "#adb8d0", FROST_DARK = "#66718f", GLOW = "#7fd4ff";
const out = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r, Math.cos((deg * Math.PI) / 180) * r];

/** The round dais the moon ring floats over: four tiles across, its runes alight. */
export function dais() {
  const ring = (r, n = 12) => Array.from({ length: n }, (_v, i) => out(i * (360 / n) + 15, r)), parts = [block(ring(236), 0, -14, FROST_LIGHT, FROST_DARK), block(ring(196), -14, -28, FROST, FROST_LIGHT)];
  for (let i = 0; i < 12; i++) { const a = i * 30 + 15; parts.push(ground([out(a + 2, 200), out(a + 28, 200), out(a + 28, 230), out(a + 2, 230)], -15.4, i % 2 ? FROST : "#9ca8c4")); if (i % 2) parts.push(ground([out(a + 11, 206), out(a + 15, 224), out(a + 19, 206), out(a + 15, 212)], -16.6, GLOW)); }
  parts.push(ground(ring(178, 24), -29.4, REALM.moon.dark), ground(ring(166, 24), -30.4, "#4c4a96"));
  // The moon's phases round the ring, a star in its middle.
  for (let i = 0; i < 8; i++) { const [x, z] = out(i * 45, 132), disc = (r, dx, col, y) => ground(Array.from({ length: 9 }, (_v, k) => [x + dx + Math.sin(k * 0.698) * r, z + Math.cos(k * 0.698) * r]), y, col); parts.push(disc(22, 0, K.MOON, -31.4)); if (i !== 4) parts.push(disc(20, [0, 14, 9, 4, 0, -4, -9, -14][i], "#4c4a96", -32.4)); }
  for (let i = 0; i < 8; i++) parts.push(ground([out(i * 45 - 14, 26), out(i * 45, i % 2 ? 62 : 94), out(i * 45 + 14, 26)], -31.8, i % 2 ? K.SILVER : GLOW));
  parts.push(at(S.lathe([[0, 34], [-12, 30], [-20, 34], [-26, 26], [-22, 16]], ({ row }) => (row % 2 ? K.SILVER : FROST_LIGHT), 8, { facet: true }), 0, -29, 0), S.gem([0, -58, 0], 13, 16, GLOW, 6));
  for (const a of [45, 135, 225, 315]) { const [x, z] = out(a, 216); parts.push(at(S.join(box([-13, 0, -13], [13, -40, 13], FROST_LIGHT), S.gem([0, -58, 0], 11, 20, K.ICE, 5)), x, -14, z)); }
  return S.join(parts);
}
/** The moon ring: a silver hoop with a crescent, stars and a cold heart. Its middle is at 0. */
export function moonRing() {
  const parts = [K.hoop(132, 9, K.SILVER, { points: 22 }), K.hoop(114, 3.4, GLOW, { points: 20 })];
  for (let i = 0; i < 12; i++) parts.push(S.turn(S.join(box([-4, -150, -4], [4, -138, 4], REALM.moon.light), i % 3 ? null : S.gem([0, -158, 0], 11, 20, K.ICE, 5)), "z", i * 30));
  const C = (t) => { const a = -2.25 + t * 4.5, w = Math.max(0.6, Math.cos((t - 0.5) * 3) * 26); return S.oval(0, 1, 1, 6).map(([p, , q]) => [-Math.cos(a) * (66 + p * w * 0.5) + 6, Math.sin(a) * (66 + p * w * 0.5), q * Math.max(1, w * 0.4)]); };
  parts.push(S.loft(Array.from({ length: 13 }, (_v, i) => C(i / 12)), ({ col }) => (col % 2 ? K.MOON : "#fbf7dc"), { facet: true }), S.gem([34, 0, 0], 20, 36, K.ICE, 6), S.gem([14, -62, 0], 6, 12, K.SNOW, 4), S.gem([20, 58, 0], 6, 12, K.SNOW, 4));
  return S.join(parts);
}
/** Shards that ride round the ring. */
export const satellites = () => S.join([0, 72, 144, 216, 288].map((a, i) => { const [x, z] = out(a, 176 + (i % 2) * 22); return at(S.turn(S.gem([0, 0, 0], 9 + (i % 3) * 3, 24 + (i % 2) * 10, [K.ICE, K.SNOW, "#8fb7ee"][i % 3], 5), "z", 14), x, (i % 3) * 34 - 30, z); }));

export const crystalBig = () => S.join(crystals(3, 9, 330, undefined, 78), at(rock(98, 30, [SNOW, SNOW_2, SNOW_3], 4, 9), 0, 2, 0), at(crystals(8, 4, 96, [["#9f8fe0", "#7f70c8", "#c2b6f2"]], 20), 92, 0, -62));
export const crystalSmall = (seed = 1) => S.join(crystals(seed + 10, 6, 128, seed % 2 ? undefined : [["#9f8fe0", "#7f70c8", "#c2b6f2"], [K.ICE, "#7fbdec", "#c9ebfb"]], 32), at(rock(48, 14, [SNOW, SNOW_2, SNOW_3], seed, 8), 0, 2, 0));
/** The way in from the square: two frozen pillars leaning together, ice hanging between them. */
export function iceGate() {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(S.move(shard(292, 34, [K.ICE, "#8cc6ee", K.SNOW, "#a9dbf4", "#7fbdec", "#d3effb"], -s * 9), s * 168, 6, 0), S.move(shard(170, 23, ["#9fd3f2", "#c6e8f8", "#83bce8"], s * 14), s * 196, 6, 14), S.move(shard(118, 17, ["#9f8fe0", "#c2b6f2", "#7f70c8"], s * 20, 30 * s), s * 180, 6, -24), at(rock(60, 24, [SNOW, SNOW_2, SNOW_3], 5 + s, 8), s * 172, 2, 0));
    parts.push(at(banner("moon", 56, 106), s * 116, -226, 0));
  }
  parts.push(S.tube(line([-140, -226, 0], [140, -226, 0], -34, 8), 9, "#b9def2", 6), Array.from({ length: 11 }, (_v, i) => { const t = (i + 0.5) / 11, x = -130 + t * 260, y = -226 - 34 * 4 * t * (1 - t); return Math.abs(Math.abs(x) - 116) < 34 ? null : S.loft([S.oval(y + 4, 6, 6, 4, { x }), S.oval(y + 26 + ((i * 7) % 5) * 7, 0.3, 0.3, 4, { x })], i % 2 ? K.ICE : K.SNOW, { facet: true }); }), S.gem([0, -290, 0], 13, 26, K.ICE, 6), S.move(S.scale(K.hoop(30, 4, K.SILVER, { points: 12 }), 1), 0, -290, 0));
  return S.join(parts);
}
/** A frost lamp: a crystal in a silver claw. */
export const frostLamp = () => S.join(S.lathe([[0, 18], [-8, 16], [-14, 7]], FROST_LIGHT, 6), S.tube([[0, -10, 0], [0, -112, 0]], [5, 4], FROST_DARK, 6), round(S.tube([[0, -110, 0], [15, -122, 0], [15, -146, 0], [7, -158, 0]], 2.2, K.SILVER, 4), [0, 120, 240]), S.gem([0, -136, 0], 11, 24, GLOW, 6), S.gem([0, -170, 0], 3, 7, K.SILVER, 5));
/** A fir under snow. */
export function fir(h = 300, seed = 1) {
  const d = dice(seed), parts = [S.tube([[0, 4, 0], [0, -h * 0.3, 0]], [h * 0.05, h * 0.04], "#5b4632", 6)];
  for (let i = 0; i < 4; i++) { const y = -h * (0.14 + i * 0.2), r = h * (0.32 - i * 0.065), top = y - h * 0.32, spin = d.between(0, 40), ring = (yy, rr, k) => Array.from({ length: 8 }, (_v, n) => { const [x, z] = out(n * 45 + spin, rr * (n % 2 ? k : 1)); return [x, yy + (n % 2 ? -8 : 6), z]; }); parts.push(S.loft([ring(y, r, 0.76), ring((y + top) / 2 + 6, r * 0.52, 0.86), ring(top, 0.6, 1)], ({ row, col }) => (row ? (col % 3 ? SNOW : SNOW_2) : col % 2 ? "#3f6a62" : "#355a55"), { facet: true, caps: false })); }
  return S.join(parts);
}
/** Drifts of snow against walls and rocks: three tiles long. */
export function drift(seed = 1) {
  const d = dice(seed + 70);
  return S.join(Array.from({ length: 4 }, (_v, i) => at(S.loft([S.oval(3, 1, 1, 8, { bend: () => d.between(0.86, 1.12) }), S.oval(-0.42, 0.8, 0.78, 8), S.oval(-1, 0.3, 0.3, 8)].map((ring, r) => ring.map(([x, , z]) => [x * d.between(66, 70), [3, -15 - i * 3, -25 - i * 4][r], z * 42])), ({ row, col }) => (row === 0 ? (col % 2 ? SNOW_3 : SNOW_2) : SNOW), { facet: true }), -140 + i * 92, 0, d.between(-16, 16))));
}
/** The observatory at the back: a frosted dome with a silver spyglass. */
export function observatory() {
  const parts = [S.lathe([[0, 176], [-24, 172], [-28, 160], [-190, 150], [-200, 166], [-216, 166]], ({ row, col }) => (row === 0 || row === 4 ? FROST_LIGHT : (row * 3 + col) % 4 ? FROST : FROST_DARK), 12, { facet: true }), S.lathe([[-216, 152], [-272, 140], [-322, 104], [-352, 54], [-362, 4]], ({ row, col }) => ((col === 5 || col === 6) && row < 3 ? "#23214f" : (row + col) % 2 ? REALM.moon.light : "#5a50a0"), 12, { facet: true })];
  parts.push(S.move(S.turn(S.lathe([[70, 15], [-60, 22], [-66, 28], [-86, 28]], ({ row }) => (row === 2 ? K.GOLD : K.SILVER), 9), "x", 52), 0, -300, -96), S.gem([0, -374, 0], 9, 15, K.ICE, 6), S.lathe([[-212, 156], [-222, 156]], K.SILVER, 12));
  for (let i = 0; i < 6; i++) { const [x, z] = out(i * 60 + 30, 157); parts.push(at(S.join(facing([[-17, -70, 0], [17, -70, 0], [17, -138, 0], [0, -160, 0], [-17, -138, 0]], [0, 0, 1], FROST_DARK), facing([[-12, -75, 1.5], [12, -75, 1.5], [12, -136, 1.5], [0, -152, 1.5], [-12, -136, 1.5]], [0, 0, 1], "#9fe2ff")), x, 0, z, i * 60 + 30)); }
  parts.push(at(S.join(box([-40, 0, -172], [40, -116, -140], FROST_LIGHT), facing([[-27, 0, -173.5], [27, 0, -173.5], [27, -74, -173.5], [0, -102, -173.5], [-27, -74, -173.5]], [0, 0, -1], "#2f2d66"), facing([[-4, -36, -175], [4, -36, -175], [4, -44, -175], [-4, -44, -175]], [0, 0, -1], K.SILVER)), 0));
  for (let i = 0; i < 9; i++) { const [x, z] = out(i * 40 + 12, 160); parts.push(S.loft([S.oval(-198, 7, 7, 4, { x, z }), S.oval(-222 + 60 + (i % 3) * 8, 0.4, 0.4, 4, { x, z })], K.SNOW, { facet: true })); }
  return S.join(parts);
}
/** A stepping stone with a lit rune. */
export function runeStone() {
  const hex = (r) => Array.from({ length: 6 }, (_v, i) => out(i * 60 + 12, r)), star = (r, deg, col, y) => ground([out(deg - 90, r * 0.24), out(deg, r), out(deg + 90, r * 0.24), out(deg + 180, r)], y, col);
  return S.join(block(hex(56), 0, -8, FROST_LIGHT, FROST_DARK), ground(hex(47), -10, REALM.moon.dark), ground(hex(41), -12, "#4c4a96"), star(34, 12, GLOW, -14), star(34, 102, K.SNOW, -15.5));
}
