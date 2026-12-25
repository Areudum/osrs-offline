// The sky over the yard: a dome drawn behind everything, with hills, far mountains and slow clouds painted
// on it, so the world doesn't end in black past the last tile. y points down; the horizon is at 0.
import { S, sheet, dice } from "./parts.mjs";

const N = 36, R = 9000, at = (deg, y, r = R) => [Math.sin((deg * Math.PI) / 180) * r, y, Math.cos((deg * Math.PI) / 180) * r];
const inside = (points, col) => { const m = points[0], [a, b, c] = points, u = b.map((n, k) => n - a[k]), v = c.map((n, k) => n - a[k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; return sheet(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0 ? [...points].reverse() : points, col); };
/** How far this way looks out over the sea (1) or the land (0): the sea is in the west. */
const seaward = (deg) => Math.max(0, Math.min(1, (62 - Math.abs(deg - 268)) / 34));
const mix = (a, b, t) => `#${[1, 3, 5].map((k) => Math.round(parseInt(a.slice(k, k + 2), 16) * (1 - t) + parseInt(b.slice(k, k + 2), 16) * t).toString(16).padStart(2, "0")).join("")}`;
const LIGHT = [-0.7, -0.14, -0.7];
/** The game lights a sky from one side like any shape; a speck facing the light on every corner evens that out. */
function evenly(mesh, k) {
  const faces = [], vertices = [], n = mesh.vertices.length, a = [28, 0, -28], b = [5, -52, 5], c = mesh.faces[0][3];
  mesh.vertices.forEach((v, i) => {
    const p = v.map((x, j) => x + a[j]), q = v.map((x, j) => x + b[j]), at = n + vertices.length; vertices.push(p, q);
    const u = a, w = b, m = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], lit = m[0] * LIGHT[0] + m[1] * LIGHT[1] + m[2] * LIGHT[2] > 0;
    for (let r = 0; r < k; r++) faces.push(lit ? [i, at, at + 1, c] : [i, at + 1, at, c]);
  });
  return { vertices: [...mesh.vertices, ...vertices], faces: [...faces, ...mesh.faces], alpha: [...faces.map(() => 255), ...mesh.alpha] };
}
export function sky() {
  const d = dice(77), bands = [[9000, "#7f9a86"], [1500, "#8fa893"], [260, "#a9bba6"], [0, "#cfd3bd"], [-900, "#b9cacb"], [-2300, "#9dbccd"], [-4600, "#84a9c6"], [-7600, "#6d95ba"], [-8990, "#6189b1"]];
  // One smooth dome, so its light has no edges.
  const ring = ([y]) => Array.from({ length: N }, (_v, i) => at((i * 360) / N, y, Math.sqrt(Math.max(1, R * R - y * y)) + 1)), rings = bands.map(ring), dome = { vertices: rings.flat(), faces: [], alpha: [] };
  for (let b = 0; b < rings.length - 1; b++) for (let i = 0; i < N; i++) { const k = (i + 1) % N, q = [b * N + i, b * N + k, (b + 1) * N + k, (b + 1) * N + i], c = S.colour(b < 3 ? mix(bands[b][1], ["#4b5a70", "#5a6c80", "#8a9ba6"][b], seaward((i + 0.5) * 360 / N)) : bands[b][1]); dome.faces.push([q[0], q[2], q[1], c], [q[0], q[3], q[2], c]); dome.alpha.push(0, 0); }
  const parts = [];
  const range = (r, low, high, cols, step, snow, land = true) => { const first = d.between(low, high); let y = first; for (let a = 0; a < 360 - 0.1; a += step) { const y1 = a + step >= 359.9 ? first : d.between(low, high), m = a + step * d.between(0.35, 0.65), peak = Math.min(y, y1) - d.between(0.2, 0.6) * (low - high) * -0.6; const sink = land ? 1 - seaward(a + step / 2) : 1; if (sink < 0.05) { y = y1; continue; }
      const p = [at(a, 260, r), at(m, 260, r), at(m, -peak * sink, r), at(a, -y * (land ? 1 - seaward(a) : 1), r)], q = [at(m, 260, r), at(a + step, 260, r), at(a + step, -y1 * (land ? 1 - seaward(a + step) : 1), r), at(m, -peak * sink, r)]; parts.push(inside(p, d.pick(cols)), inside(q, d.pick(cols))); if (snow && peak > low * 1.2) parts.push(inside([at(m, -peak, r - 40), at(m - step * 0.2, -peak * 0.82, r - 40), at(m + step * 0.2, -peak * 0.84, r - 40)], "#dfe7ec")); y = y1; } };
  range(8200, 480, 1050, ["#8798a6", "#7c8e9e", "#92a2ad"], 10, true, false);
  range(7600, 230, 470, ["#6f8a80", "#678176", "#7a9488"], 9, false);
  range(7000, 70, 200, ["#4f6e4c", "#486645", "#5a7852"], 7.5, false);
  for (let i = 0; i < 11; i++) { const a = i * 33 + d.between(-9, 9), y = -d.between(1900, 3900), w = d.between(7, 13), h = d.between(110, 210), r = 8300; parts.push(inside([[a - w, 0], [a - w * 0.5, -h * 0.8], [a, -h], [a + w * 0.6, -h * 0.6], [a + w, 0], [a + w * 0.4, h * 0.3], [a - w * 0.5, h * 0.3]].map(([g, v]) => at(g, y + v, r)), i % 2 ? "#dfe5e4" : "#d2dcdf")); }
  return S.join(evenly(dome, 12), evenly(S.join(parts), 2));
}
