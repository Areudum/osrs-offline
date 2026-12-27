import assert from "node:assert/strict";
import { test } from "node:test";

import { clearWorldOverlays, loadFromPayload } from "../common/gamemode/GamemodeContentStore";
import { CustomObjTypeLoader } from "../custom/items/CustomObjTypeLoader";

/** The Exchange search and the stat panels read these: a real item the world made tradeable, with its own stats. */
test("a world's item changes replace a real item's stats and tradeability, and leave with the world", (t) => {
    t.after(() => clearWorldOverlays());
    const real = { id: 33251, name: "King's barrage", isTradable: false, params: new Map<number, unknown>([[4, 130], [600, "kept"]]) };
    const base = { load: () => real, getCount: () => 40000, clearCache: () => undefined };
    const loader = new CustomObjTypeLoader(base as never);
    assert.equal(loader.load(33251).isTradable, false);

    loadFromPayload({
        gamemodeId: "server",
        datasets: [{ key: "itemChanges", rows: [{ id: 33251, isTradable: true, params: [[4, 160], [189, 122]] }, { id: "x" }] }],
    });
    const changed = loader.load(33251);
    assert.equal(changed.name, "King's barrage");
    assert.equal(changed.isTradable, true);
    assert.deepEqual([4, 189, 600].map((key) => changed.params?.get(key)), [160, 122, "kept"]);
    assert.equal(real.isTradable, false, "the cache's own item is untouched");
    assert.equal(loader.load(33251), changed);

    clearWorldOverlays();
    assert.equal(loader.load(33251).isTradable, false);
});
