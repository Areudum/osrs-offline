// yarn workshop preview <set> [picture.png]   a picture of a set, without the game
// yarn workshop build                         every set into the game's data
import fs from 'node:fs';
import path from 'node:path';
import { BuilderCache } from '../content-builders/cache.ts';
import { encodeModel } from '../content-builders/shared/model-codec.mjs';
import { validateMesh } from '../content-builders/shared/mesh.mjs';
import { sheet } from './preview.ts';
import { fit, lying } from './fit.ts';
import { iconOf, rowOf } from './rows.mjs';

const root = process.cwd(), sets = path.join(root, 'tools/workshop/items');
const FIRST_ID = 56000, FIRST_MODEL = 1_560_000; // three models an item, by its id
const load = async (set: string) => (await import(path.join(sets, `${set}.mjs`))).default as any[];

async function build(cache: BuilderCache) {
  const models = path.join(root, 'server/data/models/artisan'), rows: any[] = [];
  fs.rmSync(models, { recursive: true, force: true });
  for (const file of fs.readdirSync(sets).filter((name) => name.endsWith('.mjs')).sort()) for (const item of await load(path.basename(file, '.mjs'))) {
    if (item.id < FIRST_ID || rows.some((row) => row.id === item.id)) throw new Error(`${item.key}: id ${item.id} is taken or below ${FIRST_ID}`);
    const shape = item.make(), bag = lying(shape, item.icon.flat), worn = item.like ? fit(cache, shape, item) : null;
    const ids: any = {}, files: any = {};
    Object.entries({ model: bag, maleModel: worn?.male, femaleModel: worn?.female }).forEach(([field, mesh], i) => {
      if (!mesh) return;
      const id = FIRST_MODEL + (item.id - FIRST_ID) * 3 + i, name = `artisan/${item.key}/${field}.dat`, target = path.join(root, 'server/data/models', name);
      cache.verify(validateMesh(mesh));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, encodeModel(mesh));
      ids[field] = id; files[id] = name;
    });
    rows.push(rowOf(item, iconOf(bag, item.icon), ids, files));
    console.log(`${item.id} ${item.name}: ${shape.vertices.length} points, ${shape.faces.length} faces`);
  }
  fs.writeFileSync(path.join(root, 'server/plugins/artisan/data/artisan-items.json'), `${JSON.stringify(rows, null, 2)}\n`);
}

async function main() {
  const [command, set, picture] = process.argv.slice(2), cache = new BuilderCache(root);
  try {
    if (command === 'build') await build(cache);
    else if (command === 'preview' && set) sheet(cache, await load(set), path.resolve(picture ?? `${set}.png`));
    else throw new Error('Use: preview <set> [picture.png], or build');
  } finally { cache.close(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
