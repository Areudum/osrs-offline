// How the yard moves: frame animations written the way the game's own are (server/data/models/README.md).
// A motion labels its shape's points and turns, shifts or stretches each label a little every frame.
const TURN = 256;
const wave = (t, k = 1, off = 0) => Math.sin((t * k + off) * Math.PI * 2);
const near = ([x, y, z], [a, b, c], r) => Math.hypot(x - a, y - b, z - c) < r;

/**
 * name: { frames, ticks (a tick is 20 ms), labels: [(point) => bool], parts: (t) => [per label: { about, turn, move, size }] }
 * `t` runs from 0 to 1 over the loop; points no label wants stay still. The first label that wants a point has it.
 */
export const MOTIONS = {
  spin: { frames: 24, ticks: 6, labels: [() => true], parts: (t) => [{ turn: [0, t * TURN, 0] }] },
  /** A gear with eight teeth looks the same after 45 degrees. */
  gear: { frames: 16, ticks: 6, labels: [() => true], parts: (t) => [{ turn: [0, t * 32, 0] }] },
  gearBack: { frames: 16, ticks: 6, labels: [() => true], parts: (t) => [{ turn: [0, -t * 32, 0] }] },
  beam: { frames: 32, ticks: 6, labels: [() => true], parts: (t) => [{ turn: [0, t * 128, 0] }] },
  ring: { frames: 14, ticks: 9, labels: [() => true], parts: (t) => [{ move: [0, wave(t) * 13, 0], turn: [0, wave(t, 1, 0.25) * 13, wave(t) * 3] }] },
  fire: { frames: 8, ticks: 5, labels: [0, 1, 2].map((i) => (_p, tag) => tag === i), parts: (t) => [0, 1, 2].map((i) => ({ size: [128 + wave(t, 1, i * 0.33) * 14, 128 + wave(t, 2, i * 0.4) * 26, 128 - wave(t, 1, i * 0.2) * 14], turn: [wave(t, 1, i * 0.5) * 3, 0, wave(t, 1, i * 0.27) * 5] })) },
  flag: { frames: 10, ticks: 5, labels: [0, 1, 2].map((i) => ([x]) => x > 85 - i * 34), parts: (t) => [0, 1, 2].map((i) => ({ move: [0, wave(t, 1, i * 0.18) * (4 - i), wave(t, 1, i * 0.2 + 0.1) * [15, 10, 5][i]] })) },
  boat: { frames: 12, ticks: 11, labels: [() => true], parts: (t) => [{ move: [0, wave(t) * 5, 0], turn: [wave(t, 1, 0.2) * 1.6, 0, wave(t, 1, 0.6) * 1] }] },
  swing: { frames: 12, ticks: 9, labels: [() => true], parts: (t) => [{ turn: [wave(t) * 2.4, wave(t, 1, 0.25) * 9, wave(t, 1, 0.4) * 1.6] }] },
  smoke: { frames: 16, ticks: 8, labels: [0, 1, 2, 3].map((i) => (_p, tag) => tag === i), parts: (t) => [0, 1, 2, 3].map((i) => { const u = (t + i / 4) % 1, s = 128 * (u < 0.15 ? u / 0.15 : u > 0.7 ? (1 - u) / 0.3 : 1) * (0.55 + u); return { size: [s, s, s], move: [u * 34, -u * 190, u * 14], turn: [0, u * 90, 0] }; }) },
  ripple: { frames: 16, ticks: 7, labels: [0, 1].map((i) => (_p, tag) => tag === i), parts: (t) => [0, 1].map((i) => { const u = (t + i / 2) % 1; return { size: [128 * (0.25 + u * 0.85), 128, 128 * (0.25 + u * 0.85)], move: [0, u > 0.88 ? 14 : 0, 0] }; }) },
  turtle: { frames: 12, ticks: 10, labels: [([, y, z]) => z < -76 && y < -36, ([x, y]) => x > 52 && y > -28, ([x, y]) => x < -52 && y > -28], parts: (t) => [{ move: [wave(t, 1, 0.3) * 4, wave(t) * 6, 0] }, { about: [50, -16, 0], turn: [0, wave(t) * 7, Math.max(0, wave(t, 1, 0.25)) * -6] }, { about: [-50, -16, 0], turn: [0, -wave(t, 1, 0.5) * 7, Math.max(0, wave(t, 1, 0.75)) * 6] }] },
  nod: { frames: 12, ticks: 11, labels: [([, y, z]) => y < -132 && z < -46], parts: (t) => [{ about: [0, -128, -58], turn: [Math.max(0, wave(t)) * -9, wave(t, 1, 0.2) * 7, 0] }] },
  oyster: { frames: 12, ticks: 11, labels: [([x, y, z]) => y < -50 && !near([x, y, z], [0, -30, -4], 24)], parts: (t) => [{ about: [0, -25, 50], turn: [Math.max(0, wave(t)) * 13, 0, 0] }] },
  still: { frames: 10, ticks: 6, labels: [([x, y, z]) => z < -23 && y > -24 && Math.abs(x) < 20, ([x, y]) => Math.abs(x) < 36 && y < -23], parts: (t) => [{ about: [0, -3, -30], size: [128 + wave(t) * 14, 128 + wave(t, 2) * 40, 128] }, { about: [0, -24, 0], size: [128 + wave(t) * 4, 128 - wave(t) * 4, 128 + wave(t) * 4] }] },
  scarabs: { frames: 12, ticks: 7, labels: [[-40, -40], [2, -62], [44, -38], [-6, -22]].map(([x, z], i) => ([a, b, c]) => Math.hypot(a - x, c - z) < 25 && (i < 3 || b < -29)), parts: (t) => [[-40, -40], [2, -62], [44, -38], [-6, -22]].map(([x, z], i) => ({ about: [x, 0, z], turn: [0, wave(t, 1, i * 0.3) * 9, 0], move: [wave(t, 1, i * 0.27) * 6, -Math.abs(wave(t, 3, i * 0.2)) * 2.5, wave(t, 1, i * 0.27 + 0.25) * 6] })) },
  loom: { frames: 14, ticks: 7, labels: [([x, y, z]) => Math.abs(x) < 22 && Math.abs(y + 82) < 22 && z < 9.5], parts: (t) => [{ about: [0, -82, 2], move: [wave(t) * 27, 0, 0], turn: [0, 0, wave(t) * 40] }] },
  crab: { frames: 12, ticks: 7, labels: [([x, , z]) => x < -40 && z < 12], parts: (t) => [{ about: [-62, 0, -14], move: [wave(t) * 7, -Math.abs(wave(t, 3)) * 2, wave(t) * -6], turn: [0, wave(t, 1, 0.25) * 6, 0] }] },
};

