// node client/node_modules/tsx/dist/cli.mjs tools/workshop/trade/compare.ts <picture.png>
// Every trade good at the size and with the outline the game draws it, four times enlarged, under a row of
// real items to judge the style by. For checking only: nothing here ends up in the game.
import { BuilderCache } from '../../content-builders/cache.ts';
import { Canvas, icon } from '../draw.mjs';
import { iconOf } from '../rows.mjs';
import { lying } from '../fit.ts';
import goods from '../items/trade-goods.mjs';

const REAL = (process.argv[3] ?? '995,2434,12695,2353,2363,453,313,405,301,303,36,2007,1,4447,2677,5070,562,6573,989,385,1511,3024,1712,11942').split(',').map(Number);
const BACK = [62, 53, 41], W = 36, Z = 4, COLS = 12;
const cache = new BuilderCache(process.cwd()) as any;
/** One icon as the client makes it: hard pixels, a black line round it and a shadow. */
export function pixels(mesh: any, frame: any) {
  const c = new Canvas(W, W, [255, 0, 255]).draw([mesh], (icon(W, frame) as any)(mesh)) as any;
  const seen = new Canvas(W, W, BACK).draw([mesh], (icon(W, frame) as any)(mesh)) as any;
  const empty = (x: number, y: number) => x < 0 || y < 0 || x >= W || y >= W || (c.data[(y * W + x) * 3] === 255 && c.data[(y * W + x) * 3 + 1] === 0 && c.data[(y * W + x) * 3 + 2] === 255);
  const out = new Canvas(W * Z, W * Z, BACK) as any;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => !empty(x + i, y + j));
    const paint = !empty(x, y) ? [...seen.data.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)] : near ? [0, 0, 0] : null;
    if (paint) for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) out.data.set(paint, ((y * Z + j) * W * Z + x * Z + i) * 3);
  }
  return out;
}
const real = REAL.map((id) => { const t = cache.loader('item').load(id), { mesh } = cache.describe('item', id, 'inventory'); return { name: t.name, mesh, frame: t }; });
const made = (goods as any[]).map((item) => { const mesh = lying(item.make(), item.icon.flat); return { name: item.name, mesh, frame: iconOf(mesh, item.icon) }; });
const G = W * Z + 6, rows = Math.ceil(real.length / COLS) + Math.ceil(made.length / COLS);
const sheet = new Canvas(COLS * G, rows * G + 14, [38, 33, 26]);
[real, made].forEach((list, part) => list.forEach((item, i) => sheet.paste(pixels(item.mesh, item.frame), (i % COLS) * G, Math.floor(i / COLS) * G + part * (Math.ceil(real.length / COLS) * G + 14))));
sheet.save(process.argv[2]);
console.log(real.map((r) => `${r.name} ${r.mesh.faces.length}`).join(', '), '|', made.map((m) => `${m.name} ${m.mesh.faces.length}`).join(', '));
cache.close();
