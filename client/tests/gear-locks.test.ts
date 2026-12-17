import assert from "node:assert/strict";
import { GameState } from "../runelite/api/GameState";
import { GameStateChanged, PluginMessage } from "../runelite/api/events";
import { ConfigManager } from "../runelite/client/config/ConfigManager";
import { CLIENT_TOKEN, PluginInjector } from "../runelite/client/plugins/PluginInjector";
import { GearLocksPlugin } from "../game/plugins/gearlocks/GearLocksPlugin";
import { isItemLocked, lockedItemBoss, lockedItemExamine, padlockRects } from "../ui/item/lockedItems";

let redraws = 0;
const plugin = new PluginInjector(new ConfigManager(undefined))
    .provide(CLIENT_TOKEN, { widgetManager: { invalidateAll: () => { redraws++; } } })
    .runWith(() => new GearLocksPlugin());

// No message: nothing is locked, so other worlds draw nothing.
assert.equal(isItemLocked(11832), false);
assert.equal(lockedItemExamine(11832), undefined);

plugin.onPluginMessage(new PluginMessage("gear-locks", { reset: true, bosses: { "General Graardor": [11832, 11834], "Kree'arra": [11826] } }));
assert.equal(redraws, 1);
assert.equal(lockedItemBoss(11832), "General Graardor");
assert.equal(lockedItemBoss(11826), "Kree'arra");
assert.equal(lockedItemExamine(11834), "<col=ef1020>Locked: defeat General Graardor</col>");
assert.equal(isItemLocked(4151), false);

// A follow-up chunk adds; a repeat changes nothing and doesn't redraw.
plugin.onPluginMessage(new PluginMessage("gear-locks", { reset: false, bosses: { Zulrah: [12922] } }));
assert.equal(lockedItemBoss(12922), "Zulrah");
assert.equal(isItemLocked(11832), true);
plugin.onPluginMessage(new PluginMessage("gear-locks", { reset: false, bosses: { Zulrah: [12922] } }));
assert.equal(redraws, 2);

// A new sync replaces the set (an unlock drops the boss's items); junk is ignored.
plugin.onPluginMessage(new PluginMessage("gear-locks", { reset: true, bosses: { Zulrah: [12922, -1, 1.5, "x"], Bad: "nope" } }));
assert.equal(isItemLocked(11832), false);
assert.equal(isItemLocked(12922), true);
plugin.onPluginMessage(new PluginMessage("other", { reset: true, bosses: {} }));
assert.equal(isItemLocked(12922), true, "other channels are ignored");

// Logging out forgets it.
plugin.onGameStateChanged(new GameStateChanged(GameState.LOADING));
assert.equal(isItemLocked(12922), true, "a map load keeps the set");
plugin.onGameStateChanged(new GameStateChanged(GameState.LOGIN_SCREEN));
assert.equal(isItemLocked(12922), false);

// The padlock sits in the slot's top-right corner, clear of the top-left stack number, and
// scales in whole pixels.
for (const scale of [1, 2, 3]) {
    const [x, y, w, h] = [100, 50, 36 * scale, 32 * scale];
    const rects = padlockRects(x, y, w, h, scale);
    const minX = Math.min(...rects.map((r) => r.x));
    const maxX = Math.max(...rects.map((r) => r.x + r.w));
    const maxY = Math.max(...rects.map((r) => r.y + r.h));
    assert.equal(maxX, x + w);
    assert.ok(minX > x + w / 2, "right half");
    assert.ok(maxY < y + h / 2 + scale * 2, "top half");
    assert.ok(rects.every((r) => Number.isInteger(r.x) && Number.isInteger(r.y) && r.w % scale === 0 && r.h % scale === 0));
}
console.log("Gear locks: the server's locked set drives the padlock and examine line, and clears on logout");