/** The shape with each point's label, for its motion. `tags` are the points' own numbers, for a shape made of copies. */
export function labelled(mesh, motion) {
  const { labels } = MOTIONS[motion];
  return { ...mesh, skins: mesh.vertices.map((p, i) => labels.findIndex((want) => want(p, mesh.tags?.[i]))) };
}
const short = (n) => [(n >> 8) & 255, n & 255], smart = (n) => (n >= -64 && n < 64 ? [n + 64] : short(n + 49152));
/** The files of a motion: seq.dat, its frame map and its frames. `by` is how far its shape stands from 0. */
export function filesOf(name, map, by = [0, 0, 0]) {
  const { frames, ticks, labels, parts } = MOTIONS[name], n = labels.length;
  // Four slots a label: the point it turns about, then stretch, turn and shift.
  const slots = labels.flatMap((_l, i) => [[0, []], [3, [i]], [2, [i]], [1, [i]]]);
  const files = { [`framemap-${map}.dat`]: Buffer.from([slots.length, ...slots.map(([type]) => type), ...slots.map(([, l]) => l.length), ...slots.flatMap(([, l]) => l)]) };
  for (let f = 0; f < frames; f++) {
    const flags = [], values = [];
    for (const { about = [0, 0, 0], size = [128, 128, 128], turn = [0, 0, 0], move = [0, 0, 0] } of parts(f / frames)) for (const [list, still] of [[about.map((v, k) => v + by[k]), 0], [size, 128], [turn.map((v) => ((Math.round(v) % TURN) + TURN) % TURN), 0], [move, 0]]) {
      let flag = 0; list.forEach((v, axis) => { const whole = Math.round(v); if (whole !== still) { flag |= 1 << axis; values.push(...smart(whole)); } }); flags.push(flag);
    }
    files[`frames/0-${f}.dat`] = Buffer.from([...short(map), n * 4, ...flags, ...values]);
  }
  const all = Array.from({ length: frames }, (_v, i) => i);
  files["seq.dat"] = Buffer.from([1, ...short(frames), ...all.flatMap(() => short(ticks)), ...all.flatMap(short), ...all.flatMap(() => short(0)), 2, ...short(frames), 0]);
  return files;
}
