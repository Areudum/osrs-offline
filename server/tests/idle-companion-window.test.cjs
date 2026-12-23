// Run after `yarn build`: node --test tests/idle-squad-window.test.cjs
// The Squad's window (plugins/squad/squad/Window.Squad.js) on a phone and a desktop: every view fits,
// nothing overlaps or is cut that shouldn't be, the clicks do what they say, no damage percentages.
const assert = require("node:assert/strict");
const { before, after, test } = require("node:test");
const at = require("./helpers/idle-companion.cjs");
const { width: textWidth } = require("../plugins/interface/textFit");

const { player, beat, medal, companion, bank, banked, BOSS } = at;
const KEYS = ["brannock", "merewen", "tazhir"];
const SIZES = [{ width: 440, height: 334 }, { width: 440, height: 780 }, { width: 512, height: 334 }, { width: 720, height: 600 }];
let core;
let Roster;
let W;
before(async () => {
  await at.start();
  ({ core, Roster } = at);
  W = at.Window._test;
});
after(at.stop);

/** A player whose window is open, its packets counted. */
function opened(t, setup) {
  const p = player(t);
  setup?.(p);
  const sent = { places: 0, texts: new Map(), hidden: new Map() };
  const sender = p.getPacketSender();
  sender.sendString = (words, id) => { sent.texts.set(id & 0xffff, words); return sender; };
  sender.sendInterfaceDisplayState = (id, hidden) => { sent.hidden.set(id & 0xffff, hidden); return sender; };
  sender.sendInterfaceColour = () => sender;
  sender.sendItemOnInterface = () => sender;
  sender.sendSubInterface = () => sender;
  at.Window.open({ player: p });
  p.sent = sent;
  return p;
}
const kindOf = (component) => {
  for (const [where, kinds] of Object.entries(W.starts)) for (const [kind, start] of Object.entries(kinds)) if (component >= start && component < start + W.POOLS[where][kind]) return { where, kind };
  return null;
};
/** The click area under a caption or a line with these words. */
function find(p, words) {
  const out = W.sceneOf(p);
  const said = [...out.texts].filter(([id]) => out.shown.has(id) && kindOf(id)).map(([id, line]) => [id, String(line).replace(/<[^>]*>/g, "")]);
  const [component] = said.find(([, line]) => line === words) ?? said.find(([, line]) => line.includes(words)) ?? [];
  assert.ok(component, `"${words}" is there: ${[...out.texts.values()].join(" | ")}`);
  const [x, y] = out.places.get(component);
  const { where } = kindOf(component);
  const hit = [...out.hits.keys()].find((id) => { const [hx, hy, hw, hh] = out.places.get(id); return kindOf(id).where === where && x >= hx - 1 && y >= hy - 1 && x < hx + hw && y < hy + hh; });
  return hit ?? null;
}
const click = (p, words) => { const hit = find(p, words); assert.ok(hit, `"${words}" can be tapped`); W.click({ player: p, buttonId: W.uid(hit) }); };
const go = (p, view) => { W.show(p, view); at.Window.refresh(p); };
const words = (p) => [...W.sceneOf(p).texts].filter(([id]) => kindOf(id)).map(([, said]) => String(said).replace(/<br>/g, " ").replace(/<[^>]*>/g, "")).join("\n");

