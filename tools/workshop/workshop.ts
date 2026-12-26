// yarn workshop preview <set> [picture.png]   a picture of a set, without the game
// yarn workshop build                         every set into the game's data
// yarn workshop scenery                       the caravan yard's pieces, motions and sky into the game's data
// yarn workshop forge                         the looks of forged gear into the game's data
import fs from 'node:fs';
import path from 'node:path';
import { BuilderCache } from '../content-builders/cache.ts';
import { encodeModel } from '../content-builders/shared/model-codec.mjs';
import { validateMesh } from '../content-builders/shared/mesh.mjs';
import { sheet } from './preview.ts';
import { fit, lying } from './fit.ts';
import { buildLooks } from './forge/looks.ts';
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

/** The caravan yard (tools/workshop/scenery): a model and a definition for each piece, and its motions. */
async function scenery(cache: BuilderCache) {
  const { PIECES, MODELS, FIRST_LOC, FIRST_MODEL, FIRST_SEQ, FIRST_MAP, shapeOf } = await import(path.join(root, 'tools/workshop/scenery/index.mjs')) as any;
  const { labelled, filesOf } = await import(path.join(root, 'tools/workshop/scenery/motions.mjs')) as any;
  const models = path.join(root, 'server/data/models/caravanyard'), data = path.join(root, 'server/plugins/caravanyard/data'), motions: any = {}, pieces: any = {};
  fs.rmSync(models, { recursive: true, force: true });
  fs.mkdirSync(models, { recursive: true }); fs.mkdirSync(data, { recursive: true });
  const write = (key: string, mesh: any) => { cache.verify(validateMesh(mesh)); fs.writeFileSync(path.join(models, `${key}.dat`), encodeModel(mesh)); return `caravanyard/${key}.dat`; };
  PIECES.forEach((piece: any, i: number) => {
    const [key, , [sizeX, sizeY], how] = piece, { mesh, by, still } = shapeOf(piece), model = FIRST_MODEL + i;
    // A motion is written for a shape at 0; one that stands elsewhere gets a motion of its own.
    const motion = how.motion && (by.every((n: number) => n === 0) ? how.motion : `${how.motion}_${key}`.toLowerCase());
    if (motion && !motions[motion]) { const at = Object.keys(motions).length; motions[motion] = { id: FIRST_SEQ + at, name: `yard_${motion.toLowerCase()}`, files: Object.fromEntries(Object.entries(filesOf(how.motion, FIRST_MAP + at, by)).map(([file, bytes]: any) => [file, bytes.toString('base64')])) }; }
    const file = write(key, how.motion ? { ...mesh, skins: labelled(still, how.motion).skins } : mesh), type = how.floor ? 22 : how.hang ? 4 : 10;
    pieces[key] = { id: FIRST_LOC + i, model, file, faces: mesh.faces.length, type, fields: {
      name: how.name ?? 'null', models: [[model]], types: [type], sizeX: how.floor ? 1 : sizeX, sizeY: how.floor ? 1 : sizeY, clipType: how.solid ? 2 : 0, blocksProjectile: false, ambient: 18, contrast: 16, isInteractive: how.actions ? 1 : 0,
      ...(how.actions && { actions: [0, 1, 2, 3, 4].map((n) => how.actions[n] ?? null) }), ...(motion && { seqId: motions[motion].id, seqRandomStart: true }) } };
  });
  const loose = Object.fromEntries(MODELS.map(([key, make]: any, i: number) => { const mesh = make(), id = FIRST_MODEL + 900 + i; return [key, { model: id, file: write(key, mesh), faces: mesh.faces.length }]; }));
  const save = (name: string, value: any) => fs.writeFileSync(path.join(data, name), `${JSON.stringify(value, null, 1)}\n`);
  save('scenery.json', { pieces, models: loose }); save('motions.json', Object.values(motions));
  const list: any[] = [...Object.entries(pieces), ...Object.entries(loose)];
  console.log(`${list.length} models, ${list.reduce((sum, [, row]) => sum + row.faces, 0)} faces, ${Object.keys(motions).length} motions`);
}

async function main() {
  const [command, set, picture] = process.argv.slice(2), cache = new BuilderCache(root);
  try {
    if (command === 'build') await build(cache);
    else if (command === 'scenery') await scenery(cache);
    else if (command === 'forge') buildLooks(cache, root);
    else if (command === 'preview' && set) sheet(cache, await load(set), path.resolve(picture ?? `${set}.png`));
    else throw new Error('Use: preview <set> [picture.png], build, scenery, or forge');
  } finally { cache.close(); }
}
main().catch((error) => { console.error(error.message); process.exit(1); });
