/**
 * How forged gear looks (custom): the item itself turns into the metal of a trading kingdom, worn, in
 * the bag and on the ground. Melee is ember, ranged tide steel, magic frostglass.
 *   I    brass trim                II   trim in the kingdom's colour
 *   III  the whole item is metal   IV   darker metal, brighter trim
 *   V    almost black, glowing trim; weapons burn (their tier V models have small flames or crystals)
 *   VI   (Idle World, made with Echo shards) blacker still, its glow turned violet; weapons burn
 * data/forge-looks.json says which of an item's colours are body and which are trim. It and the few
 * models of our own are written by `workshop.ts forge` (docs/item-workshop.md); don't edit it by hand.
 * Colours are the game's packed hue (0-63), saturation (0-7) and lightness (0-127).
 */
const LOOKS = require("../data/forge-looks.json");

const STYLES = {
  melee: { body: [1, 3, 0.62], trim: [5, 7, 50], glow: [[2, 7, 40], [4, 7, 56], [6, 7, 72], [53, 7, 74]] },
  ranged: { body: [33, 4, 0.72], trim: [30, 4, 62], glow: [[32, 5, 48], [30, 6, 64], [28, 6, 90], [46, 7, 82]] },
  magic: { body: [40, 4, 0.8], trim: [35, 4, 74], glow: [[38, 6, 56], [36, 6, 74], [33, 6, 102], [49, 5, 106]] },
};
const BRASS = [7, 4, 44];
const DARK = [1.1, 0.72, 0.5, 0.38];
const BURNING_FROM = 5;
// What the player's own clothes and skin are recoloured from: a colour of ours must never be one of these.
const PLAYER_COLOURS = [6798, 8741, 25238, 4626, 4550, 55232, 9104];

// The Fire cape's lava is a moving texture, which recolours don't reach: each tier has its own copy of it
// (client/custom/items/TintedTextures.ts).
const LAVA_TEXTURE = 40;
const FIRST_FORGED_LAVA = 29000;
const FIRE_CAPE = 6570;
const LAVAS = 5;

const clamp = (value, low, high) => Math.max(low, Math.min(high, Math.round(value)));
const pack = ([hue, saturation, light]) => (clamp(hue, 0, 63) << 10) | (clamp(saturation, 0, 7) << 7) | clamp(light, 3, 124);
const lightOf = (colour) => colour & 127;

const styleOf = (skill) => (skill === "RANGED" || skill === "FISHING" ? "ranged" : skill === "MAGIC" ? "magic" : "melee");

function trimColour(style, tier, light, mean) {
  const by = light - mean;
  if (tier === 1) return [BRASS[0], BRASS[1], BRASS[2] + by * 0.5];
  if (tier === 2) return [style.trim[0], style.trim[1], style.trim[2] + by * 0.5];
  const [hue, saturation, glow] = style.glow[tier - 3];
  return [hue + (tier === 5 && style === STYLES.melee && by > 0 ? 1 : 0), saturation, glow + by * 0.5];
}

function bodyColour(style, tier, light, mean) {
  const [hue, saturation, share] = style.body;
  const dark = DARK[tier - 3];
  return [hue, saturation, Math.max(7, clamp(mean * share + 4, 15, 42) * dark + (light - mean) * 0.7 * dark)];
}

/**
 * The recolour of `look` ({ body, trim, keep: [[model colour, shown colour]], bodyLight, trimLight }).
 * The client applies the pairs one after another, so no new colour may be a later pair's old one.
 */
function recolour(look, style, tier) {
  const palette = STYLES[style];
  const pairs = [
    ...look.trim.map(([from, shown]) => [from, pack(trimColour(palette, tier, lightOf(shown), look.trimLight))]),
    ...look.body.map(([from, shown]) => [from, tier < 3 ? shown : pack(bodyColour(palette, tier, lightOf(shown), look.bodyLight))]),
    ...look.keep,
  ];
  const taken = new Set([...pairs.map(([from]) => from), ...PLAYER_COLOURS]);
  const free = (colour) => {
    for (let step = 0; step < 128; step++) for (const near of [colour + step, colour - step]) if (near >> 7 === colour >> 7 && !taken.has(near)) return near;
    return colour;
  };
  const changed = pairs.filter(([from, to]) => from !== to).map(([from, to]) => [from, free(to)]);
  return { recolorFrom: changed.map(([from]) => from), recolorTo: changed.map(([, to]) => to) };
}

/** What a forged item's definition changes to look its tier: colours, and models where it has its own. */
function lookOf(item, tier) {
  const look = LOOKS[item.id];
  if (!look) return {};
  const own = { ...look.models, ...(tier >= BURNING_FROM ? look.burning : {}) };
  const lava = item.id === FIRE_CAPE ? { retextureFrom: [LAVA_TEXTURE], retextureTo: [FIRST_FORGED_LAVA + Math.min(tier, LAVAS) - 1] } : {};
  return { ...recolour(look, styleOf(item.skill), tier), ...lava, ...Object.fromEntries(Object.entries(own).map(([field, [id]]) => [field, id])) };
}

/** Every model of our own, as a "custom-models" row. */
function modelRows() {
  const files = Object.values(LOOKS).flatMap((look) => [look.models, look.burning]).flatMap((models) => Object.values(models ?? {}));
  return [{ models: Object.fromEntries(files) }];
}

module.exports = { LOOKS, PLAYER_COLOURS, styleOf, recolour, lookOf, modelRows };
