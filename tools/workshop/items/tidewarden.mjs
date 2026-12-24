// The Tidewarden set: arms of a sea kingdom that builds in brass and grows its blades from sea glass.
import * as S from "../shapes.mjs";

const BRASS = "#b8862f", BRASS_LIGHT = "#e3bd5c", BRASS_DARK = "#6d4a1c";
const DEEP = "#0f4a58", SEA = "#1d8791", FOAM = "#9fe6dc", GLASS = "#3fc3bd";
const LEATHER = "#3a2a22", PEARL = "#efe6da", SCALE = "#17606d", SCALE_DARK = "#13525e", CLOTH = "#1b2d4a";
const mix = (list) => ({ row, rows }) => list[Math.min(list.length - 1, Math.floor((row / rows) * list.length))];

// ---------------------------------------------------------------- sabre
/** Held in the right hand at x -29, y -97; the blade runs forward (-z) and climbs like a wave about to break. */
function sabre() {
  const spine = [[-14, -98], [-34, -101], [-56, -107], [-78, -117], [-97, -131], [-110, -148], [-113, -164]];
  const edge = [[-13, -89], [-33, -87], [-58, -89], [-84, -97], [-108, -113], [-125, -136], [-113, -166]];
  const thick = [2.4, 2.4, 2.2, 2, 1.8, 1.4, 0.3];
  const steel = S.blade(spine.map((at, i) => ({ at, edge: edge[i], thick: thick[i] })), {
    flat: mix([DEEP, DEEP, SEA, SEA, GLASS]), bevel: mix([GLASS, GLASS, FOAM, FOAM]), spine: BRASS, ridge: 0.5,
  });
  // The crest: curls that break backwards off the spine.
  const curl = (z, y, size) => S.plate([[z, y], [z - 4 * size, y - 7 * size], [z + 3 * size, y - 12 * size], [z + 12 * size, y - 10 * size], [z + 7 * size, y - 6 * size], [z + 9 * size, y - 1 * size]], 1.3, ({ col }) => (col > 2 ? FOAM : GLASS), { rim: SEA });
  const crest = S.join(curl(-105, -136, 0.8), curl(-88, -119.5, 0.95), curl(-66, -107.5, 0.8), curl(-44, -101, 0.6));
  // A scallop shell for a guard, a knuckle bow, a wrapped grip and a pearl held in brass.
  const petal = S.plate([[-15, -90], [-13, -83], [-9, -80.5], [-7, -84], [-11, -91]], 1.6, ({ col }) => (col % 2 ? BRASS : BRASS_LIGHT), { rim: BRASS_DARK });
  const shell = S.join([0, 45, 90, 135, 180, 225, 270, 315].map((a) => S.turn(petal, "z", a, [0, -94, 0])));
  const ring = S.tube([[0, -94, -14], [0, -94, -9]], [6.5, 5], BRASS, 7);
  const bow = S.tube([[0, -84, -13], [0, -77, -5], [0, -78, 7], [0, -88, 15]], [1.4, 1.7, 1.5, 1.2], BRASS_LIGHT, 5);
  const grip = S.tube([[0, -94, -10], [0, -93.5, -3], [0, -93, 5], [0, -92, 14]], [2.4, 2.9, 2.6, 2.5], ({ row, col }) => ((row + col) % 2 ? LEATHER : "#5a4231"), 6);
  const pommel = S.join(S.tube([[0, -92, 13], [0, -91.5, 17]], [3.6, 3], BRASS, 6), S.move(S.lathe([[-3.6, 0], [-2.2, 2.9], [0, 3.8], [2.2, 2.9], [3.6, 0]], PEARL, 7), 0, -91, 20));
  return S.move(S.join(steel, crest, shell, ring, bow, grip, pommel), -29, 0, 0);
}

