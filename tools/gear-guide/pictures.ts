// The gear guide web page's pictures, drawn from the game's own models: a sheet of item icons at
// twice the inventory's size, and a portrait of each boss.
//   cd client && node node_modules/tsx/dist/cli.mjs ../tools/gear-guide/pictures.ts <list.json> <out dir>
// list.json: { "items": [id], "bosses": [{ "key", "npcId" }] }. Writes items.png, bosses.png and
// pictures.json (each picture's place on its sheet).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'client/package.json'));
const { Dat2CacheLoaderFactory } = require(path.join(root, 'client/rs/cache/loader/Dat2CacheLoaderFactory'));
const { ItemIconRenderer } = require(path.join(root, 'client/ui/item/ItemIconRenderer'));
const { NpcModelLoader } = require(path.join(root, 'client/rs/config/npctype/NpcModelLoader'));
const { HSL_RGB_MAP } = require(path.join(root, 'client/rs/util/ColorUtil'));
const { createCacheVm } = require(path.join(root, 'client/scripts/cache/cs2-sweep'));

const ITEM = [72, 64], PORTRAIT = [168, 168], SMOOTH = 3;
const [listFile, out] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
fs.mkdirSync(out, { recursive: true });

const { info, cache } = createCacheVm();
const loaders = new Dat2CacheLoaderFactory(info, 'dat2', cache);

class Sheet {
  data: Uint8Array;
  constructor(readonly width: number, readonly height: number) { this.data = new Uint8Array(width * height * 4); }
  put(rgba: ArrayLike<number>, w: number, h: number, x0: number, y0: number) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) this.data[((y0 + y) * this.width + x0) * 4 + x] = rgba[y * w * 4 + x];
  }
  save(file: string) {
    const raw = Buffer.alloc((this.width * 4 + 1) * this.height);
    for (let y = 0; y < this.height; y++) Buffer.from(this.data.buffer, y * this.width * 4, this.width * 4).copy(raw, y * (this.width * 4 + 1) + 1);
    const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4); size.writeUInt32BE(data.length); crc.writeUInt32BE((zlib as any).crc32(body)); return Buffer.concat([size, body, crc]); };
    const head = Buffer.alloc(13); head.writeUInt32BE(this.width, 0); head.writeUInt32BE(this.height, 4); head[8] = 8; head[9] = 6;
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
  }
}

// The item icons: the renderer draws on a canvas, so it gets one that keeps the pixels.
let shot: Uint8ClampedArray | null = null;
(globalThis as any).document = { createElement: () => {
  const canvas: any = { width: 0, height: 0 };
  canvas.getContext = () => ({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: any) => { shot = image.data; }, drawImage() {},
  });
  return canvas;
} };
const icons = new ItemIconRenderer(loaders.getObjTypeLoader(), loaders.getModelLoader(), loaders.getTextureLoader(), cache);
const placed: any = { item: ITEM, portrait: PORTRAIT, items: {}, bosses: {} };
const perRow = 16, items: number[] = [...new Set<number>(list.items)].sort((a, b) => a - b);
const itemSheet = new Sheet(perRow * ITEM[0], Math.max(1, Math.ceil(items.length / perRow)) * ITEM[1]);
items.forEach((id, index) => {
  shot = null;
  icons.renderToCanvas(id, 1, { quantityMode: 0, outline: 1, width: ITEM[0], height: ITEM[1] });
  if (!shot) throw new Error(`Item ${id} has no picture`);
  const at = [index % perRow, Math.floor(index / perRow)];
  itemSheet.put(shot, ITEM[0], ITEM[1], at[0] * ITEM[0], at[1] * ITEM[1]);
  placed.items[id] = at;
});
itemSheet.save(path.join(out, 'items.png'));

