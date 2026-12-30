// Drafts at world size: caravans, their animals, the kingdoms' stalls, the smuggler and the machines.
import { S, box, hoop, wheel, crate, barrel, sack, lantern, ringZ, legs, canopy } from "./kit.mjs";
import * as K from "./kit.mjs";
const { WOOD, WOOD_LIGHT, WOOD_DARK, IRON, ROPE, BRASS, BRASS_LIGHT, SEA, DEEP, FOAM, GLASS, PEARL, SAND, SAND_DARK, GOLD, EMBER, FLAME, MAROON, COAL, SILVER, NIGHT, VIOLET, ICE, SNOW, MOON } = K;
const at = (shape, x, y, z, deg = 0) => S.move(deg ? S.turn(shape, "y", deg) : shape, x, y, z);

// ---------------------------------------------------------------- animals (facing -z)
export function mule(coat = "#7c6249", dark = "#4a3828") {
  const body = S.loft([ringZ(44, -82, 5, 7), ringZ(36, -80, 17, 18), ringZ(12, -76, 20, 21), ringZ(-14, -77, 19, 20), ringZ(-34, -82, 16, 18), ringZ(-42, -86, 8, 10)], ({ row, col }) => (col > 2 && col < 7 ? "#a08a70" : row % 2 ? coat : "#745a42"));
  const neck = S.tube([[0, -86, -34], [0, -104, -48], [0, -120, -58]], [14, 10, 8.5], coat, 7);
  const head = S.loft([ringZ(-50, -124, 8, 9, 7), ringZ(-64, -122, 7.5, 9, 7), ringZ(-80, -112, 5.6, 6.5, 7), ringZ(-88, -108, 4.6, 5, 7)], ({ row }) => (row === 2 ? "#b3a08a" : coat));
  const ears = S.both(S.turn(S.plate([[-55, -128], [-56, -142], [-50, -156], [-45, -142], [-46, -128]], 3.4, coat, { rim: dark }), "z", 20, [0, -130, 0])), eyes = S.both(S.gem([7.2, -125, -66], 1.6, 1.8, "#15100c", 5));
  const mane = S.join(Array.from({ length: 6 }, (_v, i) => S.plate([[-26 - i * 6, -96 - i * 7], [-20 - i * 6, -106 - i * 7], [-32 - i * 6, -108 - i * 7]], 2.2, dark)));
  const tail = S.tube([[0, -86, 44], [0, -70, 52], [0, -44, 52]], [2.5, 3, 4.5], dark, 5);
  const halter = at(S.turn(S.tube(Array.from({ length: 11 }, (_v, i) => [Math.sin((i / 10) * 6.283) * 17, 0, Math.cos((i / 10) * 6.283) * 20]), 3, MAROON, 5), "x", 52), 0, -88, -36);
  return S.join(body, neck, head, ears, eyes, mane, tail, halter, legs([[11, 32, -74, 4], [11, -28, -74, -3]], 5, coat, dark));
}
export function turtle() {
  const plate = [DEEP, SEA, "#17707a", GLASS];
  const shell = S.scale(S.lathe([[-22, 60], [-34, 62], [-52, 54], [-70, 38], [-82, 18], [-86, 1]], ({ row, col }) => (row === 0 ? BRASS : (row + col) % 3 === 0 ? GLASS : plate[(row * 2 + col) % 3]), 12, { facet: true }), 0.92, 1, 1.12);
  const rim = S.scale(S.lathe([[-18, 58], [-24, 66], [-30, 61]], BRASS_LIGHT, 12), 0.92, 1, 1.12), belly = S.scale(S.lathe([[-10, 42], [-20, 58]], "#d9c792", 12), 0.92, 1, 1.12);
  const skin = "#4f9488", neck = S.tube([[0, -30, -58], [0, -42, -78], [0, -54, -92]], [15, 12, 11], skin, 8);
  const head = S.loft([ringZ(-84, -60, 9, 9, 8), ringZ(-96, -62, 14, 13, 8), ringZ(-110, -59, 13, 11, 8), ringZ(-122, -54, 7, 6, 8)], ({ row }) => (row === 2 ? "#79b8a6" : skin));
  const eye = S.both(S.gem([12.6, -65, -104], 2.8, 3, "#0b1a1c", 6));
  const flipper = (z, len, sweep) => S.both(S.loft([[44, -20, z, 9, 7], [64, -13, z + sweep * 0.5, 13, 5], [64 + len, -4, z + sweep, 9, 3]].map(([x, y, zz, w, h]) => Array.from({ length: 7 }, (_v, i) => { const a = (i / 7) * 6.283; return [x, y - Math.cos(a) * h, zz - Math.sin(a) * w]; })), ({ row }) => (row ? "#5fa899" : skin)));
  const barn = S.join([[20, -80, 12], [-26, -72, -14], [8, -86, -6]].map(([x, y, z]) => S.move(S.lathe([[4, 6], [0, 5], [-4, 2.4]], PEARL, 6), x, y, z)));
  const howdah = S.join(crate(30, [0, -84, 6], { mark: GLASS }), S.both(S.tube([[14, -84, 6], [44, -58, 6], [56, -34, 6]], 2, ROPE, 4)), lantern([0, -114, 6], GLASS, BRASS, 0.9));
  return S.join(shell, rim, belly, neck, head, eye, flipper(-38, 26, -14), flipper(40, 14, 20), S.tube([[0, -20, 66], [0, -12, 84]], [6, 1.5], skin, 5), barn, howdah);
}
export function camel() {
  const coat = "#b5622b", light = "#d68a3f", dark = "#5b2413";
  const body = S.loft([ringZ(48, -110, 5, 7), ringZ(38, -108, 19, 20), ringZ(12, -106, 23, 25), ringZ(-16, -107, 22, 24), ringZ(-36, -112, 17, 20), ringZ(-46, -116, 8, 10)], ({ row }) => (row % 2 ? coat : "#a95725"));
  const hump = (z) => S.move(S.lathe([[4, 18], [-10, 15], [-24, 8], [-30, 1]], ({ row }) => (row === 2 ? FLAME : row === 1 ? EMBER : light), 8), 0, -126, z);
  const neck = S.tube([[0, -112, -40], [0, -104, -62], [0, -118, -80], [0, -144, -84], [0, -158, -86]], [16, 13, 11, 9, 8.5], coat, 7);
  const head = S.loft([ringZ(-78, -162, 8, 9, 7), ringZ(-92, -161, 8, 9, 7), ringZ(-106, -154, 7, 7, 7), ringZ(-114, -150, 5, 5, 7)], ({ row }) => (row === 2 ? light : coat));
  const flame = (z, y, k, lean = 0) => S.turn(S.plate([[z - 4 * k, y], [z - 6 * k, y - 9 * k], [z - 1 * k, y - 13 * k], [z + 1 * k, y - 23 * k], [z + 6 * k, y - 11 * k], [z + 5 * k, y]], 2.6 * k, ({ col }) => (col > 1 && col < 4 ? FLAME : EMBER), { rim: EMBER }), "x", lean, [0, y, z]);
  const mane = S.join(flame(-80, -168, 0.9), flame(-73, -156, 0.9, -30), flame(-71, -142, 0.85, -40), flame(-69, -128, 0.8, -45), flame(-62, -115, 0.7, -20));
  const tail = S.join(S.tube([[0, -112, 48], [0, -96, 57], [0, -76, 56]], [3, 2.4, 2.2], coat, 5), S.flip(S.scale(flame(56, 72, 0.7), 1, -1, 1)) && S.scale(flame(56, 74, 0.8), 1, -1, 1));
  const rug = S.loft([[-18, 1], [-8, 1.02], [10, 1.02], [20, 1]].map(([z, k]) => Array.from({ length: 10 }, (_v, i) => { const a = -1.9 + (i / 9) * 3.8; return [Math.sin(a) * 25.5 * k, -107 - Math.cos(a) * 27 * k, z]; })), ({ row }) => (row === 1 ? MAROON : GOLD), { caps: false });
  const packs = S.both(S.join(crate(24, [36, -88, 2], { mark: EMBER }), S.tube([[8, -132, 2], [24, -122, 2], [30, -110, 2]], 1.8, ROPE, 4)));
  return S.join(body, hump(18), hump(-18), neck, head, S.both(S.gem([7.4, -163, -94], 1.8, 2, "#160b06", 5)), S.both(S.turn(S.plate([[-82, -168], [-79, -177], [-76, -168]], 1.6, coat), "z", 25, [0, -168, 0])), mane, tail, rug, packs, legs([[13, 32, -100, 5], [13, -32, -102, -4]], 5.4, coat, dark));
}
export function elk() {
  const coat = "#c9d8e6", shade = "#93aecb", dark = "#4b6289";
  const body = S.loft([ringZ(46, -106, 5, 7), ringZ(38, -104, 17, 18), ringZ(12, -100, 19, 20), ringZ(-14, -101, 20, 22), ringZ(-36, -108, 18, 21), ringZ(-46, -113, 9, 11)], ({ row, col }) => (col < 2 || col > 7 ? SNOW : row % 2 ? coat : "#b7cadd"));
  const neck = S.tube([[0, -112, -38], [0, -128, -52], [0, -146, -60]], [17, 13, 9], ({ col }) => (col % 3 ? SNOW : coat), 8);
  const ruff = S.join(Array.from({ length: 7 }, (_v, i) => { const a = -1.5 + (i / 6) * 3; return S.plate([[-44, -112], [-52, -96], [-58, -114]], 5, i % 2 ? SNOW : coat) && S.turn(S.move(S.turn(S.gem([0, 0, 0], 6, 16, i % 2 ? SNOW : ICE, 5), "x", 180), 0, -106, -54), "y", (a * 180) / Math.PI * 0.4, [0, 0, -40]); }));
  const head = S.loft([ringZ(-52, -150, 8, 9, 7), ringZ(-66, -150, 8, 9, 7), ringZ(-82, -142, 6, 6.6, 7), ringZ(-92, -138, 4.8, 5, 7)], ({ row }) => (row === 2 ? shade : coat));
  const spike = (p, q, r = 3) => S.tube([p, q], [r, 0.4], ICE, 5);
  const antler = S.both(S.join(S.tube([[5, -156, -56], [16, -174, -50], [32, -190, -44], [36, -212, -46]], [3.6, 3.4, 3, 0.6], ({ row }) => (row ? ICE : GLASS), 5), spike([16, -174, -50], [14, -190, -66]), spike([24, -182, -47], [22, -206, -54]), spike([32, -190, -44], [52, -204, -40]), spike([32, -192, -44], [30, -212, -30])));
  const blanket = S.loft([[-16, 1], [-6, 1.02], [12, 1.02], [22, 1]].map(([z, k]) => Array.from({ length: 10 }, (_v, i) => { const a = -1.9 + (i / 9) * 3.8; return [Math.sin(a) * 22.5 * k, -101 - Math.cos(a) * 23.5 * k, z]; })), ({ row }) => (row === 1 ? NIGHT : SILVER), { caps: false });
  const packs = S.both(S.join(crate(23, [33, -86, 3], { mark: VIOLET }), S.tube([[6, -125, 3], [22, -116, 3], [27, -106, 3]], 1.8, ROPE, 4)));
  return S.join(body, neck, ruff, head, S.both(S.gem([7.4, -152, -68], 1.8, 2, "#1f59c9", 5)), S.both(S.turn(S.plate([[-60, -156], [-56, -168], [-52, -156]], 1.6, coat, { rim: shade }), "z", 45, [0, -156, 0])), antler, blanket, packs, S.gem([0, -112, 47], 5, 9, SNOW, 6), legs([[11, 32, -98, 5], [11, -30, -100, -4]], 4.6, coat, dark));
}

