// Skilling charms (server/plugins/charms): a round medallion per gathering skill in wood, silver and gold, worn
// in the ammo slot. One object per skill stands out from a dark face; the gold one has a coloured face and a gem.
// Judge them with tools/workshop/icons.ts.
import * as S from "../shapes.mjs";

// [dark, mid, light] of the object and rim, and of the face behind it.
const METAL = {
  Wooden: { rim: ["#5a3c20", "#80582f", "#a07440"], object: ["#8a6a42", "#b8925e", "#d4b07a"], face: ["#1f140b", "#2b1d10", "#352414"] },
  Silver: { rim: ["#6a6c74", "#8f929b", "#b4b7bf"], object: ["#8a8d97", "#b4b7c0", "#d2d5dc"], face: ["#24262e", "#30333c", "#3a3d48"] },
  Golden: { rim: ["#8a6410", "#b8891a", "#dcb02e"], object: ["#a87a14", "#d0a024", "#eec444"] },
};
const P = (points, thick, m, edge = 0.3) => S.turn(S.plate(points, thick, ({ col = 0 }) => (col % 2 ? m[1] : m[2]), { edge, rim: m[0] }), "y", 90);
const stone = (r, col, x, y, z = -5) => S.move(S.gem([0, 0, 0], r, r, col, 6), x, y, z);
const HANDLE = ["#4e331b", "#6e4a26", "#8a6236"], DARK = "#15100b";

/** The object on each face, about 36 wide, flat behind. `m`: its metal, `gem`: the gold one's stone or null. */
const OBJECTS = {
  Fishing: (m, gem) => S.join(
    P([[-19, 1], [-12, -7], [-2, -10], [7, -6], [12, -1], [12, 2], [7, 7], [-2, 10], [-12, 8]], 7, m, 0.35), P([[10, 0], [20, -10], [17, 0], [20, 11]], 4, m), P([[-6, -8], [2, -15], [5, -7]], 3, m),
    gem ? stone(3.6, gem, -11, -1, -6) : S.move(S.gem([0, 0, 0], 2.4, 2.4, DARK, 5), -11, -1, -6)),
  Mining: (m, gem) => S.turn(S.join(
    P([[-3, -14], [3, -14], [3.4, 21], [-3.4, 21]], 4, gem ? HANDLE : m, 0.6),
    P([[-21, -1], [-16, -11], [-7, -17], [0, -18.5], [7, -17], [16, -11], [21, -1], [13, -6], [6, -9], [0, -9.5], [-6, -9], [-13, -6]], 7, m, 0.5), ...(gem ? [stone(4.4, gem, 0, -14, -6)] : [])), "z", 38),
  Woodcutting: (m, gem) => S.join(
    P([[-11, -2], [11, -2], [11, 7], [6, 15], [0, 20], [-6, 15], [-11, 7]], 8, m, 0.3), P([[-15, -2], [-14, -9], [-7, -14], [7, -14], [14, -9], [15, -2], [8, 1], [-8, 1]], 9, gem ? HANDLE : [m[0], m[0], m[1]], 0.4),
    P([[-2, -12], [2, -12], [6, -20], [2, -21]], 4, gem ? HANDLE : [m[0], m[0], m[1]], 0.6), ...(gem ? [stone(4, gem, 0, 7, -7)] : [])),
  Runecrafting: (m, gem) => S.join(...[[[-7, 18], [-7, -18]], [[-7, -18], [9, -9], [-7, 1]], [[-7, 0], [10, 18]]].map((line) => S.tube(line.map(([x, y]) => [x, y, -2]), 3.6, gem ?? (({ col }) => m[col % 3]), 5))),
  Hunter: (m, gem) => S.turn(S.join(
    P([[0, 1], [7, 4], [11, 11], [7, 16], [0, 14], [-7, 16], [-11, 11], [-7, 4]], 7, m, 0.35), ...[[-14, 0, -18], [-5.5, -9, -6], [5.5, -9, 6], [14, 0, 18]].map(([x, y, a]) => S.move(S.turn(P([[0, -7], [4, -2], [3.4, 5], [-3.4, 5], [-4, -2]], 6, m, 0.35), "z", a), x, y, 0)),
    ...(gem ? [stone(4.2, gem, 0, 9, -6)] : [])), "z", 0),
  Thieving: (m, gem) => S.join(
    P([[-21, -8], [-14, -12], [-6, -9], [0, -5], [6, -9], [14, -12], [21, -8], [20, 2], [14, 9], [7, 9], [0, 3], [-7, 9], [-14, 9], [-20, 2]], 5, m, 0.4),
    S.both(S.move(P([[-6, 1], [-3, -4], [3, -5], [6, -1], [3, 4], [-3, 4]], 2, [DARK, DARK, DARK], 0.3), 11, -1, -5)), ...(gem ? [stone(3.8, gem, 0, -3, -6)] : [])),
};
// The gold one's face, a deep colour of its skill, and its stone.
const RICH = {
  Fishing: [["#12304a", "#18405f", "#1e4e72"], "#8fdcf0"], Mining: [["#451512", "#5e1c18", "#742420"], "#e05848"], Woodcutting: [["#16341a", "#1e4622", "#26562b"], "#7fd06a"],
  Runecrafting: [["#2a1a4a", "#382360", "#452c74"], "#9fe4f6"], Hunter: [["#33100a", "#46170e", "#5a2013"], "#f08a3c"], Thieving: [["#1c1c26", "#272734", "#313142"], "#a869e0"],
};
const medallion = (skill, metal) => {
  const { rim, object, face = RICH[skill][0] } = METAL[metal], gem = metal === "Golden" ? RICH[skill][1] : null;
  return S.join(
    S.turn(S.lathe([[-3, 0.1], [-3, 23], [-7, 24.5], [-7, 28], [3, 28.5], [4, 25]], ({ row, col }) => (row === 0 ? face[col % 3] : row === 1 ? rim[0] : row === 2 ? rim[2] : rim[col % 2]), 14), "x", 90),
    S.move(S.scale(OBJECTS[skill](object, gem), 0.98, 0.98, 0.6), 0, 0, -6));
};

const WHAT = { Fishing: ["fish", "fish"], Mining: ["pickaxe", "ore"], Woodcutting: ["acorn", "logs"], Runecrafting: ["rune", "runes"], Hunter: ["paw", "catches"], Thieving: ["mask", "loot"] };
const M = 1_000_000, FIRST_ID = 56300, BLESSING = 20220; // the plain item it starts from: something worn in the ammo slot
const VALUES = { Fishing: [M, 4 * M, 12 * M], Mining: [M, 4 * M, 15 * M], Woodcutting: [M, 3 * M, 10 * M], Runecrafting: [M, 3 * M, 10 * M], Hunter: [M / 2, 2 * M, 6 * M], Thieving: [M / 2, 2 * M, 6 * M] };

export default Object.entries(WHAT).flatMap(([skill, [object, goods]], row) => Object.keys(METAL).map((metal, tier) => ({
  key: `charm_${metal.toLowerCase()}_${object}`, id: FIRST_ID + row * 3 + tier, name: `${metal} ${object} charm`,
  examine: `${[10, 20, 30][tier]}% extra ${goods} from ${skill} when worn.`,
  base: BLESSING, worn: true, // put on without a model of its own
  make: () => medallion(skill, metal), icon: { xan2d: 80, yan2d: 110, fill: 29 }, stats: { value: VALUES[skill][tier], tradeable: true, bonuses: Array(14).fill(0) },
})));
