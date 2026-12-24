// Pictures without the game: the client's own light and colours, drawn to a PNG. For judging a shape while
// it's being made; what counts is the running game.
import zlib from "node:zlib";
import fs from "node:fs";

function rgb(hsl, light) {
  const l = Math.max(2, Math.min(126, ((hsl & 127) * light) >> 7)) / 128, h = (hsl >> 10) / 64 + 0.0078125, s = ((hsl >> 7) & 7) / 8 + 0.0625;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const part = (t) => { t = (t + 1) % 1; return Math.round(255 * (6 * t < 1 ? p + (q - p) * 6 * t : 2 * t < 1 ? q : 3 * t < 2 ? p + (q - p) * (2 / 3 - t) * 6 : p)); };
  return [part(h + 1 / 3), part(h), part(h - 1 / 3)];
}
export class Canvas {
  constructor(width, height, back = [58, 50, 40]) {
    Object.assign(this, { width, height, data: new Uint8Array(width * height * 3), depth: new Float32Array(width * height).fill(Infinity) });
    for (let i = 0; i < width * height; i++) this.data.set(back, i * 3);
  }
  /** Meshes ({ vertices, faces, alpha }) as `view` (point -> [x, y, depth]) sees them. */
  draw(meshes, view, turnLight = (n) => n) {
    const solid = [], clear = [];
    for (const mesh of [meshes].flat()) {
      const at = mesh.vertices.map(view), normals = mesh.vertices.map(() => [0, 0, 0]);
      for (const [a, b, c] of mesh.faces) {
        const [p, q, r] = [a, b, c].map((i) => mesh.vertices[i]), u = q.map((n, k) => n - p[k]), v = r.map((n, k) => n - p[k]);
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], size = Math.hypot(...n) || 1;
        for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normals[i][k] += n[k] / size;
      }
      const light = normals.map((n) => { const t = turnLight(n), size = Math.hypot(...t) || 1; return 64 + (77 * (-30 * t[0] - 50 * t[1] - 30 * t[2])) / (65.6 * size); });
      mesh.faces.forEach(([a, b, c, col], f) => (mesh.alpha?.[f] ? clear : solid).push([at[a], at[b], at[c], light[a], light[b], light[c], col, (mesh.alpha?.[f] ?? 0) / 255]));
    }
    clear.sort((a, b) => b[0][2] - a[0][2]);
    for (const face of solid) this.face(...face);
    for (const face of clear) this.face(...face);
    return this;
  }
  face(p, q, r, lp, lq, lr, col, alpha) {
    const area = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (!(area < 0)) return; // facing away: outward faces run anticlockwise on screen
    const x0 = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0]))), x1 = Math.min(this.width - 1, Math.ceil(Math.max(p[0], q[0], r[0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[1], q[1], r[1]))), y1 = Math.min(this.height - 1, Math.ceil(Math.max(p[1], q[1], r[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const u = ((q[0] - px) * (r[1] - py) - (q[1] - py) * (r[0] - px)) / area, v = ((r[0] - px) * (p[1] - py) - (r[1] - py) * (p[0] - px)) / area, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const depth = u * p[2] + v * q[2] + w * r[2], i = y * this.width + x;
      if (depth >= this.depth[i]) continue;
      if (!alpha) this.depth[i] = depth;
      const c = rgb(col, u * lp + v * lq + w * lr);
      for (let k = 0; k < 3; k++) this.data[i * 3 + k] = this.data[i * 3 + k] * alpha + c[k] * (1 - alpha);
    }
  }
  /** Averages blocks of n x n pixels: smooth edges. */
  shrink(n) {
    const out = new Canvas(this.width / n, this.height / n);
    for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sum += this.data[((y * n + j) * this.width + x * n + i) * 3 + k];
      out.data[(y * out.width + x) * 3 + k] = sum / (n * n);
    }
    return out;
  }
  paste(other, x0, y0) { for (let y = 0; y < other.height; y++) this.data.set(other.data.subarray(y * other.width * 3, (y + 1) * other.width * 3), ((y + y0) * this.width + x0) * 3); }
  save(file) {
    const raw = Buffer.alloc((this.width * 3 + 1) * this.height);
    for (let y = 0; y < this.height; y++) Buffer.from(this.data.buffer, y * this.width * 3, this.width * 3).copy(raw, y * (this.width * 3 + 1) + 1);
    const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4); size.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([size, body, crc]); };
    const head = Buffer.alloc(13); head.writeUInt32BE(this.width, 0); head.writeUInt32BE(this.height, 4); head[8] = 8; head[9] = 2;
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
  }
}
const rad = (d) => (d * Math.PI) / 180;
/** Someone standing on a tile, seen from an angle (0: from the front). */
export function standing(size, { yaw = 25, pitch = 12, zoom = 2.6, centre = [0, -100, 0] } = {}) {
  const c = Math.cos(rad(yaw)), s = Math.sin(rad(yaw)), cp = Math.cos(rad(pitch)), sp = Math.sin(rad(pitch));
  return ([x, y, z]) => {
    x -= centre[0]; y -= centre[1]; z -= centre[2];
    const a = x * c + z * s, b = -x * s + z * c;
    // Seen from the front (-z), the player's right hand (-x) is on the left of the picture.
    return [size[0] / 2 + a * zoom, size[1] / 2 + (y * cp - b * sp) * zoom, (b * cp + y * sp)];
  };
}
/** An item icon as the client frames it: xan2d, yan2d, zan2d and zoom2d in the game's units (2048 to a turn). */
export function icon(size, { zoom2d, xan2d = 0, yan2d = 0, zan2d = 0, offsetX2d = 0, offsetY2d = 0 }) {
  const t = (n) => (n * Math.PI) / 1024, [cx, sx, cy, sy, cz, sz] = [Math.cos(t(xan2d)), Math.sin(t(xan2d)), Math.cos(t(yan2d)), Math.sin(t(yan2d)), Math.cos(t(zan2d)), Math.sin(t(zan2d))];
  return (mesh) => {
    const height = -Math.min(...mesh.vertices.map((v) => v[1])) / 2;
    return ([x, y, z]) => {
      [x, y] = [y * sz + x * cz, y * cz - x * sz];
      [x, z] = [z * sy + x * cy, z * cy - x * sy];
      x += offsetX2d; y += sx * zoom2d + height + offsetY2d; z += cx * zoom2d + offsetY2d;
      [y, z] = [y * cx - z * sx, y * sx + z * cx];
      return [size / 2 + ((x * 512) / z) * (size / 32) , size / 2 + ((y * 512) / z) * (size / 32), z];
    };
  };
}
