import assert from "node:assert/strict";

import { setCustomInterface } from "../common/gamemode/GamemodeContentStore";
import { LANDSCAPE_LEFT_RESERVE, adjustMobileHudWidget } from "../game/widgets/MobileHudLayout";

// A phone in landscape: the mobile gameframe (601) with the inventory open on the right. The
// cache centres the main modal (601:27) without reserving the side panel, which covered the
// window's right edge; it now sits left of the panel, and a window that lays itself out for its
// size (reportSize: the Boss log) is made narrower to clear the touch hotkey column too.
const MAIN_MODAL = (601 << 16) | 27;
const INVENTORY = (601 << 16) | 116;
/** The main modal's parent hangs right of the touch hotkey column, at x 71. */
const HOST = (601 << 16) | 26;
const SIZED = 30216, PLAIN = 30217;
setCustomInterface({ groupId: SIZED, widgets: [{ uid: SIZED << 16, parentUid: -1 }], reportSize: true });
setCustomInterface({ groupId: PLAIN, widgets: [{ uid: PLAIN << 16, parentUid: -1 }] });

const scale = 1.7;
let open = SIZED;
let inventoryOpen = true;
const widgets = new Map<number, any>([
    [INVENTORY, { uid: INVENTORY, _absX: 571 * scale, _absWidth: 190 * scale }],
    [HOST, { uid: HOST, _absX: 71 * scale }],
]);
const manager = {
    renderScaleX: scale,
    getWidgetByUid: (uid: number) => widgets.get(uid),
    getSubInterface: (uid: number) => uid === MAIN_MODAL ? { group: open } : uid === INVENTORY && inventoryOpen ? { group: 149 } : undefined,
    isEffectivelyHidden: () => false,
};
const modal = () => ({ uid: MAIN_MODAL, parentUid: HOST, x: 0, rawX: 0, y: 140, width: 512, height: 334 }) as any;

const sized = modal();
adjustMobileHudWidget(sized, 866, 503, manager);
assert.equal(sized.x, 0, "where the cache put it, right of the hotkey column");
assert.equal(71 + sized.x + sized.width, 571 - 8, "narrowed to end before the inventory");

open = PLAIN;
const plain = modal();
adjustMobileHudWidget(plain, 866, 503, manager);
assert.equal(plain.width, 512, "a window of fixed size keeps its size");
assert.equal(71 + plain.x, LANDSCAPE_LEFT_RESERVE, "shifted left as far as the hotkey column");
assert.ok(71 + plain.x + plain.width <= 571 + 1, "and so off the inventory");

// The panel closed: the window goes back where the cache put it.
inventoryOpen = false;
adjustMobileHudWidget(plain, 866, 503, manager);
assert.equal(plain.x, 0);
// Room to spare: nothing moves.
inventoryOpen = true;
widgets.get(INVENTORY)._absX = 700 * scale;
const roomy = modal();
adjustMobileHudWidget(roomy, 1000, 503, manager);
assert.deepEqual([roomy.x, roomy.width], [0, 512]);
console.log("mobile-landscape-modal.test.ts: all tests passed");