// ---------------------------------------------------------------- caravans (front at -z)
const shafts = (x, y, from, to, col = WOOD) => S.both(S.tube([[x, y, from], [x * 0.95, y - 8, to]], 3, col, 5));
const planks = (w, y0, y1, za, zb, a = WOOD_LIGHT, b = WOOD, n = 4) => S.join(Array.from({ length: n }, (_v, i) => { const h = (y1 - y0) / n; return S.join(box([-w, y0 + h * i, za], [-w + 4, y0 + h * (i + 0.94), zb], i % 2 ? a : b), box([w, y0 + h * i, za], [w - 4, y0 + h * (i + 0.94), zb], i % 2 ? a : b), box([-w, y0 + h * i, zb], [w, y0 + h * (i + 0.94), zb - 4], i % 2 ? b : a), box([-w, y0 + h * i, za], [w, y0 + h * (i + 0.94), za + 4], i % 2 ? b : a)); }));
const pennant = ([x, y, z], tall, col, pole = WOOD_DARK) => S.join(S.tube([[x, y, z], [x, y - tall, z]], 1.8, pole, 5), S.move(S.plate([[0, 0], [0, 16], [30, 8]], 1.4, col), x, y - tall, z), S.gem([x, y - tall - 3, z], 3, 4, BRASS_LIGHT, 5));