// The portraits: the lit model from a little to the side, filling its square.
const types = loaders.getNpcTypeLoader(), textures = loaders.getTextureLoader();
const models = new NpcModelLoader(types, loaders.getModelLoader(), textures, loaders.getSeqTypeLoader(), loaders.getSeqFrameLoader(), loaders.getSkeletalSeqLoader?.(), { getVarbit: () => 0, getVarp: () => 0 } as any);
function portrait(npcId: number, frame: number[] | null = null): Uint8Array {
  const type = types.load(npcId), stand = type.idleSeqId ?? -1;
  let model: any = null;
  try { model = models.getModel(type, stand, 0); } catch { /* the plain model below */ }
  model ??= models.getModel(type, -1, -1);
  if (!model) throw new Error(`NPC ${npcId} has no model`);
  const [W, H] = [PORTRAIT[0] * SMOOTH, PORTRAIT[1] * SMOOTH], yaw = 0.45, pitch = 0.16;
  const at: number[][] = [];
  for (let i = 0; i < model.verticesCount; i++) {
    const x = model.verticesX[i], y = model.verticesY[i], z = model.verticesZ[i];
    const x1 = x * Math.cos(yaw) - z * Math.sin(yaw), z1 = x * Math.sin(yaw) + z * Math.cos(yaw);
    at.push([x1, y * Math.cos(pitch) - z1 * Math.sin(pitch), y * Math.sin(pitch) + z1 * Math.cos(pitch)]);
  }
  const used = new Set<number>();
  const drawn = (f: number) => model.faceColors3[f] !== -2 && ((model.faceAlphas?.[f] ?? 0) & 255) < 250;
  for (let f = 0; f < model.faceCount; f++) if (drawn(f)) for (const i of [model.indices1[f], model.indices2[f], model.indices3[f]]) used.add(i);
  const xs = [...used].map((i) => at[i][0]), ys = [...used].map((i) => at[i][1]);
  const range = (n: number[]) => [n.reduce((a, b) => Math.min(a, b)), n.reduce((a, b) => Math.max(a, b))];
  const [x0, x1, y0, y1] = frame ?? [...range(xs), ...range(ys)], zoom = Math.min((W * 0.94) / (x1 - x0), (H * 0.94) / (y1 - y0));
  for (const point of at) { point[0] = W / 2 + (point[0] - (x0 + x1) / 2) * zoom; point[1] = H / 2 + (point[1] - (y0 + y1) / 2) * zoom; }
  const colour = new Float32Array(W * H * 4), depth = new Float32Array(W * H).fill(Infinity);
  const face = (f: number) => {
    const [p, q, r] = [at[model.indices1[f]], at[model.indices2[f]], at[model.indices3[f]]];
    const area = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (Math.abs(area) < 1e-6) return;
    const flat = model.faceColors3[f] === -1, texture = model.faceTextures?.[f] ?? -1;
    const shade = [model.faceColors1[f], flat ? model.faceColors1[f] : model.faceColors2[f], flat ? model.faceColors1[f] : model.faceColors3[f]];
    // The low 16 bits are the lit colour; a textured face only has its light there, on the texture's own colour.
    const hsl = texture >= 0 ? textures.getAverageHsl(texture) & 0xff80 : -1,
      rgb = shade.map((value) => HSL_RGB_MAP[hsl >= 0 ? hsl | Math.max(2, Math.min(126, value & 127)) : value & 0xffff]), clear = ((model.faceAlphas?.[f] ?? 0) & 255) / 255;
    for (let y = Math.max(0, Math.floor(Math.min(p[1], q[1], r[1]))); y <= Math.min(H - 1, Math.ceil(Math.max(p[1], q[1], r[1]))); y++) for (let x = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0]))); x <= Math.min(W - 1, Math.ceil(Math.max(p[0], q[0], r[0]))); x++) {
      const px = x + 0.5, py = y + 0.5;
      const u = ((q[0] - px) * (r[1] - py) - (q[1] - py) * (r[0] - px)) / area, v = ((r[0] - px) * (p[1] - py) - (r[1] - py) * (p[0] - px)) / area, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const i = y * W + x, d = u * p[2] + v * q[2] + w * r[2];
      if (d >= depth[i]) continue;
      if (clear < 0.02) depth[i] = d;
      for (let k = 0; k < 3; k++) colour[i * 4 + k] = colour[i * 4 + k] * clear + [u, v, w].reduce((sum, part, n) => sum + part * ((rgb[n] >> (16 - k * 8)) & 255), 0) * (1 - clear);
      colour[i * 4 + 3] = Math.max(colour[i * 4 + 3], 255 * (1 - clear));
    }
  };
  const faces = Array.from({ length: model.faceCount }, (_, f) => f).filter(drawn);
  for (const f of faces.filter((f) => !model.faceAlphas?.[f])) face(f);
  for (const f of faces.filter((f) => model.faceAlphas?.[f])) face(f);
  // Parts too faint to see can still take up room: then it is drawn again, framed on what shows.
  if (!frame) {
    const solid = 0.55 * colour.reduce((most, value, index) => (index % 4 === 3 && value > most ? value : most), 0);
    const rows = new Uint32Array(H), columns = new Uint32Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (colour[(y * W + x) * 4 + 3] > solid) { rows[y]++; columns[x]++; }
    const [left, right, top, bottom] = [columns.findIndex((n) => n > 8), columns.findLastIndex((n) => n > 8), rows.findIndex((n) => n > 8), rows.findLastIndex((n) => n > 8)];
    if (right > left && Math.max((right - left) / W, (bottom - top) / H) < 0.88) return portrait(npcId, [(left - W / 2) / zoom + (x0 + x1) / 2, (right - W / 2) / zoom + (x0 + x1) / 2, (top - H / 2) / zoom + (y0 + y1) / 2, (bottom - H / 2) / zoom + (y0 + y1) / 2]);
  }
  const small = new Uint8Array(PORTRAIT[0] * PORTRAIT[1] * 4);
  for (let y = 0; y < PORTRAIT[1]; y++) for (let x = 0; x < PORTRAIT[0]; x++) {
    let alpha = 0; const sum = [0, 0, 0];
    for (let j = 0; j < SMOOTH; j++) for (let i = 0; i < SMOOTH; i++) { const at = ((y * SMOOTH + j) * W + x * SMOOTH + i) * 4, a = colour[at + 3]; alpha += a; for (let k = 0; k < 3; k++) sum[k] += colour[at + k] * a; }
    for (let k = 0; k < 3; k++) small[(y * PORTRAIT[0] + x) * 4 + k] = alpha ? sum[k] / alpha : 0;
    small[(y * PORTRAIT[0] + x) * 4 + 3] = alpha / (SMOOTH * SMOOTH);
  }
  return small;
}
const wide = 8, bossSheet = new Sheet(wide * PORTRAIT[0], Math.max(1, Math.ceil(list.bosses.length / wide)) * PORTRAIT[1]);
list.bosses.forEach(({ key, npcId }: any, index: number) => {
  const at = [index % wide, Math.floor(index / wide)];
  bossSheet.put(portrait(npcId), PORTRAIT[0], PORTRAIT[1], at[0] * PORTRAIT[0], at[1] * PORTRAIT[1]);
  placed.bosses[key] = at;
});
bossSheet.save(path.join(out, 'bosses.png'));
fs.writeFileSync(path.join(out, 'pictures.json'), JSON.stringify(placed));
console.log(`${items.length} items, ${list.bosses.length} bosses`);
