// The looks of forged gear: which colours of each forgeable item are body and which are trim, and the
// few models of our own. Written for server/plugins/forge (forge/Look.Forge.js has the colour rule).
import fs from 'node:fs';
import path from 'node:path';
import { encodeModel } from '../../content-builders/shared/model-codec.mjs';
import { validateMesh } from '../../content-builders/shared/mesh.mjs';
import { gem } from '../shapes.mjs';

const SKIN = 4550, FIRST_MODEL = 1_580_000;
const WORN = ['maleModel', 'femaleModel'], FIELDS = ['maleModel', 'maleModel1', 'maleModel2', 'model', 'femaleModel', 'femaleModel1', 'femaleModel2', 'maleHeadModel', 'maleHeadModel2', 'femaleHeadModel', 'femaleHeadModel2'];
// The first of a style's sparks is the hot one, the second its bright tip.
const SPARKS: any = { melee: ['#ff8a1e', '#ffc845'], ranged: ['#59e0d0', '#c6fff4'], magic: ['#7cc8ff', '#e8f8ff'] };

type Mesh = any;
type Faces = { area: Map<number, number>; total: number };
const parts = (colour: number) => [colour >> 10, (colour >> 7) & 7, colour & 127];
const sum = (list: number[], area: Map<number, number>) => list.reduce((n, c) => n + area.get(c)!, 0);

/** How much of a mesh each colour covers; bare skin and textures aren't the item's own. */
function areas(mesh: Mesh): Faces {
  const area = new Map<number, number>(); let total = 0;
  mesh.faces.forEach(([a, b, c, colour]: number[], i: number) => {
    if (colour === SKIN || mesh.textures[i] >= 0) return;
    const [p, q, r] = [a, b, c].map((n) => mesh.vertices[n]), u = q.map((n: number, k: number) => n - p[k]), v = r.map((n: number, k: number) => n - p[k]);
    const size = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    area.set(colour, (area.get(colour) ?? 0) + size); total += size;
  });
  return { area, total };
}

/** The largest family of colours is the body. Trim is what differs from it, at most about a third. */
export function sort({ area, total }: Faces) {
  const family = (colour: number) => { const [hue, saturation] = parts(colour); return saturation <= 1 ? 'grey' : `hue${Math.round(((hue + 2) % 64) / 5)}`; };
  const families = new Map<string, number>(); for (const [colour, size] of area) families.set(family(colour), (families.get(family(colour)) ?? 0) + size);
  const main = [...families].sort((a, b) => b[1] - a[1])[0]?.[0], colours = [...area.keys()];
  const body = colours.filter((c) => family(c) === main), rest = colours.filter((c) => family(c) !== main);
  let trim = rest.filter((c) => parts(c)[2] > 9 || area.get(c)! / total > 0.05);
  // All one family: its lightest colours are the trim.
  if (sum(trim, area) / total < 0.06) {
    let size = 0;
    for (const c of [...body].sort((a, b) => parts(b)[2] - parts(a)[2])) {
      if (size / total >= 0.12 || body.filter((x) => !trim.includes(x)).length <= 1) break;
      trim.push(c); size += area.get(c)!;
    }
  }
  trim.sort((a, b) => area.get(a)! - area.get(b)!);
  const kept: number[] = [];
  const like = (c: number) => kept.some((k) => parts(c).every((n, i) => Math.abs(n - parts(k)[i]) <= [1, 1, 8][i]));
  for (const c of trim) if (!kept.length || like(c) || sum([...kept, c], area) / total <= 0.32) kept.push(c);
  const dark = rest.filter((c) => !trim.includes(c));
  return { trim: kept, body: [...body, ...trim].filter((c, i, all) => !kept.includes(c) && all.indexOf(c) === i), dark };
}

