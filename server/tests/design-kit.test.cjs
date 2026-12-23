// The design kit (plugins/interface/designKit.js): what a kit window sends, sizes and clicks.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createKitWindow, C, fit } = require("../plugins/interface/designKit");

const GROUP = 39990;
/** A player that records what it is sent. */
function client() {
  const sent = [];
  const sender = new Proxy({}, { get: (_, name) => (...args) => { sent.push([name, ...args]); return sender; } });
  let open = -1;
  return { sent, getInterfaceId: () => open, setInterfaceId: (id) => { open = id; }, getPacketSender: () => sender };
}
const names = (sent) => sent.map(([name]) => name);

function counter(more = {}) {
  let count = 0;
  const window = createKitWindow({
    groupId: GROUP, title: "Counter",
    draw(pen, ctx) {
      pen.card({}, (c) => {
        c.heading("Count", String(count));
        c.progress(count / 10);
        c.buttons([{ words: "Add", fn: () => { count += 1; }, tone: "primary" }]);
      });
      for (let i = 0; i < (ctx.view.lines ?? 0); i++) pen.card({}, (c) => c.line(`Line ${i}`));
    },
    ...more,
  });
  return { window, player: client() };
}

test("a click changes only what it changed", () => {
  const { window, player } = counter();
  window.open(player);
  assert.ok(player.sent.some(([name, words]) => name === "sendString" && words === "Counter"));
  const add = [...window.stateOf(player).clicks].find(([component]) => component >= window.starts.view.card)[0];
  player.sent.length = 0;
  window.click({ player, buttonId: window.uid(add) });
  // The number, the bar's new part and the places: not the whole window again.
  assert.deepEqual(names(player.sent).sort(), ["sendInterfaceDisplayState", "sendString", "sendString"]);
  player.sent.length = 0;
  window.redraw(player);
  assert.equal(player.sent.length, 0);
});

test("the window ends under short content and scrolls long content", () => {
  const { window, player } = counter();
  window.open(player);
  const short = window.sceneOf(player, { width: 512, height: 758 });
  assert.ok(short.height < 220);
  assert.equal(short.contentHeight, 0);
  assert.equal(short.parts.has(C.SCROLLBAR), false);
  window.show(player, { lines: 40 });
  const long = window.sceneOf(player, { width: 512, height: 758 });
  assert.equal(long.height, 758);
  assert.ok(long.contentHeight > 758);
  assert.ok(long.parts.has(C.SCROLLBAR));
  assert.deepEqual(long.cut, []);
});

test("a size the client reports lays the window out again, and the next window starts at it", () => {
  const { window, player } = counter();
  window.open(player);
  window.resized({ player, groupId: GROUP, width: 600, height: 500 });
  assert.equal(window.sceneOf(player).width, 600);
  const other = createKitWindow({ groupId: GROUP + 1, title: "Other", desktop: { maxWidth: 560, maxHeight: 480 }, draw: (pen) => pen.empty("Nothing") });
  assert.equal(other.sceneOf(player).width, 560);
});

test("a card that is a button lies under the buttons in it, and a full pool says so", () => {
  const { window, player } = counter({
    pools: { view: { hit: 2 } },
    draw(pen) {
      pen.card({ fn: () => {} }, (c) => c.buttons([{ words: "In", fn: () => {} }, { words: "Out", fn: () => {} }]));
    },
  });
  const scene = window.sceneOf(player);
  const [card, button] = [...scene.parts].filter(([, part]) => part.where === "view" && part.kind === "hit").sort((a, b) => a[0] - b[0]);
  assert.ok(card[1].place[2] > button[1].place[2]);
  assert.equal(scene.dropped.get("view.hit"), 1);
});

test("bold text is measured too", () => {
  assert.equal(fit("General Graardor", 200, 496), "General Graardor");
  assert.match(fit("General Graardor", 60, 496), /\.\.\.$/);
});

test("a person: their looks, worn items and stance go to the client in one text, drawn only where asked for", () => {
  const draw = (pen) => pen.person({ look: [1, 45, 56, 61, 67, 70, 79, -1, 3, 2, 1, 0, 5], worn: [1163, , 6585, 4151], animation: 1658 }, 0, 0, 100, 150);
  const { window, player } = counter({ pools: { view: { person: 1 } }, draw });
  window.open(player);
  const geometry = player.sent.filter(([name, words]) => name === "sendString" && /1658/.test(words));
  assert.equal(geometry.length, 1);
  assert.match(geometry[0][1], /,1\/3\.2\.1\.0\.5\/45\.-1\.56\.61\.67\.70\.79\/1163\.-1\.6585\.4151(\.-1){10}\/1658/);
  const none = counter({ draw });
  assert.equal(none.window.sceneOf(none.player).dropped.get("view.person"), 1);
});
