// Pictures of made items: worn from three sides, in an attack, on both bodies, and as an icon.
import fs from 'node:fs';
import path from 'node:path';
import { Canvas, standing, icon } from './draw.mjs';
import { fit, lying } from './fit.ts';
import { iconOf } from './rows.mjs';

const SLOT: any = { platebody: 'PLATEBODY', helm: 'FULL_HELMET', legs: 'LEGS' };
const slotOf = (item: any) => Object.entries(SLOT).find(([word]) => item.key.endsWith(word))?.[1] as string | undefined;
export function sheet(cache: any, items: any[], file: string) {
  const W = 300, H = 420, N = 3, worn = items.filter((item) => item.like);
  const fitted = worn.map((item) => fit(cache, item.make(), item));
  const slots = worn.map(slotOf).filter(Boolean) as string[];
  const views: any[] = worn.length ? [['male', 25], ['male', -40], ['male', 200], ['female', 25], ['male', 25, 390]] : [];
  const icons = items.map((item) => { const mesh = lying(item.make(), item.icon.flat); return { mesh, frame: iconOf(mesh, item.icon) }; });
  const out = new Canvas(Math.max(views.length * W, items.length * 200), (views.length ? H : 0) + 260);
  views.forEach(([body, yaw, sequence], i) => {
    const canvas = new Canvas(W * N, H * N, [72, 84, 74]);
    let meshes = [cache.mannequin(body, slots, 'character').mesh, ...fitted.map((f: any) => f[body])];
    if (sequence) meshes = meshes.map((mesh) => { const clip = cache.animate(mesh, sequence, 12); return { ...clip.mesh, vertices: clip.frames[5].vertices }; });
    canvas.draw(meshes, standing([W * N, H * N], { yaw, zoom: 1.75 * N, centre: [0, -112, 0] }) as any);
    out.paste(canvas.shrink(N), i * W, 0);
  });
  icons.forEach(({ mesh, frame }, i) => {
    const draw = (size: number, n: number) => new Canvas(size * n, size * n).draw([mesh], (icon(size * n, frame) as any)(mesh)).shrink(n);
    out.paste(draw(180, 3), i * 200, (views.length ? H : 0) + 10);
    out.paste(draw(36, 3), i * 200 + 10, (views.length ? H : 0) + 200);
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  out.save(file);
}
