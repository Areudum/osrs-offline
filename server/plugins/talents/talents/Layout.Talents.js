/**
 * The talents widget group (custom), laid out like the August private server's talent window:
 * a tab per tree, a title bar with the points spent, the tree's tiers as headed rows of talent
 * cards (green maxed, brown open, red locked), and a details bar with Add point and Reset tree.
 * The window itself is the shared card window (interface/cardWindow.js).
 */
const { createCardWindow, sendRows: sendCardRows, COMPONENT, SLOTS, COLOR, MAIN_MODAL_UID } = require("../../interface/cardWindow");

const GROUP_ID = 30041;
const uid = (component) => (GROUP_ID << 16) | component;
const buildInterface = (tabLabels) => createCardWindow(GROUP_ID, tabLabels, ["Add point", "Reset tree"]).definition;
const sendRows = (player, rows) => sendCardRows(GROUP_ID, player, rows);

module.exports = { GROUP_ID, MAIN_MODAL_UID, COMPONENT, SLOTS, TAB_COUNT: 3, COLOR, uid, buildInterface, sendRows };