export function handcart() {
  return S.join(box([-28, -34, -40], [28, -39, 42], WOOD), planks(28, -39, -56, -40, 42, WOOD_LIGHT, WOOD, 2), at(wheel(25, 0, 0), 35, 0, 4), at(wheel(25, 0, 0), -35, 0, 4), S.tube([[-35, -25, 4], [35, -25, 4]], 3, IRON, 6),
    shafts(24, -38, -38, -92), S.tube([[-24, -46, -88], [24, -46, -88]], 2.6, WOOD_DARK, 5), S.both(S.tube([[22, -35, 34], [22, 0, 38]], 3, WOOD_DARK, 5)), crate(32, [-6, -39, -14]), crate(28, [6, -39, 22]), sack(9, [17, -52, -24]));
}
export function muleCart() {
  const bed = S.join(box([-36, -40, -50], [36, -46, 58], WOOD), planks(36, -46, -72, -50, 58, WOOD_LIGHT, WOOD, 3), at(wheel(33, 0, 0, { spokes: 8 }), 45, 0, 8), at(wheel(33, 0, 0, { spokes: 8 }), -45, 0, 8), S.tube([[-45, -33, 8], [45, -33, 8]], 3.6, IRON, 6), shafts(27, -50, -50, -160));
  return S.join(bed, crate(34, [-15, -46, -28]), crate(34, [15, -46, 6]), crate(30, [-14, -46, 36]), barrel(12, 32, [18, -46, 40]), sack(11, [18, -46, -32]), at(mule(), 0, 0, -118));
}
function wagonBase(w, za, zb, floor, { r = 34, side = 26, trim = WOOD_DARK, wood = [WOOD_LIGHT, WOOD], metal = IRON, z = [za + 34, zb - 34] } = {}) {
  return S.join(box([-w, floor, za], [w, floor - 8, zb], trim), planks(w, floor - 8, floor - 8 - side, za, zb, wood[0], wood[1], 3), z.map((zz) => S.join([1, -1].map((s) => at(wheel(r, 0, 0, { spokes: 8, thick: 4.6, hub: metal }), s * (w + 9), 0, zz)).concat(S.tube([[-w - 9, -r, zz], [w + 9, -r, zz]], 4, IRON, 6)))));
}
export function coveredWagon() {
  const w = 40, za = -64, zb = 74, f = -42;
  return S.join(wagonBase(w, za, zb, f), canopy([[-60, 41, -146], [-34, 43, -150], [-8, 42, -147], [18, 43, -150], [44, 42, -147], [70, 41, -146]], -74, ["#e6dcc0", "#d3c5a0"]), crate(34, [-16, -50, -44]), barrel(13, 34, [20, -50, -44]), box([-34, -72, -76], [34, -78, -60], WOOD_LIGHT), sack(10, [30, -76, 78]) && null, lantern([34, -112, -66], FLAME), shafts(27, -52, -64, -176), at(mule(), 0, 0, -134));
}
export function merchantWagon() {
  const w = 46, za = -86, zb = 86, f = -44, roof = -164;
  const wall = S.join(box([-w + 3, f - 8, za + 22], [w - 3, roof + 14, zb - 3], ["#8a2b26", "#7d2a22", "#92352b"]), S.both(S.join([-34, 2, 38].map((z) => S.join(box([w - 4, -92, z], [w - 0.5, -128, z + 26], [BRASS, GLASS, "#f3cf7a"]), box([w - 4, -108, z], [w + 0.6, -111, z + 26], BRASS), box([w - 4, -92, z + 11.5], [w + 0.6, -128, z + 14.5], BRASS))))), S.both(S.join([za + 22, -40, -4, 32, zb - 3].map((z) => box([w - 4, f - 8, z - 2], [w + 1.5, roof + 12, z + 2], BRASS_LIGHT)))));
  const top = S.loft([[-w - 8, -150], [-w - 2, -160], [-26, -174], [0, -179], [26, -174], [w + 2, -160], [w + 8, -150], [w - 2, -154], [-w + 2, -154]].reduce((rings, _p, _i, all) => (rings.length ? rings : [za + 4, zb + 8].map((z) => all.map(([x, y]) => [x, y, z]))), []), ({ col }) => (col % 2 ? "#2d5b4c" : "#24493e"), { facet: true });
  return S.join(wagonBase(w, za, zb, f, { r: 36, side: 20, wood: ["#a13d31", "#8a2b26"], metal: BRASS }), wall, top, box([-40, -72, za - 4], [40, -78, za + 20], WOOD_LIGHT), crate(30, [-18, -176, 24]), crate(26, [14, -177, 40]), barrel(12, 28, [6, -178, -8]), sack(11, [24, -172, 8]), S.both(lantern([w + 2, -122, za + 8], FLAME, BRASS)), pennant([0, -178, zb - 10], 44, GOLD), shafts(30, -56, za, -240), S.both(at(mule("#8d8178", "#3b322e"), 24, 0, -166)));
}
/** The grand caravan, and in its royal colours the royal caravan. */
function greatCaravan({ hull, hullB, cloth, cloths, mules }) {
  const w = 54, za = -112, zb = 116, f = -48, roof = -176;
  const wall = S.join(box([-w + 3, f - 8, za + 26], [w - 3, roof + 12, zb - 3], [hull, hullB, hull]));
  const windows = S.both(S.join([-68, -22, 24, 70].map((z, i) => S.join(S.move(S.turn(S.lathe([[0, 15], [-3, 15.5], [-4, 12]], BRASS_LIGHT, 8), "z", 90), w - 5, -118, z + 6), S.move(S.turn(S.lathe([[0, 12], [-4.4, 11.4]], [GLASS, FLAME, ICE, MOON][i], 8), "z", 90), w - 5, -118, z + 6))).concat([za + 26, -44, 2, 48, 94, zb - 3].map((z) => box([w - 5, f - 8, z - 2.5], [w + 1.8, roof + 10, z + 2.5], GOLD))).concat([box([w - 5, -78, za + 26], [w + 1.4, -83, zb - 3], GOLD), box([w - 5, -152, za + 26], [w + 1.4, -157, zb - 3], GOLD)])));
  const profile = [[-w - 10, -160], [-w - 3, -172], [-36, -192], [0, -204], [36, -192], [w + 3, -172], [w + 10, -160], [w - 2, -166], [-w + 2, -166]];
  const top = S.loft([[za + 2, 1], [za + 14, 1.03], [zb - 4, 1.03], [zb + 10, 1]].map(([z, k]) => profile.map(([x, y]) => [x * k, y * k + (k - 1) * 160, z])), ({ col, row }) => (row === 1 ? cloths[1 - (col % 2)] : GOLD), { facet: true });
  const dome = S.join([[-54, GLASS, SEA], [4, FLAME, EMBER], [62, MOON, VIOLET]].map(([z, a, b]) => S.move(S.join(S.lathe([[4, 22], [-6, 22], [-10, 19]], GOLD, 9), S.lathe([[-10, 18], [-24, 19], [-38, 11], [-46, 2]], ({ col, row }) => ((row + col) % 2 ? a : b), 9), S.gem([0, -52, 0], 5, 8, GOLD, 6)), 0, -196, z)));
  const front = S.join(box([-46, -76, za - 6], [46, -83, za + 26], WOOD_LIGHT), box([-46, -83, za + 20], [46, -104, za + 26], cloths[0]), S.both(lantern([w - 2, -128, za + 10], FLAME, GOLD, 1.3)), S.move(S.turn(S.lathe([[0, 17], [-4, 18], [-6, 14]], GOLD, 10), "x", 90), 0, -58, za - 3), S.gem([0, -58, za - 10], 7, 9, PEARL, 6));
  const load = S.both(S.join(crate(26, [w + 16, -46, 8], { mark: GOLD }), box([w - 4, -40, -10], [w + 32, -46, 26], WOOD_DARK)));
  return S.join(wagonBase(w, za, zb, f, { r: 40, side: 20, wood: [hull, hullB], trim: GOLD, metal: GOLD, z: [za + 36, zb - 38] }), wall, windows, top, dome, front, load, pennant([0, -160, zb + 6], 78, cloth, GOLD), S.both(pennant([w + 4, -168, za + 8], 40, GLASS, GOLD)), shafts(32, -60, za, -276, GOLD), S.both(at(mule(...mules), 27, 0, -196)));
}
export const grandCaravan = () => greatCaravan({ hull: "#1f3f7a", hullB: "#17325f", cloth: "#a12e3a", cloths: ["#8c2430", "#a12e3a"], mules: ["#d6cfc4", "#6f675e"] });
/** White and crimson, a crown over its middle dome, a banner on every corner and chests of gold on board. */
export function royalCaravan() {
  const crown = S.join(S.lathe([[0, 27], [-12, 29]], GOLD, 10), S.join(Array.from({ length: 5 }, (_v, i) => S.turn(S.join(S.move(S.plate([[-8, 0], [-5, -13], [0, -24], [5, -13], [8, 0]], 3, GOLD), 0, -10, -27), S.gem([0, -37, -27], 4, 6, [EMBER, GLASS, MOON, FLAME, PEARL][i], 5)), "y", i * 72))));
  const chest = (z) => S.join(box([-15, -204, z - 11], [15, -217, z + 11], [WOOD, WOOD_DARK, WOOD_DARK]), box([-16, -217, z - 12], [16, -221, z + 12], GOLD), S.gem([0, -219, z], 9, 8, FLAME, 6));
  const banners = S.both(S.join([-104, 118].map((z) => S.join(S.tube([[58, -160, z], [58, -246, z]], 2.6, GOLD, 5), S.gem([58, -252, z], 5, 8, MOON, 5), S.move(S.turn(S.plate([[0, 0], [30, 0], [30, 44], [15, 34], [0, 44]], 1.6, ({ row }) => (row ? "#8c2430" : "#a12e3a"), { rim: GOLD, edge: 0.15 }), "y", 90), 58, -240, z)))));
  return S.join(greatCaravan({ hull: "#e2dccd", hullB: "#c9c1ae", cloth: "#8c2430", cloths: ["#5b2a78", "#7a3a9c"], mules: ["#f1ede4", "#8c2430"] }), S.move(crown, 0, -246, 4), chest(33), chest(-25), banners);
}

