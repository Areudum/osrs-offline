"use strict";

/**
 * The yard's own scenery as the game sees it: a model, a loc and, for what moves, an animation each
 * (data/scenery.json and data/motions.json, built by `yarn workshop scenery` from
 * tools/workshop/scenery; don't edit them by hand).
 */
const { pieces: PIECES, models: MODELS } = require("./data/scenery.json");
const MOTIONS = require("./data/motions.json");

const SOURCE = "caravanyard";

const modelRows = () => [{ models: Object.fromEntries([...Object.values(PIECES), ...Object.values(MODELS)].map(({ model, file }) => [model, file])) }];

/** Registered before the item loader and the animation loader read their sources (plugins load in path order). */
function registerSources(api) {
  api.registerDefinitionSource("custom-models", { name: SOURCE, load: modelRows });
  api.registerDefinitionSource("custom-animations", { name: SOURCE, load: () => MOTIONS });
}

const locRows = () => Object.values(PIECES).map(({ id, fields }) => ({ kind: "loc", id, baseId: null, fields }));

/** The definitions, scenery and people together: one source is one set of rows. */
function define(core, people) {
  core.CacheDefinitions.registerCustomDefinitions([...locRows(), ...people], SOURCE);
  for (const { id } of Object.values(PIECES)) core.ObjectDefinition.invalidateCache(id);
}

module.exports = { PIECES, MODELS, MOTIONS, SOURCE, modelRows, locRows, registerSources, define };
