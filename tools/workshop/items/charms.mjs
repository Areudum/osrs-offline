// Skilling charms (server/plugins/charms): three finds for each gathering skill, worn in the ammo slot.
// Each skill is one thing in three sizes: plain, better and the one everybody wants.
import * as S from "../shapes.mjs";
import { hoop, PEARL, GOLD, BRASS, SILVER, WOOD, WOOD_DARK, WOOD_LIGHT } from "../trade/kit.mjs";

const ball = (r, col, [x, y, z] = [0, 0, 0], points = 10) => S.move(S.lathe([[-r, 0.1], [-r * 0.8, r * 0.6], [-r * 0.3, r * 0.95], [r * 0.3, r * 0.95], [r * 0.8, r * 0.6], [r, 0.1]], col, points), x, y, z);
/** A dished shell half: a fan lying on the floor, its hinge at the back. */
const shell = (r, out, rib, inner) => {
  const rings = [[0.02, 0], [0.45, 5], [0.8, 3], [1, -3]].map(([k, y]) => S.oval(y * (r / 22), r * k, r * k, 14, { bend: (a) => 1 - 0.1 * Math.abs(Math.sin(a * 3.5)) }));
  return S.join(S.loft(rings, ({ col }) => (col % 2 ? out : rib), { caps: false }), S.flip(S.loft(rings.map((ring) => ring.map(([x, y, z]) => [x * 0.96, y - 1.2, z * 0.96])), inner, { caps: false })));
};
/** A stone broken from something: a jagged lump, longer than wide. */
const shard = (h, r, col, bends = [1, 0.7, 1.15, 0.8, 1.05, 0.75]) => S.loft([[0, 0.25], [-h * 0.3, 1], [-h * 0.68, 0.72], [-h, 0.05]].map(([y, k]) => S.oval(y, r * k, r * k * 0.7, 6, { bend: (a) => bends[Math.round((a / (Math.PI * 2)) * 6) % 6] })), col, { facet: true });

// ---- Fishing: pearls
const riverPearl = S.join(shell(20, "#6f6552", "#8f8268", "#cfc4ae"), ball(7.5, PEARL, [0, -6, 0]));
const coral = (col, tip) => S.join(
  S.tube([[0, 4, 4], [-2, -12, 5], [-9, -26, 6], [-10, -40, 5]], [5, 4.4, 3.4, 1.8], col, 6),
  S.tube([[-2, -12, 5], [8, -24, 6], [15, -38, 5]], [4, 3.4, 1.8], col, 6),
  S.tube([[8, -24, 6], [18, -26, 5], [24, -33, 5]], [3, 2.6, 1.5], tip, 5), S.tube([[-8, -24, 6], [-18, -27, 5], [-23, -36, 5]], [3, 2.6, 1.5], tip, 5));
const reefPearl = S.join(coral("#d4574e", "#ee8a72"), ball(11.5, "#58c9bd", [0, -10, -6]));
const claw = (degrees) => S.turn(S.tube([[0, 6, 0], [0, 3, -15], [0, -12, -21], [0, -27, -15]], [5, 4.6, 3.4, 0.8], "#c8912c", 6), "y", degrees);
const leviathanPearl = S.join(ball(18, ({ row }) => ["#8ff0ea", "#3fb6cf", "#2479b0", "#1b4c8c", "#15346b"][row], [0, -12, 0], 12), [45, 135, 225, 315].map(claw), S.lathe([[10, 11], [4, 8]], "#8f6318", 8));

// ---- Mining: a fallen star
const STAR = ["#fff3b0", "#f2c945", "#d99a26"];
const starChip = S.turn(shard(34, 11, ({ col }) => STAR[col % 3]), "z", 24);
const starCore = S.join(
  S.loft([[6, 0.35], [-4, 0.95], [-16, 1], [-28, 0.8], [-36, 0.3]].map(([y, k]) => S.oval(y, 20 * k, 18 * k, 8, { bend: (a) => 1 + 0.13 * Math.sin(a * 3 + y) })), ({ row, col }) => ((row * 3 + col * 2) % 7 === 0 ? "#5a5563" : "#413c49"), { facet: true }),
  S.gem([-3, -16, -15], 9, 12, "#ffe27a", 5), S.gem([10, -25, -9], 6, 8, "#ffd04f", 5), S.gem([-13, -27, -6], 5, 7, "#ffd04f", 5));
const fivePoints = (outer, inner) => Array.from({ length: 10 }, (_v, i) => { const a = (i / 10) * Math.PI * 2, r = i % 2 ? inner : outer; return [Math.sin(a) * r, -Math.cos(a) * r]; });
const fallenStar = S.turn(S.join(S.plate(fivePoints(27, 12.5), 10, ({ col }) => (col % 2 ? "#f7c93a" : "#d9931d"), { edge: 0.18, rim: "#9a5f12" }), S.both(S.move(S.turn(S.gem([0, 0, 0], 7, 6, "#eafaff", 6), "z", 90), 9, 0, 0))), "y", 90);

