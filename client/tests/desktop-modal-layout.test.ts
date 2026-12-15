import assert from "node:assert/strict";

import { setCustomInterface } from "../common/gamemode/GamemodeContentStore";
import {
    DESKTOP_COMPONENTS,
    adjustDesktopWidget,
    isDesktopModalFilled,
    updateDesktopModalFill,
} from "../game/widgets/DesktopModalLayout";

// A custom window that asks to fill the resizable desktop frame (desktopFill: the Boss log).
const GROUP = 30214;
setCustomInterface({ groupId: GROUP, widgets: [{ uid: GROUP << 16, parentUid: -1 }], desktopFill: { maxWidth: 800, maxHeight: 720 } });

const parents = new Map<number, { group: number }>();
const invalidated: number[] = [];
const manager = {
    rootInterface: 161,
    interfaceParents: parents,
    getWidgetByUid: (uid: number) => ({ uid }),
    invalidateWidget: (widget: any) => invalidated.push(widget.uid),
};
const node = (uid: number) => ({ uid, x: 9, y: 9, width: 512, height: 334 }) as any;

// Nothing open: the frame is the cache's.
assert.equal(updateDesktopModalFill(manager), false);
const untouched = node(DESKTOP_COMPONENTS.mainModal);
adjustDesktopWidget(untouched, 694, 600);
assert.deepEqual([untouched.x, untouched.y, untouched.width, untouched.height], [9, 9, 512, 334]);

// Opened: the host takes the frame's height, the modal grows into it, the chat steps away.
parents.set(DESKTOP_COMPONENTS.mainModal, { group: GROUP });
assert.equal(updateDesktopModalFill(manager), true);
assert.equal(isDesktopModalFilled(), true);
assert.deepEqual(invalidated.sort(), Object.values(DESKTOP_COMPONENTS).sort(), "the panes are laid out again");
assert.equal(updateDesktopModalFill(manager), false, "once per change");
const host = node(DESKTOP_COMPONENTS.host);
adjustDesktopWidget(host, 943, 600);
assert.deepEqual([host.y, host.height], [0, 600]);
const modal = node(DESKTOP_COMPONENTS.mainModal);
adjustDesktopWidget(modal, 694, 600);
assert.equal(modal.width, 686, "as wide as the host allows, up to the window's most");
assert.deepEqual([modal.y, modal.height], [4, 592], "the frame's height less its edges");
const big = node(DESKTOP_COMPONENTS.mainModal);
adjustDesktopWidget(big, 1400, 1000);
assert.deepEqual([big.width, big.height], [800, 720], "never past the window's most");
assert.equal(big.x, 300);
const chat = node(DESKTOP_COMPONENTS.chat);
adjustDesktopWidget(chat, 519, 600);
assert.ok(chat.y >= 600, "the chat is below the frame");
// A small frame keeps at least the cache's size.
const small = node(DESKTOP_COMPONENTS.mainModal);
adjustDesktopWidget(small, 520, 340);
assert.deepEqual([small.width, small.height], [512, 334]);

// Closed: everything goes back.
parents.clear();
assert.equal(updateDesktopModalFill(manager), true);
assert.equal(isDesktopModalFilled(), false);
const after = node(DESKTOP_COMPONENTS.mainModal);
adjustDesktopWidget(after, 694, 600);
assert.deepEqual([after.width, after.height], [512, 334]);
console.log("desktop-modal-layout.test.ts: all tests passed");
