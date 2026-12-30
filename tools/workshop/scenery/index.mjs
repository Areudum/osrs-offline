// Every piece of the caravan yard: its shape, how many tiles it stands on, and what a click offers.
// Ids go by position, so add new pieces at the end. Built by `yarn workshop scenery` into
// server/plugins/caravanyard/data and server/data/models/caravanyard; where they stand is in layout.json.
import * as Yard from "../trade/yard.mjs";
import { S, K, REALM, at, flame } from "./parts.mjs";
import * as Square from "./square.mjs";
import * as Gate from "./gate.mjs";
import * as Tide from "./tide.mjs";
import * as Sun from "./sun.mjs";
import * as Moon from "./moon.mjs";
import * as Court from "./courts.mjs";
import { sky } from "./sky.mjs";

export const FIRST_LOC = 64000, FIRST_MODEL = 1_700_000, FIRST_SEQ = 64000, FIRST_MAP = 32000;
/** Copies joined with a number on each one's points, so a motion can tell them apart. */
const tagged = (list) => Object.assign(S.join(list), { tags: list.flatMap((mesh, i) => mesh.vertices.map(() => i)) });
const fire = () => tagged([flame(1.35), at(flame(0.8), 9, 2, 5), at(flame(0.75), -9, 2, -3)]);
const forgeFire = () => tagged([at(flame(2), 2, 0, 6), at(flame(1.35), 26, 0, 0), at(flame(1.5), -24, 0, 0)]);
const puffs = (col) => () => tagged([0, 1, 2, 3].map((i) => S.glass(S.gem([0, 0, 0], 17 + (i % 2) * 5, 19, col, 6), 110)));
const ripples = () => tagged([0, 1].map(() => S.glass(S.lathe([[0, 92], [-0.5, 84]], K.FOAM, 14, { caps: false }), 120)));
const flagOn = (realm) => () => Gate.roofFlag(REALM[realm].dark, REALM[realm].trim);