// ---------------------------------------------------------------- helm
/** Head: x -9..9, y -205..-168, face at z -12. */
function helm() {
  const skull = S.loft([
    S.oval(-176, 11, 13.5, 12, { z: 1.5 }), S.oval(-184, 11.6, 14.2, 12, { z: 1.5 }), S.oval(-192, 11.4, 14, 12, { z: 1.5 }), S.oval(-200, 9.6, 12, 12, { z: 1.8 }), S.oval(-206, 6, 8, 12, { z: 2 }), S.oval(-208.5, 0.5, 1, 12, { z: 2 }),
  ].map((ring) => ring), ({ row, col }) => (row < 2 && (col <= 1 || col >= 10) ? "#0c1418" : row % 2 ? SCALE : SCALE_DARK), { caps: false });
  const band = S.loft([S.oval(-190.5, 12.4, 15, 12, { z: 1.5 }), S.oval(-192.5, 13, 15.8, 12, { z: 1.5, lift: (a) => (Math.cos(a) > 0.8 ? -3.5 : 0) }), S.oval(-195.5, 12, 14.8, 12, { z: 1.5, lift: (a) => (Math.cos(a) > 0.8 ? -5 : 0) })], ({ row }) => (row ? BRASS : BRASS_LIGHT), { caps: false });
  // Cheeks that close like a clam round the face, and a nose guard.
  const cheek = S.move(S.turn(S.plate([[-14, -190], [-15.5, -178], [-13, -166], [-5, -164], [2, -170], [3, -190]], 1.6, ({ col }) => (col % 2 ? BRASS : BRASS_LIGHT), { rim: BRASS_DARK }), "y", 14, [0, 0, 0]), 10.4, 0, 0);
  const nose = S.plate([[-13, -194], [-17.5, -188], [-17, -179], [-14, -181]], 1.5, BRASS_LIGHT, { rim: BRASS });
  // A sail of glass fins, standing up along the head and falling down behind it.
  const fin = (z, y, long, lean) => S.turn(S.plate([[z + 3.5, y + 3], [z + 4.5, y - long * 0.55], [z + 1.5, y - long], [z - 2.5, y - long * 0.6], [z - 3, y + 3]], 1.2, ({ col }) => (col === 1 || col === 2 ? FOAM : GLASS), { rim: SEA }), "x", lean, [0, y, z]);
  const sail = S.join(fin(-9, -203, 13, 14), fin(-4, -206, 20, 0), fin(2, -207, 25, -16), fin(8, -205, 24, -36), fin(13, -199, 21, -60), fin(15.5, -191, 17, -84));
  const neck = S.loft([S.oval(-178, 11.4, 13.8, 12, { z: 2, bend: (a) => (Math.cos(a) > 0.4 ? 0.7 : 1) }), S.oval(-168, 13, 16, 12, { z: 3, bend: (a) => (Math.cos(a) > 0.4 ? 0.55 : 1) })], SCALE, { caps: false });
  return S.join(skull, band, S.both(cheek), nose, sail, neck);
}

// ---------------------------------------------------------------- plate
/** Torso: x -19..19, y -166..-112, front at z -13; arms hang from (24, -156) to (37, -100). */
function platebody() {
  const front = (a) => Math.cos(a);
  const chest = S.loft([
    S.oval(-110, 15.5, 11, 12), S.oval(-117, 15, 11.2, 12), S.oval(-126, 15.6, 12, 12), S.oval(-137, 18, 13.6, 12, { bend: (a) => (front(a) > 0.8 ? 1.1 : 1) }),
    S.oval(-148, 19.5, 14, 12, { bend: (a) => (front(a) > 0.8 ? 1.1 : 1) }), S.oval(-157, 18, 12.4, 12), S.oval(-164, 11, 9.5, 12), S.oval(-168, 8, 8, 12),
  ], ({ row, col }) => (row === 0 ? CLOTH : row === 1 ? BRASS : row >= 6 ? BRASS : row === 2 ? DEEP : row === 3 ? SCALE_DARK : row === 4 ? SCALE : SEA), { caps: false });
  // Ribs of brass that sweep from the breastbone like the ribs of a hull, round a pearl in glass.
  const rib = (y, drop, r) => S.both(S.tube([[1.5, y, -15.6], [9, y - 2 + drop * 0.3, -14.4], [15.5, y - 1 + drop * 0.7, -9], [18.5, y + drop, -1]], [1.8, 1.6, 1.4, 0.7], r, 5));
  const ribs = S.join(rib(-150, -5, BRASS_LIGHT), rib(-142, 1, BRASS), rib(-133, 5, BRASS));
  const keel = S.tube([[0, -160, -12.6], [0, -148, -16.4], [0, -135, -15.6], [0, -118, -12.4]], [1.2, 2.4, 2, 1.1], BRASS_LIGHT, 5);
  const heart = S.join(S.move(S.turn(S.lathe([[-1.2, 4.6], [1, 4.8], [1.8, 3]], BRASS_DARK, 8), "x", 90), 0, -147, -17), S.move(S.lathe([[-3.4, 0], [-2, 2.7], [0, 3.4], [2, 2.7], [3.4, 0]], PEARL, 7), 0, -147, -18.4));
  // Shoulders: three scallops over each other, and one glass spine.
  const scallop = (size, out, y, c1, c2) => S.loft([[0, 0.6], [0.35, 0.95], [0.75, 1.05], [1, 0.8]].map(([t, w]) => Array.from({ length: 7 }, (_v, i) => {
    const a = ((i / 6) * 2 - 1) * 1.25;
    return [out + t * 13 * size, y + t * t * 13 * size - Math.cos(a) * 10 * w * size - (i % 2 ? 0 : 1.1), Math.sin(a) * 11.5 * w * size];
  }).concat(Array.from({ length: 7 }, (_v, i) => { const a = (1 - (i / 6) * 2) * 1.25; return [out + t * 13 * size - 1.4, y + t * t * 13 * size - Math.cos(a) * 10 * w * size + 1.8, Math.sin(a) * 10.4 * w * size]; }))), ({ row, col }) => (row === 2 ? BRASS_LIGHT : col % 2 ? c1 : c2), {});
  const shoulder = S.join(scallop(1.15, 19, -150, SEA, DEEP), scallop(1.1, 17, -156, GLASS, SEA), scallop(0.95, 14.5, -161, BRASS, BRASS_LIGHT), S.turn(S.move(S.plate([[-4, -158], [-1, -174], [5, -180], [5, -158]], 1.2, ({ col }) => (col === 1 ? FOAM : GLASS), { rim: SEA }), 11, 0, 0), "z", 20, [13, -160, 0]));
  const arm = S.tube([[22, -153, 0], [26, -144, 0], [29, -134, 0], [31.5, -122, -1], [32.5, -111, -3]], [5.4, 6.2, 6, 5.4, 5], ({ row }) => (row === 3 ? BRASS : row === 1 ? "#24406a" : CLOTH), 7);
  return S.join(chest, ribs, keel, heart, S.both(S.join(shoulder, arm)));
}

