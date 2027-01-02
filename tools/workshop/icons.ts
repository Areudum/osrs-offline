// node client/node_modules/tsx/dist/cli.mjs tools/workshop/icons.ts <picture.png> <set[,set]> [real item ids] [columns] [zoom]
// Made items drawn by the game's own icon code (ItemIconRenderer: its colours, shading, black outline and
// shadow), under real items drawn the same way. This is what a bag shows; judge icons here, not by `preview`.
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { encodeModel } from '../content-builders/shared/model-codec.mjs';
import { Canvas } from './draw.mjs';
import { lying } from './fit.ts';
import { iconOf, rowOf } from './rows.mjs';
import { createCacheVm } from '../../client/scripts/cache/cs2-sweep';
import { Dat2CacheLoaderFactory } from '../../client/rs/cache/loader/Dat2CacheLoaderFactory';
import { ItemIconRenderer } from '../../client/ui/item/ItemIconRenderer';
import { CustomItemRegistry } from '../../client/custom/items/CustomItemRegistry';
import { CustomModelRegistry } from '../../client/custom/items/CustomModelRegistry';

const [target, sets, real = '', columns = '12', zoom = '4'] = process.argv.slice(2);
const W = 36, H = 32, Z = Number(zoom), COLS = Number(columns), BACK = [62, 53, 41];
let last: any;
(globalThis as any).document = { createElement: () => { const canvas: any = {}; canvas.getContext = () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (image: any) => { last = image.data; } }); return canvas; } };

const { info, cache } = createCacheVm();
const loaders = new Dat2CacheLoaderFactory(info, 'dat2', cache);
const ids: number[] = [];
(async () => {
for (const set of sets.split(',')) {
  const file = set.endsWith('.mjs') ? path.resolve(set) : path.resolve('tools/workshop/items', `${set}.mjs`);
  for (const item of (await import(pathToFileURL(file).href)).default) {
    const mesh = lying(item.make(), item.icon.flat), model = 1_900_000 + ids.length;
    CustomModelRegistry.register({ id: model, data: Buffer.from(encodeModel(mesh)).toString('base64') } as any);
    const row: any = rowOf(item, iconOf(mesh, item.icon), { model }, {});
    CustomItemRegistry.register({ id: row.id, baseItemId: row.baseItemId, objType: row.objType } as any);
    ids.push(item.id);
  }
}
const icons = new ItemIconRenderer(loaders.getObjTypeLoader(), loaders.getModelLoader(), loaders.getTextureLoader(), cache);
const draw = (id: number) => {
  const out = new Canvas(W * Z, H * Z, BACK) as any;
  last = null;
  icons.renderToCanvas(id, 1, { quantityMode: 0, outline: 1, shadow: 3153952 } as any);
  if (!last) { console.log(`no icon for ${id}`); return out; }
  for (let y = 0; y < H * Z; y++) for (let x = 0; x < W * Z; x++) { const i = (Math.floor(y / Z) * W + Math.floor(x / Z)) * 4; if (last[i + 3]) out.data.set(last.subarray(i, i + 3), (y * W * Z + x) * 3); }
  return out;
};
const lists = [real.split(',').filter(Boolean).map(Number), ids], GX = W * Z + 6, GY = H * Z + 6;
const rows = lists.map((list) => Math.ceil(list.length / COLS));
const sheet = new Canvas(COLS * GX, (rows[0] + rows[1]) * GY + 14, [38, 33, 26]);
lists.forEach((list, part) => list.forEach((id, i) => sheet.paste(draw(id), (i % COLS) * GX, (Math.floor(i / COLS) + part * rows[0]) * GY + part * 14)));
sheet.save(target);
process.exit(0);
})();