// ---------------------------------------------------------------- stalls (counter faces -z)
export function tideStall() {
  const hull = S.loft([[-92, 3, -62], [-66, 24, -50], [0, 32, -46], [66, 24, -50], [92, 3, -62]].map(([x, d, top]) => [[x, top, -d], [x, -18, -d * 0.72], [x, -4, 0], [x, -18, d * 0.72], [x, top, d], [x, top + 3, 0]]), ({ col }) => (col === 0 || col === 3 ? SEA : col === 1 || col === 2 ? DEEP : WOOD_LIGHT), { facet: true });
  const rail = S.join([-1, 1].map((s) => S.tube([[-92, -64, s * 3], [-66, -52, s * 25], [0, -48, s * 33], [66, -52, s * 25], [92, -64, s * 3]], 3, BRASS_LIGHT, 5)));
  const posts = S.join([-60, 60].map((x) => S.tube([[x, -46, 18], [x, -146, 18]], 3.4, BRASS, 6)));
  const shell = S.join(Array.from({ length: 9 }, (_v, i) => { const a = ((i - 4) / 4) * 76, c = i % 2 ? GLASS : FOAM; return S.move(S.turn(S.turn(S.plate([[-9, 0], [-19, -82], [0, -92], [19, -82], [9, 0]], 4, c, { rim: SEA }), "y", 90), "z", a), 0, -146, 14 - Math.abs(i - 4) * 1.4); }));
  const pearl = S.join(S.move(S.lathe([[-9, 0], [-6, 7], [0, 10], [6, 7], [9, 0]], PEARL, 9), 0, -150, 2), S.move(S.lathe([[6, 14], [2, 15], [0, 11]], BRASS, 9), 0, -141, 2));
  const goods = S.join(S.gem([-42, -66, -6], 6, 14, GLASS, 5), S.gem([-32, -62, 4], 5, 11, FOAM, 5), at(S.lathe([[0, 9], [-12, 10], [-20, 5], [-26, 5]], GLASS, 8), -8, -49, -2), at(S.lathe([[0, 8], [-14, 9], [-22, 4], [-27, 4.4]], BRASS_LIGHT, 8), 16, -49, 4), barrel(10, 22, [42, -50, 2], "#2c6f78", BRASS));
  const net = S.join(Array.from({ length: 6 }, (_v, i) => S.tube([[-60 + i * 24, -132, 18], [-52 + i * 22, -112, 21]], 0.9, ROPE, 4)));
  return S.join(hull, rail, posts, shell, pearl, goods, net, crate(28, [-84, 0, 40], { mark: GLASS }), barrel(14, 34, [82, 0, 44], "#2c6f78", BRASS));
}
export function sunStall() {
  const counter = S.join(box([-74, 0, -22], [74, -42, 16], [SAND, SAND, SAND_DARK]), box([-80, -42, -28], [80, -50, 22], [SAND, GOLD, GOLD]), box([-80, 0, -26], [80, -8, 20], SAND_DARK), S.join([-48, 0, 48].map((x) => S.join(S.move(S.turn(S.lathe([[0, 12], [-3, 12]], GOLD, 10), "x", 90), x, -25, -21), S.gem([x, -25, -25], 5, 7, EMBER, 6)))));
  const posts = S.join([[-72, 44], [72, 44], [-72, -18], [72, -18]].map(([x, z]) => S.join(S.tube([[x, z > 0 ? 0 : -50, z], [x, -122, z]], 3.6, GOLD, 6), S.gem([x, -126, z], 5, 8, EMBER, 6))));
  const rows = [[-1, -112], [-0.5, -128], [0, -158], [0.5, -128], [1, -112]];
  const tent = S.join(Array.from({ length: 8 }, (_v, i) => { const x0 = -84 + i * 21, x1 = x0 + 21, c = i % 2 ? MAROON : "#e7c987"; return S.join([0, 1, 2, 3].map((k) => { const [a, ya] = rows[k], [b, yb] = rows[k + 1], za = 13 + a * 42, zb = 13 + b * 42; return [[0, 1, 2, 3], [3, 2, 1, 0]].map((o) => { const q = [[x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]]; return { vertices: o.map((n) => [...q[n]]), faces: [[0, 1, 2, S.colour(c)], [0, 2, 3, S.colour(c)]], alpha: [0, 0] }; }); }).flat(), S.move(S.turn(S.plate([[0, 0], [21, 0], [10.5, 14]], 1.2, c), "y", -90), x0 + 21, -112, -29)); }));
  const sun = S.move(S.join(S.move(S.turn(S.lathe([[3, 17], [-3, 17], [-5, 12]], GOLD, 12), "x", 90), 0, 0, 0), S.join(Array.from({ length: 10 }, (_v, i) => S.turn(S.turn(S.plate([[-5, -17], [0, -34], [5, -17]], 2, i % 2 ? FLAME : EMBER), "y", 90), "z", i * 36)))), 0, -176, 12);
  const bowl = (x, c) => at(S.join(S.lathe([[0, 6], [-7, 12], [-9, 12.5]], BRASS, 9), S.lathe([[-8, 11.4], [-15, 6], [-19, 0.5]], c, 9)), x, -50, -4);
  const lamp = at(S.join(S.lathe([[0, 6], [-3, 4], [-6, 10], [-12, 11], [-16, 5], [-21, 1]], GOLD, 8), S.tube([[8, -9, 0], [18, -12, 0], [24, -18, 0]], [3, 2.4, 1.6], GOLD, 5)), 50, -50, 0);
  return S.join(counter, posts, tent, sun, bowl(-52, EMBER), bowl(-26, "#d8a22c"), bowl(0, MAROON), lamp, sack(15, [-88, 0, -30], "#caa765"), sack(12, [-104, 0, -8], "#b98d4c"), crate(28, [94, 0, 0], { slat: SAND, frame: SAND_DARK, mark: EMBER }));
}
export function moonStall() {
  const counter = S.join(box([-70, 0, -20], [70, -44, 16], [SILVER, NIGHT, "#232555"]), box([-78, -44, -27], [78, -51, 22], [SILVER, SILVER, "#8f99b6"]), box([-76, 0, -24], [76, -6, 20], SILVER), S.join([-50, -25, 0, 25, 50].map((x, i) => S.join(S.move(S.turn(S.turn(S.plate([[-7, 0], [0, -10], [7, 0], [0, 10]], 2.4, i % 2 ? VIOLET : MOON), "y", 90), "z", 0), x, -25, -21)))));
  const crescent = S.move(S.scale(S.turn(S.loft(Array.from({ length: 15 }, (_v, i) => { const a = -2.35 + (i / 14) * 4.7, t = Math.max(0.02, Math.cos((a / 2.35) * 1.5)), r = 62; return Array.from({ length: 6 }, (_w, k) => { const b = (k / 6) * 6.283; return [Math.sin(a) * (r + Math.cos(b) * 11 * t), -Math.cos(a) * (r + Math.cos(b) * 11 * t) + 8 * t, Math.sin(b) * 7 * t]; }); }), ({ col }) => (col % 2 ? MOON : "#d6cf9b")), "z", 0), 1), 0, -112, 20);
  const shard = (x, z, h, r, c, lean) => S.turn(S.move(S.loft([S.oval(0, r, r, 6), S.oval(-h * 0.7, r * 0.82, r * 0.82, 6), S.oval(-h, 0.4, 0.4, 6)], c, { facet: true }), x, 0, z), "z", lean, [x, 0, z]);
  const ice = S.join(shard(-84, 14, 96, 11, ICE, -8), shard(-98, 2, 58, 9, "#7fbdec", -18), shard(-72, 32, 62, 8, SNOW, 6), shard(84, 14, 104, 11, ICE, 8), shard(98, 0, 54, 9, "#7fbdec", 18), shard(74, 32, 70, 8, SNOW, -5));
  const drape = S.join([-1, 1].map((s) => S.join(Array.from({ length: 4 }, (_v, i) => S.move(S.turn(S.plate([[-9, 0], [9, 0], [6, 40 - i * 7], [0, 48 - i * 7], [-6, 40 - i * 7]], 2, i % 2 ? VIOLET : NIGHT, { rim: SILVER }), "y", 90), s * (56 - i * 12), -152 - i * 7, 20)))));
  const star = S.join([[0, -118, 20, 9], [-22, -96, 16, 4.5], [24, -100, 16, 5]].map(([x, y, z, r]) => S.join(S.gem([x, y, z], r * 0.6, r * 1.7, MOON, 4), S.move(S.turn(S.gem([0, 0, 0], r * 0.6, r * 1.4, MOON, 4), "z", 90), x, y, z))));
  const goods = S.join(at(S.lathe([[0, 9], [-3, 6], [-9, 11], [-18, 11], [-25, 5], [-27, 0.5]], ICE, 9), -44, -51, -2), at(S.lathe([[0, 7], [-12, 8], [-19, 4], [-24, 4.4]], VIOLET, 8), -16, -51, 0), box([8, -51, -10], [34, -56, 8], "#5a3b96"), box([10, -56, -8], [32, -60, 6], "#3a5fa8"), S.gem([52, -66, -2], 7, 13, SNOW, 6));
  return S.join(counter, crescent, ice, drape, star, goods);
}
export function smuggler() {
  const w = 34, cloth = ["#2b2632", "#3a3143"];
  const cart = S.join(wagonBase(w, -46, 58, -34, { r: 26, side: 18, wood: ["#4a3a30", "#382b24"], trim: "#241b16", z: [-18, 32] }), canopy([[-44, 35, -112], [-18, 37, -117], [8, 36, -114], [34, 37, -117], [56, 35, -112]], -60, cloth));
  const flap = S.join(box([-36, -52, -76], [36, -57, -44], ["#5c2f5e", "#3f2143", "#3f2143"]), S.both(S.tube([[32, -54, -74], [32, 0, -74]], 2.4, "#241b16", 5)), S.both(S.tube([[34, -100, -44], [38, -88, -78]], 1.8, "#241b16", 5)), S.move(S.turn(S.plate([[-38, 0], [38, 0], [34, 12], [18, 8], [0, 14], [-18, 8], [-34, 12]], 1.6, "#5c2f5e"), "y", 90), 0, -90, -78));
  const crown = at(S.join(S.lathe([[0, 9], [-5, 9.6]], GOLD, 9, { caps: false }), S.join(Array.from({ length: 5 }, (_v, i) => S.turn(S.join(S.move(S.plate([[-3.4, -4], [0, -15], [3.4, -4]], 1.2, GOLD), 0, 0, 0) && S.move(S.turn(S.plate([[-3.4, -4], [0, -15], [3.4, -4]], 1.2, GOLD), "y", 90), 0, 0, -9.4), S.gem([0, -16, -9.4], 1.8, 2.4, GLASS, 5)), "y", i * 72)))), 2, -57, -60);
  const chest = at(S.join(box([-11, 0, -8], [11, -10, 8], ["#4d3219", "#3b2612", "#3b2612"]), box([-12, -10, -9], [12, -16, 9], ["#6a4522", "#4d3219", "#4d3219"]), box([-2, -7, -10], [2, -13, 0], GOLD)), -22, -57, -60);
  const gem = S.join(at(S.lathe([[0, 6], [-4, 4]], "#241b16", 7), 24, -57, -60), S.gem([24, -70, -60], 5, 8, "#c03be0", 6));
  return S.join(cart, flap, crown, chest, gem, lantern([-38, -92, -60], "#b14be8", "#1d1a22", 1.3), lantern([38, -92, -60], "#b14be8", "#1d1a22", 1.3), crate(26, [58, 0, 8], { slat: "#4a3a30", frame: "#2b211b", mark: "#b14be8" }), sack(12, [-54, 0, -20], "#4f4657", "#8a6d3f"), barrel(12, 30, [60, 0, 40], "#4a3a30"));
}

