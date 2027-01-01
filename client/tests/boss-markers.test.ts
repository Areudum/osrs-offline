import assert from "node:assert/strict";
import { GameState } from "../runelite/api/GameState";
import { GameStateChanged, PluginMessage } from "../runelite/api/events";
import { ConfigManager } from "../runelite/client/config/ConfigManager";
import { CLIENT_TOKEN, PluginInjector } from "../runelite/client/plugins/PluginInjector";
import { BossMarkersPlugin } from "../game/plugins/bossmarkers/BossMarkersPlugin";
import { TileHighlightManager } from "../game/highlights/TileHighlightManager";

const tiles = new TileHighlightManager();
const plugin = new PluginInjector(new ConfigManager(undefined))
    .provide(CLIENT_TOKEN, { tileHighlightManager: tiles })
    .runWith(() => new BossMarkersPlugin());
const send = (data: object, channel = "boss-markers") => plugin.onPluginMessage(new PluginMessage(channel, data));
const drawn = () => Object.fromEntries(tiles.getRenderEntries().map((e) => [`${e.x},${e.y},${e.plane}`, e.colorRgb.toString(16)]));
const [GREEN, BLUE, RED] = ["3ddc5a", "3fa9ff", "ff3326"];

send({ fixed: { stand: [[3200, 3200, 0], [3201, 3200, 0]], next: [[3205, 3200, 0]], avoid: [[3210, 3200, 0]] } });
assert.deepEqual(drawn(), { "3200,3200,0": GREEN, "3201,3200,0": GREEN, "3205,3200,0": BLUE, "3210,3200,0": RED });

// An attack about to land covers the fixed tile under it, then goes after its ticks.
send({ show: [{ id: 1, kind: "danger", ticks: 2, tiles: [[3200, 3200, 0], [3200, 3201, 0]] }] });
assert.equal(drawn()["3200,3200,0"], RED);
assert.equal(drawn()["3200,3201,0"], RED);
for (let i = 0; i < 2; i++) plugin.onGameTick();
assert.equal(drawn()["3200,3201,0"], RED, "still there on the tick it lands");
plugin.onGameTick();
assert.equal(drawn()["3200,3201,0"], undefined);
assert.equal(drawn()["3200,3200,0"], GREEN, "the fixed tile is back");

// Cleared early, junk ignored, other channels ignored.
send({ show: [{ id: 2, kind: "safe", ticks: 50, tiles: [[3220, 3220, 1]] }, { id: 3, kind: "odd", ticks: 5, tiles: [[1, 1, 0]] }, { id: 4, kind: "go", ticks: 5, tiles: ["x", [1.5, 2, 0]] }] });
assert.equal(drawn()["3220,3220,1"], GREEN);
assert.equal(drawn()["1,1,0"], undefined);
send({ clear: [2] });
assert.equal(drawn()["3220,3220,1"], undefined);
send({ fixed: { stand: [] } }, "other");
assert.equal(Object.keys(drawn()).length, 4);

plugin.onGameStateChanged(new GameStateChanged(GameState.LOADING));
assert.equal(Object.keys(drawn()).length, 4, "a map load keeps them");
plugin.onGameStateChanged(new GameStateChanged(GameState.LOGIN_SCREEN));
assert.equal(Object.keys(drawn()).length, 0);
console.log("boss-markers ok");