// ---------------------------------------------------------------- trade good
function starSalt() {
  const inside = S.lathe([[-1.5, 11], [-9, 13.4], [-17, 13], [-22, 9], [-24, 0.5]], ({ row, col }) => ((row * 3 + col) % 4 ? "#d9ecf2" : "#8fc9e8"), 9);
  const crystals = S.join([[0, -25, 0, 4.2, 9], [-6, -23, -4, 3, 7], [6, -22, -3, 3.2, 8], [2, -22, 6, 3, 6.5], [-5, -22, 5, 2.6, 6]].map(([x, y, z, r, h], i) => S.gem([x, y, z], r, h, i % 2 ? "#f4fbff" : "#9ad7f5")));
  const jar = S.glass(S.lathe([[0, 12], [-2, 14.6], [-18, 15.4], [-28, 14], [-34, 9], [-38, 8.4]], "#7fc7c4", 10), 150);
  const foot = S.lathe([[0.6, 13], [-2.4, 15.2], [-4, 14.8]], BRASS, 10);
  const collar = S.lathe([[-36.5, 9.2], [-38, 10.2], [-40, 9.4]], BRASS_LIGHT, 10);
  const cork = S.lathe([[-38, 7.6], [-45, 8.4], [-46, 7]], "#8a5f38", 8);
  const cord = S.join([0, 72, 144, 216, 288].map((a) => S.turn(S.tube([[0, -39, -9.6], [0, -30, -14.4], [0, -16, -16.2], [0, -3, -15.4]], 0.9, BRASS_DARK, 4), "y", a)));
  return S.join(inside, crystals, jar, foot, collar, cork, cord);
}

export default [
  {
    key: "tidewarden_sabre", id: 56000, name: "Tidewarden sabre", examine: "Sea glass, grown along a spine of brass. It hums near water.",
    like: 1333, label: 50, make: sabre, icon: { xan2d: 420, yan2d: 1300, zan2d: 0, flat: true },
    stats: { bonuses: [35, 96, -2, 0, 0, 2, 4, 1, 0, 0, 94, 0, 0, 0], requirements: { ATTACK: 80 }, value: 90_000_000 },
  },
  {
    key: "tidewarden_helm", id: 56001, name: "Tidewarden helm", examine: "The sail tells the crew who to follow.",
    like: 1163, make: helm, icon: { xan2d: 130, yan2d: 170, zan2d: 0 },
    stats: { bonuses: [0, 0, 0, -6, -2, 56, 60, 54, -2, 58, 6, 0, 0, 1], requirements: { DEFENCE: 80 }, value: 40_000_000 },
  },
  {
    key: "tidewarden_platebody", id: 56002, name: "Tidewarden platebody", examine: "Built like a hull: ribs, a keel, and no leaks.",
    like: 1127, make: platebody, icon: { xan2d: 90, yan2d: 130, zan2d: 0 },
    stats: { bonuses: [0, 0, 0, -20, -14, 116, 104, 130, -6, 142, 5, 0, 0, 1], requirements: { DEFENCE: 80 }, value: 70_000_000 },
  },
  {
    key: "star_salt", id: 56003, name: "Jar of star salt", examine: "It glitters. Three kingdoms have gone to war over the recipe.",
    base: 1931, make: starSalt, icon: { xan2d: 170, yan2d: 100, zan2d: 0 },
    stats: { value: 4_200, stackable: true },
  },
];