/** Small flames or crystals growing out of a weapon, each far from the others. */
function burning(mesh: Mesh, [hot, tip]: string[], count = 7): Mesh {
  const at = mesh.vertices, used = [...new Set<number>(mesh.faces.filter((f: number[]) => f[3] !== SKIN).flatMap((f: number[]) => f.slice(0, 3)))];
  const middle = [0, 1, 2].map((k) => used.reduce((n, i) => n + at[i][k], 0) / used.length), roots: number[] = [];
  let next = used.reduce((a, b) => (at[a][1] < at[b][1] ? a : b));
  const away = (i: number) => Math.min(...roots.map((r) => Math.hypot(...[0, 1, 2].map((k) => at[r][k] - at[i][k]))));
  while (roots.length < count) { roots.push(next); next = used.reduce((best, i) => (away(i) > away(best) ? i : best)); }
  const out = structuredClone(mesh);
  roots.forEach((root, n) => {
    const out3 = [0, 1, 2].map((k) => at[root][k] - middle[k]), length = Math.hypot(...out3) || 1, spot = at[root].map((v: number, k: number) => v + (out3[k] / length) * 1.5 - (k === 1 ? 2 : 0));
    const spark = gem(spot, 2 + (n % 3) * 0.5, 5 + (n % 2) * 2.5, n % 2 ? tip : hot, 4) as Mesh, first = out.vertices.length;
    for (const v of spark.vertices) { out.vertices.push(v); out.skins.push(mesh.skins[root]); out.bones.push([...mesh.bones[root]]); out.weights.push([...mesh.weights[root]]); }
    for (const [a, b, c, colour] of spark.faces) {
      out.faces.push([a + first, b + first, c + first, colour]);
      out.alpha.push(0); out.priorities.push(Math.max(...mesh.priorities)); out.textures.push(-1); out.textureCoords.push(-1); out.faceLabels.push(-1); out.renderTypes.push(0);
    }
  });
  return out;
}

// By hand: items whose colours can't tell body from trim. `raw`: these model colours are the trim.
// `edge`: faces of one colour become trim where the test says so, given the middle of the face from
// 0 to 1 on each axis of the model (x left to right, y top to bottom, z back to front).
const HAND: Record<number, { raw?: number[]; edge?: Partial<Record<'worn' | 'bag', (at: number[]) => boolean>> }> = {
  1127: { raw: [24] }, // Rune platebody: its joints
  1149: { raw: [127] }, // Dragon med helm: horns
  4087: { raw: [908, 912] }, // Dragon platelegs: bands
  4732: { raw: [10638] }, // Karil's coif
  10551: { raw: [14387] }, // Fighter torso: the lines between the muscles
  11791: { raw: [61, 17467] }, // Staff of the dead
  4708: { edge: { worn: ([, , z]) => z < 0.16, bag: ([, , z]) => z < 0.16 } }, // Ahrim's hood: around the face
  6922: { edge: { worn: ([, y]) => y < 0.35, bag: ([x]) => x < 0.2 || x > 0.8 } }, // Infinity gloves: cuffs
  6570: { edge: { worn: ([, y]) => y > 0.84 || y < 0.1, bag: ([, , z]) => z > 0.8 || z < 0.2 } }, // Fire cape: hem and collar
};

