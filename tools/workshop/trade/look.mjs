// node tools/workshop/trade/look.mjs <file> <out.png> [names]: shapes side by side.
import { Canvas, standing } from "../draw.mjs";
const [file, out, names] = process.argv.slice(2), set = await import(file.includes("/") ? new URL(file, `file://${process.cwd()}/`).href : `./${file}.mjs`);
const list = Object.entries(set).filter(([n, f]) => typeof f === "function" && (!names || names.split(",").includes(n))), W = 380, H = 340, N = 2, per = 4;
const sheet = new Canvas(W * Math.min(per, list.length), H * Math.ceil(list.length / per), [62, 74, 66]);
list.forEach(([name, make], i) => {
  const mesh = make(); if (mesh.vertices.some((v) => v.some((n) => !Number.isFinite(n)))) throw new Error(`${name}: bad point`);
  const [a, b] = [0, 1, 2].reduce(([lo, hi], k) => [[...lo, Math.min(...mesh.vertices.map((v) => v[k]))], [...hi, Math.max(...mesh.vertices.map((v) => v[k]))]], [[], []]);
  const view = { yaw: 42, pitch: 24, centre: a.map((n, k) => (n + b[k]) / 2) }, probe = standing([0, 0], { ...view, zoom: 1 }), at = mesh.vertices.map(probe), span = (k) => Math.max(...at.map((p) => p[k])) - Math.min(...at.map((p) => p[k]));
  const zoom = Math.min((W - 30) / span(0), (H - 30) / span(1)) * N;
  sheet.paste(new Canvas(W * N, H * N, i % 2 ? [66, 79, 70] : [58, 70, 62]).draw([mesh], standing([W * N, H * N], { ...view, zoom })).shrink(N), (i % per) * W, Math.floor(i / per) * H);
  console.log(name, mesh.vertices.length, mesh.faces.length, a.map(Math.round), b.map(Math.round));
});
sheet.save(out);
