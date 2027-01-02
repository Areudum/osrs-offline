// From a made item to what the game loads: the row of plugins/workshop's data file.

/** The icon's framing: its angles, and a zoom that makes the item fill the square. */
export function iconOf(mesh, { fill = 29, ...angles } = {}) {
  const { xan2d = 0, yan2d = 0, zan2d = 0 } = angles, t = (n) => (n * Math.PI) / 1024;
  const flat = mesh.vertices.map(([x, y, z]) => {
    [x, y] = [y * Math.sin(t(zan2d)) + x * Math.cos(t(zan2d)), y * Math.cos(t(zan2d)) - x * Math.sin(t(zan2d))];
    [x, z] = [z * Math.sin(t(yan2d)) + x * Math.cos(t(yan2d)), z * Math.cos(t(yan2d)) - x * Math.sin(t(yan2d))];
    return [x, y * Math.cos(t(xan2d)) - z * Math.sin(t(xan2d))];
  });
  const [a, b] = [0, 1].map((k) => [Math.min(...flat.map((v) => v[k])), Math.max(...flat.map((v) => v[k]))]);
  const half = -Math.min(...mesh.vertices.map((v) => v[1])) / 2;
  return { zoom2d: Math.round((Math.max(a[1] - a[0], b[1] - b[0]) * 512) / fill), xan2d, yan2d, zan2d, offsetX2d: Math.round(-(a[0] + a[1]) / 2), offsetY2d: Math.round(-(b[0] + b[1]) / 2 - half * Math.cos(t(xan2d))) };
}

const SKILLS = ["ATTACK", "DEFENCE", "STRENGTH", "HITPOINTS", "RANGED", "PRAYER", "MAGIC"];
/** The "custom-items" row. `models`: { model, maleModel, femaleModel } as the ids they're stored under. */
export function rowOf(item, frame, models, files) {
  const { requirements, value, ...stats } = item.stats;
  // Not tradeable unless the item says so: the Grand Exchange sells what is.
  const itemDef = { tradeable: false, stackable: false, value, ...stats };
  if (requirements) itemDef.requirements = Array.from({ length: 23 }, (_v, i) => requirements[SKILLS[i]] ?? 0);
  const none = Object.fromEntries(["maleModel", "femaleModel", "maleModel1", "maleModel2", "femaleModel1", "femaleModel2", "note", "noteTemplate", "unnotedId", "notedId", "placeholder", "placeholderTemplate"].map((key) => [key, -1]));
  return {
    id: item.id, baseItemId: item.like ?? item.base,
    objType: {
      ...none, name: item.name, examine: item.examine, ...models, ...frame,
      recolorFrom: [], recolorTo: [], retextureFrom: [], retextureTo: [],
      inventoryActions: item.actions ? [item.actions[0], null, null, null, "Drop"] : [null, item.like || item.worn ? (item.label ? "Wield" : "Wear") : null, null, null, "Drop"],
    },
    itemDef, models: files,
  };
}