/** Everything in its parent, no two texts, icons or click areas over each other, and room in the pools. */
function tidy(p, view, size) {
  const name = `${view} at ${size.width}x${size.height}`;
  const out = W.sceneOf(p, size);
  const [, , viewWidth, viewHeight] = out.places.get(W.C.VIEW);
  const content = Number(out.texts.get(W.C.CONTENT_HEIGHT)) || viewHeight;
  const used = {};
  const solid = { fixed: [], view: [] };
  const hits = { fixed: [], view: [] };
  for (const component of out.shown) {
    const kind = kindOf(component);
    if (!kind) continue;
    used[`${kind.where} ${kind.kind}`] = (used[`${kind.where} ${kind.kind}`] ?? 0) + 1;
    const [x, y, width, height] = out.places.get(component);
    const [right, bottom] = kind.where === "view" ? [viewWidth, content] : [size.width, size.height];
    assert.ok(x >= 0 && y >= 0 && x + width <= right && y + height <= bottom + 1, `${name}: ${component} ${kind.kind} ${[x, y, width, height]} in ${right}x${bottom}`);
    if (["small", "right", "bold", "centre", "caption"].includes(kind.kind)) {
      const said = String(out.texts.get(component) ?? "");
      if (!said.replace(/<[^>]*>/g, "").trim()) continue;
      const lines = said.split("<br>");
      const font = ["bold", "caption"].includes(kind.kind) ? 495 : 494;
      for (const line of lines) assert.ok(textWidth(line, font) <= width + 1, `${name}: "${line}" fits`);
      assert.ok(lines.length * 14 <= height + 6, `${name}: ${lines.length} lines in ${height}: ${said}`);
      if (/\.\.\.$/.test(said.replace(/<[^>]*>/g, ""))) used.cut = [...(used.cut ?? []), said];
      solid[kind.where].push([component, x, y, width, height, said]);
    } else if (kind.kind === "icon") solid[kind.where].push([component, x, y, width, height, "icon"]);
    else if (["hit", "go"].includes(kind.kind)) hits[kind.where].push([component, x, y, width, height, "click"]);
  }
  for (const list of [solid.fixed, solid.view, hits.fixed, hits.view]) {
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const [, ax, ay, aw, ah, aWords] = list[a];
      const [, bx, by, bw, bh, bWords] = list[b];
      assert.ok(ax + aw <= bx || bx + bw <= ax || ay + ah <= by || by + bh <= ay, `${name}: "${aWords}" ${list[a].slice(1, 5)} over "${bWords}" ${list[b].slice(1, 5)}`);
    }
  }
  for (const [pool, count] of Object.entries(used)) {
    if (pool === "cut") continue;
    const [where, kind] = pool.split(" ");
    assert.ok(count < W.POOLS[where][kind], `${name}: the ${pool} pool is used up`);
  }
  assert.ok(!/%/.test([...out.texts].filter(([id]) => kindOf(id)).map(([, said]) => said).join(" ").replace(/Sunder[^.]*\d+%[^.]*\.|Sunder: 10% less Defence|Pierce, 5% of|Hex, 7% harder|Hex 15%|Sunder 20%/g, "")), `${name}: no percentages`);
  return used.cut ?? [];
}

const full = (p) => {
  beat(p, BOSS, "Nex", "Theatre of Blood", "Vorkath", "Zulrah");
  medal(p, BOSS, "silver");
  medal(p, "Vorkath", "gold");
  bank(p, 2434, 2000);
  bank(p, 385, 5000);
  for (const id of [4151, 12954, 10828, 6585, 10551, 4087, 1277, 1171, 4587, 1127, 1079, 11235, 2503, 2497]) bank(p, id);
  KEYS.forEach((key, index) => companion(p, key, [99, 90, 90][index], at.MELEE, { beside: index < 2, pack: [1277, 4587] }));
};