// ---- Woodcutting: amber
const AMBER = ["#f6b23c", "#e08a1e", "#b85f12"];
const amberDrop = S.lathe([[0, 0.1], [-3, 9], [-11, 13], [-20, 9.5], [-30, 3.5], [-37, 0.1]], ({ row }) => [AMBER[2], AMBER[1], AMBER[1], AMBER[0], AMBER[0]][row], 9);
const beetle = S.join(S.scale(ball(7, "#2c1a10", [0, 0, 0], 8), 0.8, 1.15, 0.6), ball(3.4, "#2c1a10", [0, -9, 0], 7), S.both(S.join([-5, 0, 5].map((y) => S.tube([[3, y, 0], [10, y - 3, -1], [12, y + 3, -1]], 1.3, "#2c1a10", 4)))));
const ancientAmber = S.join(S.loft([[4, 0.5], [-6, 1], [-20, 1.05], [-32, 0.8], [-38, 0.35]].map(([y, k]) => S.oval(y, 21 * k, 12 * k, 8, { bend: (a) => 1 + 0.1 * Math.cos(a * 2 + y) })), ({ col, row }) => AMBER[(row + col) % 2], { facet: true }), S.move(beetle, 0, -16, -14));
const root = (turnBy, side) => S.turn(S.tube([[0, 12, 0], [side * 17, 4, -4], [side * 21, -14, -3], [side * 13, -33, 0], [side * 2, -42, 2]], [6, 5, 4.2, 3.4, 1.6], WOOD, 6), "y", turnBy);
const leaf = S.turn(S.plate([[0, 0], [7, -5], [9, -14], [0, -24], [-9, -14], [-7, -5]], 2.4, "#4f9a35", { rim: "#2f6a20" }), "y", 90);
const firstAmber = S.join(S.move(S.scale(amberDrop, 1.15, 1, 1), 0, 2, 0), root(0, 1), root(0, -1), root(90, 1), S.move(S.turn(leaf, "z", 38), 3, -38, -2), S.move(S.turn(leaf, "z", -42), -2, -38, -2));

// ---- Runecrafting: runes
const mark = (points, r, col, z = -8) => S.tube(points.map(([x, y]) => [x, y, z]), r, col, 4);
const disc = (r, thick, stone, edge) => S.turn(S.lathe([[-thick, r * 0.82], [-thick * 0.55, r], [thick * 0.55, r], [thick, r * 0.82]], ({ row }) => (row === 1 ? edge : stone), 11), "x", 90);
const runeSplinter = S.turn(S.join(S.move(shard(38, 14, ({ col }) => ["#8d8f94", "#75777d", "#66686e"][col % 3]), 0, 19, 0), mark([[-3, 6], [3, -2], [-2, -8]], 1.9, "#4fb2f0", -9)), "z", 20);
const elderRune = S.join(disc(21, 7, "#7b7d84", "#55575e"), mark([[0, 12], [0, -12]], 2.3, "#a869f0"), mark([[-9, -3], [0, -12], [9, -3]], 2.3, "#a869f0"), mark([[-8, 8], [8, 8]], 2.3, "#a869f0"));
const firstRune = S.join(disc(20, 7, "#33304a", "#33304a"), S.turn(hoop(22, 4.6, GOLD, { points: 14 }), "y", 90), [0, 90, 180, 270].map((d) => S.turn(S.gem([0, -26, 0], 5.5, 8, "#f5d565", 5), "z", d)),
  mark([[0, 12], [-9, 0], [0, -12], [9, 0], [0, 12]], 2.5, "#eafcff", -8), mark([[0, 5], [0, -5]], 2.8, "#8fe6ff", -8));

// ---- Hunter: a tail and antlers
const foxTail = S.tube([[-16, 10, 0], [-9, 4, 0], [2, -4, 0], [11, -16, 0], [11, -30, 0], [3, -40, 0]], [2.5, 7, 11, 11.5, 8, 0.6], ({ row }) => (row < 3 ? "#c8642a" : row === 3 ? "#d97d3c" : "#f0e6d6"), 8);
const antler = (bone, tip, k = 1) => S.join(
  S.tube([[0, 8, 0], [3, -4, 0], [11, -17, 0], [13, -32, 0], [7, -46, 0]], [4.6, 4, 3.6, 2.8, 0.7].map((r) => r * k), ({ row }) => (row > 2 ? tip : bone), 6),
  S.tube([[4, -6, 0], [-5, -14, 0], [-7, -23, 0]], [3.4, 2.7, 0.6].map((r) => r * k), ({ row }) => (row ? tip : bone), 5),
  S.tube([[12, -20, 0], [22, -26, 0], [25, -37, 0]], [3.2, 2.5, 0.6].map((r) => r * k), ({ row }) => (row ? tip : bone), 5),
  S.lathe([[10, 6], [6, 5]], bone, 7));