const big = (make, k) => () => S.scale(make(), k);
const TRADE = ["Trade"], LOOK = ["Inspect"], CHECK = ["Check"], MANAGE = ["Manage"];
/** [key, make, tiles, { name, actions, solid, floor (lies on the ground, under other things), hang (shares its tile), motion, lift }] */
export const PIECES = [
  ["plaza", Square.plaza, [10, 10], { floor: true }],
  ["fountain", Square.fountain, [2, 2], { name: "Fountain of three roads", solid: true }],
  ["strings", Square.strings, [1, 1], { hang: true, shift: [64, 0, 64] }],
  ["sphere", Square.sphere, [1, 1], { hang: true, motion: "quarter", place: [-64, -372, -64] }],
  ["poleTide", () => Square.pole("tide"), [1, 1], { solid: true }],
  ["poleSun", () => Square.pole("sun"), [1, 1], { solid: true }],
  ["poleMoon", () => Square.pole("moon"), [1, 1], { solid: true }],
  ["signpost", Square.signpost, [1, 1], { name: "Signpost", actions: ["Read"], solid: true }],
  ...[0, 1, 2].map((n) => [`bay${n + 1}`, () => Square.bay(n), [3, 5], { floor: true }]),
  ["emptyBay", Square.emptyBay, [3, 5], { name: "Caravan bay", actions: LOOK, solid: true }],
  ...[0, 1, 2].map((n) => [`bayPost${n + 1}`, () => Square.bayPost(n), [1, 1], { solid: true }]),
  ["gatehouse", Gate.gatehouse, [1, 1], { shift: [-64, 0, 0] }],
  ["wall", () => Gate.wall(), [4, 1], { solid: true }],
  ["wallMoon", () => Gate.wall({ seed: 61, flag: "moon" }), [4, 1], { solid: true }],
  ["wallTide", () => Gate.wall({ seed: 62, flag: "tide" }), [4, 1], { solid: true }],
  ["wallSun", () => Gate.wall({ seed: 63, flag: "sun" }), [4, 1], { solid: true }],
  ["turret", Gate.turret, [2, 2], { solid: true }],
  ["lowWall", Gate.lowWall, [4, 1], { solid: true }],
  ["loadingDock", Gate.loadingDock, [3, 5], { solid: true }],
  ["crane", Gate.crane, [1, 1], { solid: true }],
  ["craneLoad", Gate.craneLoad, [1, 1], { hang: true, motion: "swing", place: [84, -326, 0] }],
  ["goods", Gate.goods, [1, 1], { solid: true }],
  ["flagTide", flagOn("tide"), [1, 1], { hang: true, motion: "flag", place: [-28, -752, 0] }],
  ["flagSun", flagOn("sun"), [1, 1], { hang: true, motion: "flag", place: [64, -786, 0] }],
  ["flagMoon", flagOn("moon"), [1, 1], { hang: true, motion: "flag", place: [32, -1010, 0] }],
  ["jetty", Tide.jetty, [8, 3], { lift: 32 }],
  ["boat", Tide.boat, [5, 2], { motion: "boat" }],
  ["lighthouse", Tide.lighthouse, [4, 4], {}],
  ["beam", Tide.beam, [1, 1], { hang: true, motion: "beam", place: [64, -628, 64] }],
  ["shoreA", () => Tide.shore(1), [3, 1], { solid: true }],
  ["shoreB", () => Tide.shore(2), [3, 1], { solid: true }],
  ["netRack", Tide.netRack, [2, 1], { solid: true }],
  ["boneArch", big(Tide.boneArch, 1.36), [1, 1], {}],
  ["gull", Tide.gull, [1, 1], { hang: true }],
  ["tideStall", Yard.tideStall, [2, 1], { name: "Tidewarden stall", actions: TRADE, solid: true }],
  ["forge", Sun.forge, [5, 3], { name: "Great forge", actions: TRADE, solid: true }],
  ["forgeFire", forgeFire, [1, 1], { hang: true, motion: "fire", place: [28, -40, 0] }],
  ["brazier", Sun.brazier, [1, 1], { solid: true }],
  ["fire", fire, [1, 1], { hang: true, motion: "fire", place: [0, -56, 0] }],
  ["carpet", () => Sun.carpet(2, 3), [2, 3], { floor: true }],
  ["carpetBlue", () => Sun.carpet(2, 3, { base: "#23555c", inner: "#a5642c", mark: "#8c2f1f" }), [2, 3], { floor: true }],
  ["tent", Sun.tent, [3, 3], { solid: true }],
  ["palm", () => Sun.palm(330, 1), [1, 1], { solid: true }],
  ["palmSmall", () => Sun.palm(230, 5), [1, 1], { solid: true }],
  ["spices", Sun.spices, [2, 1], { name: "Spice table", actions: TRADE, solid: true }],
  ["dune", () => Sun.dune(1), [2, 1], { solid: true }],
  ["sunGate", big(Sun.sunGate, 1.28), [1, 1], {}],
  ["sunStall", Yard.sunStall, [2, 1], { name: "Desert forge stall", actions: TRADE, solid: true }],
  ["dais", Moon.dais, [4, 4], { solid: true }],
  ["moonRing", Moon.moonRing, [1, 1], { hang: true, motion: "ring", place: [64, -290, 64] }],
  ["satellites", Moon.satellites, [1, 1], { hang: true, motion: "spin", place: [-64, -290, -64] }],
  ["crystalBig", Moon.crystalBig, [2, 2], { solid: true }],
  ["crystalA", () => Moon.crystalSmall(1), [1, 1], { solid: true }],
  ["crystalB", () => Moon.crystalSmall(2), [1, 1], { solid: true }],
  ["iceGate", big(Moon.iceGate, 1.26), [1, 1], {}],
  ["frostLamp", Moon.frostLamp, [1, 1], { solid: true }],
  ["fir", () => Moon.fir(330, 1), [1, 1], { solid: true }],
  ["drift", () => Moon.drift(1), [3, 1], { solid: true }],
  ["observatory", Moon.observatory, [3, 3], { solid: true }],
  ["moonStall", Yard.moonStall, [2, 1], { name: "Moon mages' stall", actions: TRADE, solid: true }],
  ["plinthTide", () => Court.plinth("tide"), [2, 2], { floor: true }],
  ["plinthSun", () => Court.plinth("sun"), [2, 2], { floor: true }],
  ["plinthMoon", () => Court.plinth("moon"), [2, 2], { floor: true }],
  ["covered", Court.covered, [2, 2], { name: "Covered plinth", actions: LOOK, solid: true, lift: 23 }],
  ["engine", Court.engine, [3, 3], { name: "Machine court engine", actions: CHECK, solid: true }],
  ["gear", () => Court.gear(150, 8), [1, 1], { hang: true, motion: "gear" }],
  ["gearSmall", () => Court.gear(62, 8, "#a9623a", K.BRASS), [1, 1], { hang: true, motion: "gearBack", place: [-52, 0, 0] }],
  ["pipes", () => Court.pipes(2), [2, 1], { floor: true }],
  ["smoke", puffs("#a59d92"), [1, 1], { hang: true, motion: "smoke", place: [-26, -430, 0] }],
  ["steam", puffs("#d9d6cf"), [1, 1], { hang: true, motion: "smoke", place: [-84, -202, -114] }],
  ["fenceTide", () => Court.fence("tide"), [1, 1], { solid: true }],
  ["fenceSun", () => Court.fence("sun"), [1, 1], { solid: true }],
  ["fenceMoon", () => Court.fence("moon"), [1, 1], { solid: true }],
  ["troughTide", () => Court.trough("tide"), [1, 1], { solid: true }],
  ["troughSun", () => Court.trough("sun"), [1, 1], { solid: true }],
  ["troughMoon", () => Court.trough("moon"), [1, 1], { solid: true }],
  ["pondTide", () => Court.pond("tide"), [2, 2], { floor: true }],
  ["pondMoon", () => Court.pond("moon"), [2, 2], { floor: true }],
  ["hideout", Court.hideout, [3, 2], { name: "Covered goods", actions: TRADE, solid: true }],
  ["hushLamp", Court.hushLamp, [1, 1], { solid: true }],
  ["curtain", Court.curtain, [2, 1], {}],
  ["smugglerWagon", Yard.smuggler, [2, 1], { name: "Smuggler's wagon", actions: TRADE, solid: true }],
  ["newsBoard", Court.newsBoard, [2, 1], { name: "News of the roads", actions: ["Read"], solid: true }],
  ["ripples", ripples, [1, 1], { hang: true, motion: "ripple", place: [-64, -45, 64] }],
  ["pavingA", () => Square.paving(4), [4, 4], { floor: true }],
  ["pavingB", () => Square.paving(9), [4, 4], { floor: true, lift: 2.5 }],
  ["sandMarks", () => Square.marks("sand"), [4, 4], { floor: true }],
  ["snowMarks", () => Square.marks("snow1"), [4, 4], { floor: true }],
  ["cliffHigh", () => Court.cliff(230, 5), [3, 1], { solid: true }],
  ["cliffLow", () => Court.cliff(110, 8), [3, 1], { solid: true }],
  ["runeStone", Moon.runeStone, [1, 1], { floor: true }],
  // What trading shows and hides (Yard.CaravanYard.js show()).
  ...[["handcart", "Handcart"], ["muleCart", "Mule cart"], ["coveredWagon", "Covered wagon"], ["merchantWagon", "Merchant wagon"], ["grandCaravan", "Grand caravan"], ["royalCaravan", "Royal caravan"]].map(([key, name]) => [key, () => middle(Yard[key]()), [3, 5], { name, actions: MANAGE, solid: true }]),
  ["crab_pots", Yard.crabPots, [2, 2], { name: "Crab pots", actions: CHECK, solid: true, lift: 23 }],
  ["giant_oyster", Yard.oyster, [2, 2], { name: "Giant oyster", actions: CHECK, solid: true, lift: 23, motion: "oyster" }],
  ["scarab_miners", Yard.scarabs, [2, 2], { name: "Scarab miners", actions: CHECK, solid: true, lift: 23, motion: "scarabs" }],
  ["rune_loom", Yard.runeLoom, [2, 2], { name: "Rune loom", actions: CHECK, solid: true, lift: 23, motion: "loom" }],
  ["potion_still", Yard.potionStill, [2, 2], { name: "Potion still", actions: CHECK, solid: true, lift: 23, motion: "still" }],
  ["sea_turtle", Yard.turtle, [2, 2], { name: "Sea turtle", actions: CHECK, solid: true, motion: "turtle" }],
  ["fire_camel", Yard.camel, [2, 2], { name: "Fire camel", actions: CHECK, solid: true, motion: "nod" }],
  ["frost_elk", Yard.elk, [2, 2], { name: "Frost elk", actions: CHECK, solid: true, motion: "nod" }],
];
/** A caravan in the middle of its bay, front to back. */
function middle(mesh) { const z = mesh.vertices.map((v) => v[2]); return S.move(mesh, 0, 0, -(Math.min(...z) + Math.max(...z)) / 2); }

/** Shapes the game shows without a place on the map. */
export const MODELS = [["sky", sky]];

/** The shape as it stands on its tiles, and the motion's own point it turns about. */
export function shapeOf([, make, [wide, deep], { lift = 0, shift = [0, 0, 0], place = [0, 0, 0], floor }]) {
  // The game centres ground decoration on one tile whatever its size, so a bigger piece is moved over its own tiles.
  const own = floor ? [(wide - 1) * 64, 0, (deep - 1) * 64] : [0, 0, 0], mesh = make(), by = [0, 1, 2].map((k) => shift[k] + place[k] + own[k] - (k === 1 ? lift : 0));
  return { mesh: { ...S.move(mesh, ...by), ...(mesh.tags && { tags: mesh.tags }) }, by, still: mesh };
}