test("every view fits every size, at the start and at the end", (t) => {
  const cases = {
    "nobody yet": [() => {}, { name: "home" }],
    "one waiting": [(p) => beat(p, BOSS), { name: "home" }],
    "who joins": [(p) => beat(p, BOSS), { name: "recruit" }],
    "one, without gear": [(p) => { beat(p, BOSS); companion(p, KEYS[0], 1, {}); }, { name: "home" }],
    "its gear": [(p) => { beat(p, BOSS); companion(p, KEYS[0], 1, {}); }, { name: "gear", key: KEYS[0] }],
    "all three": [full, { name: "home" }],
    "one on a trip": [(p) => { full(p); assert.equal(at.Trips.send(p, Roster.membersOf(p)[2], BOSS), null); }, { name: "home" }],
    "gear on a trip": [(p) => { full(p); at.Trips.send(p, Roster.membersOf(p)[2], BOSS); }, { name: "gear", key: KEYS[2] }],
    gear: [full, { name: "gear", key: KEYS[0] }],
    levels: [full, { name: "levels" }],
    bosses: [full, { name: "boss" }],
    trip: [full, { name: "trip", key: KEYS[0] }],
    raid: [full, { name: "raid" }],
    slot: [full, { name: "slot", key: KEYS[0], slot: 3, title: "Weapon" }],
    pack: [full, { name: "slot", key: KEYS[0], slot: null, title: "Backpack" }],
  };
  const cut = new Set();
  for (const [name, [setup, view]] of Object.entries(cases)) {
    const p = opened(t, setup);
    for (const size of SIZES) {
      W.show(p, { ...view });
      for (const line of tidy(p, name, size)) cut.add(`${name} at ${size.width}: ${line}`);
    }
  }
  assert.deepEqual([...cut], [], "nothing is cut short");
});

test("joining, gear and the switch, tap by tap", (t) => {
  const p = opened(t, (one) => { beat(one, BOSS); bank(one, 4151); bank(one, 12954); });
  assert.match(words(p), /Someone wants to join you/);
  click(p, "Choose");
  click(p, "Tazhir");
  click(p, "Welcome");
  const [member] = Roster.membersOf(p);
  assert.equal(member.name, "Tazhir");
  assert.match(words(p), /Tazhir, level 1/);
  click(p, "Best from bank");
  assert.equal(member.worn[core.Equipment.WEAPON_SLOT].id, 4151);
  assert.match(words(p), /You two: [\d.]+ an hour \(alone [\d.]+\)/);
  assert.match(words(p), /Level 20: Looter/);
  click(p, "All to bank");
  assert.equal(banked(p, 4151), 1);
  click(p, "Copy my gear");
  assert.match(words(p), /Missing:/);
  assert.ok(p.said.some((line) => /Not in your bank for Tazhir: .*fury/.test(line)));
  click(p, "Back");
  assert.match(words(p), /Fights beside you/);
  click(p, "Rest");
  assert.equal(member.beside, false);
  click(p, "On");
  assert.equal(Roster.stateOf(p).alone, false);
  click(p, "Off");
  assert.equal(Roster.stateOf(p).alone, true);
});

test("a trip is sent and called home; closed bosses say why", (t) => {
  const p = opened(t, full);
  go(p, { name: "trip", key: KEYS[2] });
  assert.match(words(p), /Needs a silver medal\./);
  assert.match(words(p), /Beat it yourself first\./);
  assert.equal(find(p, "Zulrah"), null, "no tapping a closed one");
  click(p, BOSS);
  assert.match(words(p), /General Graardor: [\d.]+ an hour\. Your bank has enough for 24 hours\./);
  click(p, "Send");
  const member = Roster.memberOf(p, KEYS[2]);
  assert.equal(member.trip.boss, BOSS);
  assert.match(words(p), /At General Graardor: 0 kills, back in 24h 0m/);
  click(p, "Recall");
  assert.equal(member.trip, null);
});

test("a name is asked for and changed", (t) => {
  const p = opened(t, full);
  go(p, { name: "gear", key: KEYS[0] });
  let asked = null;
  p.getPacketSender().sendEnterInputPrompt = (line) => { asked = line; };
  click(p, "Rename");
  assert.match(asked, /new name for Brannock/);
  p.getEnteredSyntaxAction().execute("Bob");
  assert.equal(Roster.memberOf(p, KEYS[0]).name, "Bob");
});

test("the raid is paid from the window", (t) => {
  const p = opened(t, full);
  go(p, { name: "raid" });
  click(p, "Theatre of Blood");
  click(p, "Raid");
  assert.equal(Roster.stateOf(p).raid.count, 1);
});