export function buildLooks(cache: any, root: string) {
  const { items } = JSON.parse(fs.readFileSync(path.join(root, 'server/plugins/forge/data/forge.json'), 'utf8'));
  const { styleOf } = require(path.join(root, 'server/plugins/forge/forge/Look.Forge.js'));
  const types = cache.loader('item'), models = cache.factory.getModelLoader(), folder = path.join(root, 'server/data/models/forge');
  fs.rmSync(folder, { recursive: true, force: true }); fs.mkdirSync(folder, { recursive: true });
  const looks: any = {}, plain: string[] = []; let made = 0, bytes = 0;
  const save = (name: string, mesh: Mesh) => { const data = encodeModel(validateMesh(mesh)); fs.writeFileSync(path.join(folder, `${name}.dat`), data); bytes += data.length; return [FIRST_MODEL + made++, `forge/${name}.dat`]; };
  for (const item of items) {
    const type = types.load(item.id), hand = HAND[item.id] ?? {}, shown = new Map<number, number>();
    const show = (raw: number) => { let c = raw; (type.recolorFrom ?? []).forEach((from: number, i: number) => { if (c === from) c = type.recolorTo[i]; }); return c; };
    const role = new Map<number, 'trim' | 'body' | 'dark'>(), own: any = {}, first: any = {};
    for (const field of FIELDS) {
      if (!(type[field] >= 0)) continue;
      const data = models.getModel(type[field]); if (!data) continue;
      data.textureRenderTypes = undefined; // only read here; a model that has them is never written
      const mesh = cache.toMesh(data, []);
      const edge = hand.edge?.[field === 'model' ? 'bag' : 'worn'];
      if (edge && !/Head/.test(field)) {
        const span = [0, 1, 2].map((k) => { const list = mesh.faces.flatMap((f: number[], i: number) => (f[3] === SKIN ? [] : f.slice(0, 3).map((n) => mesh.vertices[n][k]))); return [Math.min(...list), Math.max(...list) - Math.min(...list) || 1]; });
        mesh.faces.forEach((f: number[], i: number) => { if (f[3] !== SKIN && edge(span.map(([low, size], k) => (f.slice(0, 3).reduce((n, v) => n + mesh.vertices[v][k], 0) / 3 - low) / size))) { f[3] = EDGE; mesh.textures[i] = -1; mesh.textureCoords[i] = -1; } });
        own[field] = save(`${item.id}_${field}`, mesh);
      }
      const { area, total } = areas(mesh); if (!total) continue;
      const seen = new Map<number, number>(); for (const [raw, size] of area) { shown.set(raw, raw === EDGE ? EDGE_SHOWN : show(raw)); seen.set(shown.get(raw)!, (seen.get(shown.get(raw)!) ?? 0) + size); }
      const sorted = sort({ area: seen, total });
      for (const raw of area.keys()) if (!role.has(raw)) role.set(raw, hand.raw || edge ? (hand.raw?.includes(raw) || raw === EDGE ? 'trim' : 'body') : sorted.trim.includes(shown.get(raw)!) ? 'trim' : sorted.body.includes(shown.get(raw)!) ? 'body' : 'dark');
      const mean = (kind: string) => { const list = [...area].filter(([raw]) => role.get(raw) === kind), size = list.reduce((n, [, a]) => n + a, 0); return size ? Math.round(list.reduce((n, [raw, a]) => n + (shown.get(raw)! & 127) * a, 0) / size) : undefined; };
      first.bodyLight ??= mean('body'); first.trimLight ??= mean('trim');
    }
    const list = (kind: string) => [...role].filter(([, r]) => r === kind).map(([raw]) => [raw, shown.get(raw)]);
    const look: any = { name: item.name, body: list('body'), trim: list('trim'), keep: list('dark').filter(([raw, c]) => raw !== c), bodyLight: first.bodyLight ?? 40, trimLight: first.trimLight ?? 40 };
    if (!look.trim.length || !look.body.length) plain.push(item.name);
    if (Object.keys(own).length) look.models = own;
    if (type.wearPos === 3 && item.tab !== 'Accessories') {
      look.burning = {}; const done = new Map<number, any>();
      for (const field of WORN) { const id = type[field]; if (!(id >= 0)) continue; if (!done.has(id)) done.set(id, save(`${item.id}_${field}_v`, burning(cache.toMesh(models.getModel(id), []), SPARKS[styleOf(item.skill)]))); look.burning[field] = done.get(id); }
    }
    looks[item.id] = look;
  }
  fs.writeFileSync(path.join(root, 'server/plugins/forge/data/forge-looks.json'), `{\n${Object.entries(looks).map(([id, look]) => `${JSON.stringify(id)}: ${JSON.stringify(look)}`).join(',\n')}\n}\n`);
  console.log(`${items.length} items, ${made} models of our own (${Math.round(bytes / 1024)} KB), without trim: ${plain.join(', ') || 'none'}`);
}
const EDGE = (20 << 10) | (7 << 7) | 101, EDGE_SHOWN = (0 << 10) | 60; // a colour no item has