// ---------------------------------------------------------------- machines
export function crabPots() {
  const pot = (x, z, k, deg) => at(S.scale(S.join(S.lathe([[0, 30], [-3, 30.5], [-5, 29]], WOOD, 10), S.join(Array.from({ length: 10 }, (_v, i) => S.turn(S.tube([[0, -3, -29], [0, -22, -27], [0, -36, -14], [0, -40, -5]], 1.6, i % 2 ? ROPE : WOOD_LIGHT, 4), "y", i * 36))), [[-15, 28.6], [-28, 23]].map(([y, r]) => S.move(S.turn(hoop(r, 1.4, ROPE, { points: 10 }), "z", 90), 0, y, 0)), S.lathe([[-38, 8], [-42, 8.4]], WOOD, 8), crab(0, -5)), k), x, 0, z, deg);
  const crab = (x, y) => at(S.join(S.scale(S.lathe([[0, 8], [-5, 13], [-10, 9], [-12, 1]], ({ col }) => (col % 2 ? "#d6482e" : "#e8693f"), 8), 1.2, 1, 0.9), S.both(S.join(S.tube([[12, -5, -4], [18, -9, -12], [14, -11, -18]], [2.6, 2.4, 3.6], "#d6482e", 5), [2, 7].map((z) => S.tube([[12, -4, z], [20, -8, z + 2], [23, 0, z + 4]], 1.2, "#b7391f", 4)), S.gem([4, -14, -9], 1.6, 3, "#1a0d0a", 5)))), x, y, 0);
  const tub = at(S.join(S.lathe([[0, 30], [-26, 34], [-28, 34], [-24, 31]], ({ col }) => (col % 2 ? WOOD : WOOD_LIGHT), 11), S.lathe([[-20, 31], [-21, 0.5]], SEA, 11), S.lathe([[-9, 32.4], [-14, 33.4]], BRASS, 11, { caps: false }), [[-8, 6, 20], [10, -4, -30], [2, 14, 80]].map(([x, z, d]) => S.move(S.turn(S.scale(S.join(S.tube([[0, 0, -14], [0, 0, -4], [0, 0, 8], [0, 0, 16]], [2, 6, 5, 1.4], "#6f8fa3", 7), S.plate([[14, 0], [24, -7], [22, 0], [24, 7]], 1.4, "#557388")), 1), "y", d), x, -25, z))), 38, 0, 22);
  const buoy = at(S.join(S.lathe([[0, 3], [-6, 10], [-16, 10], [-22, 3]], ({ row }) => (row === 1 ? SNOW : "#c2372b"), 8), S.tube([[0, -22, 0], [0, -48, 0]], 1.6, WOOD, 5), S.move(S.plate([[0, 0], [0, 12], [18, 6]], 1, GLASS), 0, -48, 0)), -52, 0, 34);
  return S.join(pot(-22, -10, 1, 0), pot(26, -30, 0.85, 30), tub, buoy, crab(-60, 0) && at(crab(0, 0), -62, 0, -14, 40));
}
export function scarabs() {
  const mound = S.join(S.lathe([[0, 58], [-12, 48], [-26, 32], [-38, 17], [-40, 11]], ({ row, col }) => ((row + col) % 2 ? SAND : "#bd9450"), 11), S.lathe([[-38, 12], [-39, 0.5]], "#1d140c", 11));
  const beetle = (gold) => S.join(S.scale(S.lathe([[-2, 11], [-9, 13], [-16, 9], [-19, 1]], ({ col }) => (col % 2 ? gold : "#17606d"), 8), 0.9, 1, 1.25), S.scale(S.move(S.lathe([[-3, 6], [-9, 7.4], [-13, 1]], "#0f4a58", 7), 0, 0, -18), 1), S.plate([[-13, -20], [14, -20.5], [14, -18], [-13, -17]], 0.9, GOLD), S.both(S.join([-10, 0, 10].map((z) => S.tube([[9, -7, z], [18, -11, z * 1.2], [23, 0, z * 1.5]], 1.4, "#20160f", 4)), S.tube([[3, -8, -23], [7, -11, -30], [3, -10, -34]], 1.3, "#20160f", 4))));
  const ore = (c) => S.join(S.gem([0, -26, 2], 9, 9, "#5b554d", 5), S.gem([3, -29, -2], 5, 6, c, 5));
  const row = [[-40, -40, 35, BRASS_LIGHT, "#4b8a57"], [2, -62, 0, GOLD, "#4b8a57"], [44, -38, -40, BRASS_LIGHT, "#4b8a57"], [-6, -22, 10, GOLD, "#4b8a57", -28]].map(([x, z, d, g, o, y = 0]) => at(S.join(beetle(g), ore(o)), x, y, z, d));
  const pile = S.join([[58, 14, 13], [70, 26, 11], [52, 32, 11], [61, 22, 10, -13]].map(([x, z, r, y = 0], i) => S.join(S.gem([x, y - r * 0.7, z], r, r, i % 2 ? "#5b554d" : "#6b6459", 6), S.gem([x + 3, y - r * 1.1, z - 5], r * 0.5, r * 0.55, "#4b8a57", 5))));
  const obelisk = at(S.join(S.loft([[0, 12], [-60, 8], [-74, 0.5]].map(([y, r]) => [[r, y, r], [r, y, -r], [-r, y, -r], [-r, y, r]]), ({ row }) => (row ? GOLD : SAND), { facet: true }), S.gem([0, -34, -10], 4, 6, EMBER, 6)), -50, 0, 30, 12);
  return S.join(mound, row, pile, obelisk);
}
export function runeLoom() {
  const post = (x) => S.join(box([x - 5, 0, 8], [x + 5, -118, 18], ["#5b4a86", "#43376b", "#352b57"]), box([x - 7, 0, -28], [x + 7, -8, 34], SILVER), S.gem([x, -128, 13], 7, 12, ICE, 6));
  const beam = (y, r, c) => S.tube([[-46, y, 13], [46, y, 13]], r, c, 7);
  const threads = S.join(Array.from({ length: 15 }, (_v, i) => S.tube([[-35 + i * 5, -108, 13], [-35 + i * 5, -58, 11], [-35 + i * 5, -24, -14]], 1.1, [ICE, VIOLET, MOON][i % 3], 4)));
  const weave = S.join(Array.from({ length: 5 }, (_v, i) => S.tube([[-37, -46 + i * 5, 6 - i * 3.6], [37, -46 + i * 5, 6 - i * 3.6]], 2, i % 2 ? "#8a6fe0" : ICE, 4)));
  const stone = (x, y, z, c, k = 1) => S.join(S.move(S.scale(S.turn(S.lathe([[4, 9], [2, 12], [-2, 12], [-4, 9]], "#8f9099", 7), "x", 80), k), x, y, z), S.gem([x, y, z - 4 * k], 4.4 * k, 6 * k, c, 5));
  return S.join(post(-46), post(46), beam(-108, 5, SILVER), beam(-60, 3, WOOD_LIGHT), S.tube([[-46, -24, -14], [46, -24, -14]], 6, "#5b4a86", 7), box([-52, -14, -22], [-40, -26, 16], "#43376b"), box([52, -14, -22], [40, -26, 16], "#43376b"), threads, weave, stone(0, -82, 2, "#d22a3a", 1.5), stone(-22, -10, -38, "#d22a3a"), stone(6, -10, -46, "#46b04c"), stone(30, -10, -36, "#d22a3a"), stone(18, -30, -44, "#46b04c") && null);
}
export function potionStill() {
  const copper = "#b8623a", light = "#dd8b56";
  const pot = S.join(S.lathe([[-24, 24], [-40, 33], [-58, 31], [-72, 18], [-80, 9], [-94, 8]], ({ col }) => (col % 3 ? copper : light), 11), S.lathe([[-44, 34], [-49, 34]], BRASS_LIGHT, 11, { caps: false }), S.lathe([[-94, 10], [-98, 10], [-104, 3]], BRASS_LIGHT, 9));
  const fire = S.join(S.lathe([[0, 30], [-22, 27], [-24, 27]], ({ col }) => (col % 2 ? "#6b6f7c" : "#565a66"), 9), S.join([-10, 0, 10].map((x, i) => S.move(S.turn(S.plate([[-6, 0], [-3, -12], [0, -19], [4, -10], [6, 0]], 3, i === 1 ? SNOW : "#6fb4ff"), "y", 90), x, -3, -30))));
  const arm = S.tube([[0, -98, 0], [22, -104, 0], [44, -90, 0], [54, -74, 0]], [6, 5, 4, 3.6], light, 7);
  const coil = S.tube(Array.from({ length: 26 }, (_v, i) => { const a = (i / 25) * Math.PI * 8; return [54 + Math.cos(a) * 11, -74 + i * 1.7, Math.sin(a) * 11]; }), 2.2, light, 5);
  const tub = S.join(S.glass(at(S.lathe([[-22, 17], [-70, 18]], ICE, 10), 54, 0, 0), 140), at(S.lathe([[-14, 20], [-24, 20]], SILVER, 10), 54, 0, 0), S.join([0, 120, 240].map((a) => at(S.turn(S.tube([[0, -16, -16], [0, 0, -20]], 2.4, IRON, 5), "y", a), 54, 0, 0))));
  const bottle = (x, z, c) => at(S.join(S.lathe([[0, 6], [-3, 8], [-10, 8], [-14, 3], [-19, 3]], c, 8), S.lathe([[-19, 3.4], [-23, 3]], "#8a5f38", 6)), x, 0, z);
  return S.join(fire, pot, arm, coil, tub, bottle(38, -36, "#35c7a8"), bottle(56, -42, "#35c7a8"), bottle(74, -34, "#35c7a8"), bottle(48, -56, "#35c7a8"), crate(30, [-52, 0, 8], { mark: "#35c7a8" }), bottle(-52, 8, "#35c7a8") && at(bottle(0, 0, "#35c7a8"), -46, -30, 4), at(bottle(0, 0, "#35c7a8"), -60, -30, 12));
}
export function oyster() {
  const bowl = S.scale(S.join(S.lathe([[0, 12], [-7, 34], [-15, 50], [-24, 58]], ({ row, col }) => (row === 2 && col % 2 ? "#a3b2c0" : col % 2 ? "#5b6f86" : "#7d90a4"), 16, { caps: false }), S.lathe([[-23.8, 57.5], [-20, 48], [-14, 30], [-11, 0.5]], ({ row }) => (row ? "#cdbfd0" : "#e2d6e0"), 16, { caps: false }) && S.flip(S.lathe([[-23.8, 57.5], [-20, 48], [-14, 30], [-11, 0.5]], ({ row }) => (row ? "#cdbfd0" : "#e2d6e0"), 16, { caps: false }))), 1.1, 1, 0.92);
  const lid = S.turn(S.move(S.scale(bowl, 1, -1, 1), 0, -50, 0), "x", -62, [0, -25, 50]);
  const pearl = S.move(S.lathe([[-18, 0], [-13, 12], [0, 18], [13, 12], [18, 0]], "#dcdad6", 12), 0, -30, -4);
  return S.join(bowl, lid, pearl, S.join([[-30, -10], [28, -18], [22, 18]].map(([x, z]) => S.move(S.lathe([[-5, 0], [0, 5.4], [5, 0]], "#d3d1cd", 8), x, -21, z))), S.join([[-66, 10, 14], [68, 24, 12], [-52, 42, 11]].map(([x, z, r]) => S.gem([x, -r * 0.5, z], r, r * 0.8, "#53606b", 6))), S.join([[60, 40, 38], [70, 44, 26], [-66, 32, 32]].map(([x, z, h]) => S.tube([[x, 0, z], [x + 4, -h * 0.5, z], [x, -h, z + 2]], [3, 2.4, 0.6], "#c94f6b", 5))));
}
export function notice() {
  return S.join(S.both(S.tube([[34, 0, 0], [34, -104, 0]], 4, WOOD_DARK, 6)), box([-38, -38, -3], [38, -92, 3], [WOOD, WOOD_LIGHT, WOOD]), box([-46, -92, -10], [46, -99, 10], "#7d2a22"), box([-32, -44, -5], [-8, -80, -2], "#eadfbe"), box([-4, -56, -5], [16, -84, -2], "#e1d2a6"), box([-2, -42, -5], [30, -52, -2], "#eadfbe"), box([20, -58, -5], [32, -82, -2], "#eadfbe"), S.gem([-20, -80, -6], 2, 2, "#c2372b", 5), S.gem([6, -84, -6], 2, 2, GLASS, 5), S.gem([26, -82, -6], 2, 2, VIOLET, 5));
}
export const load = () => S.join(crate(34, [-18, 0, 0]), crate(34, [18, 0, 4]), crate(30, [0, -34, 2]), barrel(14, 36, [46, 0, -6]), sack(13, [-46, 0, -10]));
