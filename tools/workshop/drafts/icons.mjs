// node tools/workshop/drafts/icons.mjs <folder>: every good's icon as a PNG, and one sheet to judge them by.
import fs from "node:fs";
import { Canvas, icon } from "../draw.mjs";
import { iconOf } from "../rows.mjs";
import goods from "./goods.mjs";
const out = process.argv[2], N = 3, Z = 192, BACK = [62, 53, 41]; fs.mkdirSync(out, { recursive: true });
const sheet = new Canvas(8 * (Z + 6), Math.ceil(goods.length / 8) * (Z + 6), [38, 33, 26]);
export const settle = (m) => { const low = Math.max(...m.vertices.map((v) => v[1])), mid = [0, 2].map((k) => (Math.max(...m.vertices.map((v) => v[k])) + Math.min(...m.vertices.map((v) => v[k]))) / 2); return { ...m, vertices: m.vertices.map(([x, y, z]) => [x - mid[0], y - low, z - mid[1]]) }; };
goods.forEach(([name, set, shape, angles], i) => {
  const mesh = settle(shape), size = Z * N, c = new Canvas(size, size, BACK).draw([mesh], icon(size, iconOf(mesh, { ...angles, fill: 27 }))(mesh)).shrink(N);
  c.save(`${out}/${name.toLowerCase().replace(/[^a-z]+/g, "-")}.png`); sheet.paste(c, (i % 8) * (Z + 6), Math.floor(i / 8) * (Z + 6));
});
sheet.save(`${out}/_sheet.png`); console.log(goods.length);