const silverAntler = S.turn(antler("#8f9bb0", "#dfe8f5", 1.5), "z", -12);
const stagAntler = S.join(S.both(S.move(S.turn(antler("#e9e2d2", "#ffffff", 1.2), "z", 8), 7, 0, 0)), S.lathe([[16, 7], [10, 12], [4, 12], [0, 8]], GOLD, 9), S.gem([0, 9, -12], 5, 6, "#4fc46a", 5));

// ---- Thieving: signet rings
const ring = (r, thick, metal) => S.turn(hoop(r, thick, metal, { points: 14 }), "y", 90);
const nobleSignet = S.join(ring(14, 3.4, SILVER), S.move(S.lathe([[3, 7], [-3, 9], [-5, 8]], "#98a2ba", 8), 0, -15, 0), S.gem([0, -20, 0], 6.5, 4, "#c9302c", 6));
const dukeSignet = S.join(ring(15, 4.2, GOLD), S.move(S.lathe([[4, 9], [-3, 12], [-6, 11]], "#b98520", 8), 0, -16, 0), S.gem([0, -23, 0], 9, 6, "#2f6fe0", 6), S.both(S.gem([13, -11, 0], 4, 5, "#f2cf62", 5)));
const spikes = Array.from({ length: 7 }, (_v, i) => S.turn(S.join(S.tube([[0, -20, -13], [0, -34, -15]], [3.6, 0.8], GOLD, 5), ball(2.6, "#f7f0dc", [0, -35, -15], 6)), "y", (i * 360) / 7));
const kingSignet = S.join(ring(15, 4.8, "#d79f28"), S.lathe([[-14, 11], [-18, 14], [-22, 14]], "#b67d1a", 9), spikes, S.gem([0, -23, 0], 9.5, 10, "#8a3fe0", 6), S.gem([0, -19, -14], 3.6, 4, "#e0343a", 5));

const above = { xan2d: 330, yan2d: 130 }, face = { xan2d: 60, yan2d: 120 }, tilt = { xan2d: 170, yan2d: 200 }, straight = { xan2d: 30, yan2d: 60 };
const SKILL = { Fishing: "fish", Mining: "ore", Woodcutting: "logs", Runecrafting: "runes", Hunter: "catches", Thieving: "loot" };
// [name, line, value, shape, icon] small, middle, top. Ids follow the order, and are never reused.
const M = 1_000_000;
const CHARMS = {
  Fishing: [["River pearl", "Somebody's lunch made this.", M, riverPearl, above], ["Reef pearl", "The coral didn't want to let go.", 4 * M, reefPearl, straight], ["Leviathan's pearl", "It was guarding this. Now you are.", 12 * M, leviathanPearl, face]],
  Mining: [["Star chip", "Still warm from the fall.", M, starChip, face], ["Star core", "Plain rock outside. Not inside.", 4 * M, starCore, face], ["Heart of a fallen star", "It beats once an hour.", 15 * M, fallenStar, straight]],
  Woodcutting: [["Amber drop", "A tree cried. You were there.", M, amberDrop, face], ["Ancient amber", "He only stopped for a drink.", 3 * M, ancientAmber, straight], ["Amber of the first tree", "Every forest started here.", 10 * M, firstAmber, straight]],
  Runecrafting: [["Rune splinter", "A piece of something that worked.", M, runeSplinter, straight], ["Elder rune", "Nobody remembers the spell.", 3 * M, elderRune, straight], ["The first rune", "All the others are copies.", 10 * M, firstRune, straight]],
  Hunter: [["Fox tail", "The fox was faster. Mostly.", M / 2, foxTail, straight], ["Silver antler", "It rings when you tap it.", 2 * M, silverAntler, straight], ["White stag's antlers", "He left them for you.", 6 * M, stagAntler, straight]],
  Thieving: [["Noble's signet", "He has nine more.", M / 2, nobleSignet, { xan2d: 130, yan2d: 90 }], ["Duke's signet", "He'll say he lost it.", 2 * M, dukeSignet, { xan2d: 130, yan2d: 90 }], ["Lost king's signet", "Whoever wears it is the king. Don't tell anyone.", 6 * M, kingSignet, { xan2d: 130, yan2d: 90 }]],
};
const PERCENT = [10, 20, 30];
const FIRST_ID = 56300, BLESSING = 20220; // the plain item it starts from: something worn in the ammo slot

export default Object.entries(CHARMS).flatMap(([skill, three], row) => three.map(([name, line, value, shape, icon], tier) => ({
  key: `charm_${name.toLowerCase().replace(/'/g, "").replace(/[^a-z]+/g, "_")}`, id: FIRST_ID + row * 3 + tier, name,
  examine: `${line} ${PERCENT[tier]}% extra ${SKILL[skill]} when worn.`,
  base: BLESSING, worn: true, // put on without a model of its own
  make: () => shape, icon, stats: { value, tradeable: true, bonuses: Array(14).fill(0) },
})));
