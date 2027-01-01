"use strict";
/**
 * The gear guide's web page (gear/ on the Idle World site): boss sets and gear by level, without a
 * save. Everything comes from data.js (window.GEAR, written by tools/gear-guide/export.cjs),
 * the same data as the window in the game. The choices of style, level and price stay in the
 * browser; the address says which page is open.
 */
(() => {
  const D = window.GEAR;
  // A full raid (entry, hard...) uses the sets of the short one.
  for (const boss of D.bosses) if (boss.setsAs) boss.sets = D.bosses.find(({ key }) => key === boss.setsAs)?.sets ?? {};
  const main = document.getElementById("main");
  const STYLE = { melee: "Melee", ranged: "Ranged", magic: "Magic" };
  const SLOTS = [["head", 2, 1], ["cape", 1, 2], ["neck", 2, 2], ["ammo", 3, 2], ["weapon", 1, 3], ["body", 2, 3], ["shield", 3, 3], ["legs", 2, 4], ["hands", 1, 5], ["feet", 2, 5], ["ring", 3, 5]];
  const saved = (() => { try { return JSON.parse(localStorage.getItem("gear-guide")) || {}; } catch { return {}; } })();
  const pick = { style: "melee", kind: "melee", task: 0, level: D.levels[2], coins: 150e6, find: "", ...saved };
  const keep = () => { try { localStorage.setItem("gear-guide", JSON.stringify({ ...pick, find: "" })); } catch { /* private browsing: not kept */ } };

  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  function coins(value) {
    const cut = (n) => n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    if (value >= 999.5e6) return `${cut(value / 1e9)}B`;
    if (value >= 999.5e3) return `${cut(value / 1e6)}M`;
    return value >= 1000 ? `${Math.round(value / 1000)}K` : String(Math.round(value));
  }
  const item = (id) => D.items[id] || { n: `Item ${id}` };
  const icon = (id) => {
    const at = D.pictures.items[id];
    const [w, h] = D.pictures.item;
    return at ? `<span class="icon" style="background-size:${(16 * w) / 2}px auto;background-position:${(-at[0] * w) / 2}px ${(-at[1] * h) / 2}px"></span>` : `<span class="icon"></span>`;
  };
  const face = (key) => {
    const at = D.pictures.bosses[key];
    return at ? `<div class="face" style="background-size:${8 * 112}px auto;background-position:${-at[0] * 112}px ${-at[1] * 112}px"></div>` : `<div class="face"></div>`;
  };
  const cost = (id) => (item(id).p ? coins(item(id).p) : "");
  /** Where to get what isn't sold, and the boss that has to be beaten before it can be worn. */
  const way = (id) => {
    const { p, f, b } = item(id);
    if (p) return b ? `<small class="lock">Beat ${esc(b)} first</small>` : "";
    return `<small${b ? ` class="lock"` : ""}>${b ? `Drops from ${esc(f || b)}: beat it first` : `Not for sale: ${esc(f || "see the Wiki")}`}</small>`;
  };

  const choices = (name, label, options, open = pick[name]) => `<div><span>${label}</span><div class="pick" role="group" aria-label="${label}">${options.map(([value, words]) => `<button data-pick="${name}" data-value="${value}" aria-pressed="${String(open) === String(value)}">${words}</button>`).join("")}</div></div>`;
  /** One item: its name, a few words on why, what stands in the way of having it, and its price. */
  const row = (id, { why = "", level = false, right = cost(id), ways = true, after = "" } = {}) => `<li id="i${id}">${icon(id)}<span class="name">${esc(item(id).n)}${why ? `<small class="why">${esc(why)}</small>` : ""}${level && item(id).q ? `<small>Needs ${esc(item(id).q)}</small>` : ""}${ways ? way(id) : ""}</span><span class="cost">${right}</span>${after}</li>`;
  const rows = (list, extra = {}) => `<ul class="gear">${list.map(({ id, why }) => row(id, { why, ...extra })).join("")}</ul>`;
  const worn = (gear) => `<div class="worn">${SLOTS.map(([slot, x, y]) => (gear[slot] ? `<button class="slot" data-show="${gear[slot]}" title="${esc(item(gear[slot]).n)}" aria-label="${esc(item(gear[slot]).n)}" style="grid-area:${y}/${x}">${icon(gear[slot])}</button>` : `<span class="slot" style="grid-area:${y}/${x}"></span>`)).join("")}</div>`;
  const than = (share) => (share > 100 ? `+${share - 100}%` : share < 100 ? `−${100 - share}%` : "same");
  const list = (gear, swaps = {}) => `<ul class="gear">${SLOTS.filter(([slot]) => gear[slot]).map(([slot]) => row(gear[slot], { after: swaps[slot] ? `<span class="swaps">${swaps[slot].map(([id, share]) => `<small><b>Or ${esc(item(id).n)}</b><i>${item(id).p ? coins(item(id).p) : "not sold"}</i><i class="${share > 100 ? "up" : ""}">${than(share)}</i></small>`).join("")}</span>` : "" })).join("")}</ul>`;
  /** Void next to a set that isn't void. */
  const voidNote = ({ void: robes }) => (robes ? `<p class="note"><b>${robes.elite ? "Elite void" : "Void"}:</b> ${robes.share > 101 ? `${robes.share - 100}% more damage here` : robes.share < 99 ? `${100 - robes.share}% less damage here` : "about the same damage here"}, but it protects you far less and leaves no room for a Slayer helmet.</p>` : "");
  const swapNote = (set) => (set.swaps ? `<p class="note">The % is how much more or less damage you do with that item in its place.</p>` : "");
  /** The dearest of a level's sets the picked price buys, or the cheapest. */
  const setFor = (sets) => sets?.findLast(({ cost: price }) => price <= pick.coins) ?? sets?.[0];
  const round = (price) => coins(price >= 1e7 && price < 1e9 ? Math.round(price / 1e6) * 1e6 : Math.round(price / 1e5) * 1e5);
  const prices = (sets, open) => (sets?.length ? choices("coins", "Price of the set", sets.map(({ cost: price }) => [price, price ? round(price) : "Free"]), open?.cost) : "");

  function bossesPage() {
    const wanted = pick.find.trim().toLowerCase();
    const found = D.bosses.filter(({ name }) => name.toLowerCase().includes(wanted));
    const tiers = D.tiers.map((title, tier) => [title, found.filter((boss) => boss.tier === tier)]).filter(([, bosses]) => bosses.length);
    return `<p class="intro">Pick a boss for its best gear, inventory and tips.</p><input class="search" type="search" placeholder="Find a boss" aria-label="Find a boss" value="${esc(pick.find)}">
      ${tiers.map(([title, bosses]) => `<h2>${title}</h2><div class="bosses">${bosses.map((boss) => `<a class="boss" href="#/boss/${encodeURIComponent(boss.key)}">${face(boss.key)}<b>${esc(boss.name)}</b><small>${boss.bring.map((style) => STYLE[style]).join(" + ")}</small></a>`).join("")}</div>`).join("") || `<p class="empty">No boss called "${esc(pick.find)}".</p>`}`;
  }

  /** Game ticks as minutes and seconds. */
  const clock = (ticks) => { const seconds = Math.round(ticks * 0.6); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };

  function bossPage(key) {
    const boss = D.bosses.find((entry) => entry.key === key);
    if (!boss) return `<p class="empty">That boss isn't in the guide.</p>`;
    const styles = Object.keys(boss.sets);
    // Opens on the fastest style; the one picked stays until another boss.
    const speed = (name) => setFor(boss.sets[name][pick.level])?.ticks ?? Infinity;
    const fastest = boss.run || boss.byHand ? null : [...styles].sort((a, b) => speed(a) - speed(b))[0];
    if (pick.bossOf !== key) { pick.bossOf = key; pick.bossStyle = null; }
    const style = styles.includes(pick.bossStyle) ? pick.bossStyle : fastest ?? boss.bring.find((name) => boss.sets[name]);
    const sets = boss.sets[style]?.[pick.level];
    const set = setFor(sets);
    const notes = boss.notes || {};
    const bag = notes.bags?.[set?.bag ?? 1];
    const brought = (notes.bring || []).filter(({ id }) => !bag || !bag.some(([packed]) => packed === id));
    return `<a class="back" href="#/bosses">‹ All bosses</a>
      <div class="hero">${face(key)}<div><h2>${esc(boss.name)}</h2><p>${esc(boss.needs || "")}</p><div>${(notes.prayers || []).map((name) => `<span class="tag">${esc(name)}</span>`).join("")}</div></div></div>
      ${styles.length ? `<div class="picks">${styles.length > 1 ? choices("bossStyle", "Style", styles.map((name) => [name, STYLE[name] + (name === fastest ? " · fastest" : "")]), style) : ""}${choices("level", "Your combat level in that style", D.levels.map((level) => [level, level]))}${prices(sets, set)}</div>` : ""}
      <div class="two"><section class="card">${set ? `
        <div class="facts">${boss.byHand ? `<div><b>By hand</b><span>can't be idled</span></div>` : `<div><b>${set.kph}</b><span>${boss.run ? "runs" : "kills"} an hour when idling</span></div><div><b>${clock(set.ticks)}</b><span>${boss.run ? "fighting in one run" : "one fight"}</span></div>`}<div><b>${set.cost ? coins(set.cost) : "Free"}</b><span>${set.cost ? "for the whole set" : "nothing to buy"}</span></div></div>
        ${set.rooms && !boss.byHand ? `<p class="note"><b>${set.rooms.length ? `Use ${STYLE[style].toLowerCase()} for:` : "Another style is faster in every room."}</b> ${esc(set.rooms.join(", "))}</p>` : ""}
        ${worn(set.gear)}${list(set.gear, set.swaps)}${swapNote(set)}${voidNote(set)}
        ${set.switches ? `<h3 style="margin-top:14px">Switch weapon for</h3>${rows(set.switches.map(({ id, for: enemy, share }) => ({ id, why: `${enemy}: ${enemy.includes(",") ? "up to " : ""}${(share / 100).toFixed(1)}× as fast` })))}` : ""}
        ${set.others.some(({ id }) => !set.switches?.some((entry) => entry.id === id)) ? `<h3 style="margin-top:14px">Weapons you can use instead</h3>${rows(set.others.filter(({ id }) => !set.switches?.some((entry) => entry.id === id)).map(({ id, share }) => ({ id, why: `${share}% as fast` })))}` : ""}` : !styles.length ? `<p class="intro">You fight this one with gear you make inside. Your own gear stays outside.</p>` : `<p class="empty">Nothing at level ${pick.level} can beat it with ${STYLE[style]}.</p>`}</section>
      <div>${notes.tips?.length ? `<section class="card"><h3>How to</h3><ul class="tips">${notes.tips.map((tip) => `<li>${esc(tip)}</li>`).join("")}</ul>${notes.prayerNote ? `<p class="note">${esc(notes.prayerNote)}</p>` : ""}${notes.avoid ? `<p class="note"><b>Avoid:</b> ${esc(notes.avoid)}</p>` : ""}${notes.idle ? `<p class="note"><b>Idling:</b> ${esc(notes.idle)}</p>` : ""}</section>` : ""}
        ${bag ? `<section class="card"><h3>Inventory</h3><div class="bag">${bag.flatMap(([id, amount, stack]) => Array.from({ length: stack ? 1 : amount }, () => `<span title="${esc(item(id).n)}">${icon(id)}${stack && amount > 1 ? `<span class="count">${coins(amount)}</span>` : ""}</span>`)).join("")}</div><p class="packed">${bag.map(([id, amount, stack]) => `<b>${stack ? coins(amount) : amount}×</b> ${esc(item(id).n)}`).join(", ")}</p></section>` : ""}
        ${brought.length ? `<section class="card"><h3>${styles.length ? "Also bring" : "Also make"}</h3>${rows(brought, styles.length ? {} : { ways: false, right: "" })}</section>` : ""}
        ${notes.specials?.length ? `<section class="card"><h3>Special attack weapons</h3>${rows(notes.specials)}</section>` : ""}</div></div>
      <p class="note">Worked out with this game's own fights and prices, without your perks or potions.</p>`;
  }

  const card = (title, body) => `<section class="card"><h3>${title}</h3>${body}</section>`;
  const OUTFITS = { tank: "Tank", prayer: "Prayer" };
  const setCost = (gear) => Object.values(gear).reduce((sum, id) => sum + (item(id).p || 0), 0);

  function gearPage() {
    const kind = OUTFITS[pick.kind] || STYLE[pick.kind] ? pick.kind : "melee";
    pick.kind = kind;
    const kinds = choices("kind", "For", Object.entries({ ...STYLE, ...OUTFITS }));
    if (OUTFITS[kind]) {
      const words = { tank: "Armour that keeps you alive the longest. It hits less hard.", prayer: "Armour that makes your prayers last longer." };
      return `<p class="intro">${words[kind]}</p><div class="picks">${kinds}</div>
        <div class="two">${D.more[kind].map((gear, index) => card(`${["Cheap", "Best"][index]}: ${coins(setCost(gear))}`, worn(gear) + list(gear))).join("")}</div>`;
    }
    const { sets, weapons } = D.general[kind][pick.level];
    const set = setFor(sets);
    return `<p class="intro">The best all-round gear for your level. Pick what you can spend. For one boss, look under Bosses.</p>
      <div class="picks">${kinds}${choices("level", `Your ${STYLE[kind]} level`, D.levels.map((level) => [level, level]))}${prices(sets, set)}</div>
      <div class="two"><section class="card"><div class="facts two-facts"><div><b>${set.cost ? coins(set.cost) : "Free"}</b><span>${set.cost ? "for the whole set" : "nothing to buy"}</span></div><div><b>${set.share}%</b><span>of the best damage at this level</span></div></div>${worn(set.gear)}${list(set.gear, set.swaps)}${swapNote(set)}${voidNote(set)}</section>
      <div>${set.others.length ? card("Weapons you can use instead", rows(set.others.map(({ id, share }) => ({ id, why: `${share}% of the damage` })))) : ""}${weapons.length ? card("Better against some monsters", rows(weapons)) : ""}</div></div>`;
  }

  function upgradesPage() {
    const { from, steps } = D.upgrades[pick.style][pick.level];
    const start = D.general[pick.style][pick.level].sets[0];
    const last = steps.length ? steps[steps.length - 1].share : from;
    return `<p class="intro">Start with the cheap set and buy the next item on the list. The order gives you <b>the most extra damage for your coins</b>.</p>
      <div class="picks">${choices("style", "Style", Object.entries(STYLE))}${choices("level", `Your ${STYLE[pick.style]} level`, D.levels.map((level) => [level, level]))}</div>
      <div class="two"><section class="card"><h3>Start with this: ${coins(start.cost)}</h3><div class="start">${SLOTS.filter(([slot]) => start.gear[slot]).map(([slot]) => `<span class="slot" title="${esc(item(start.gear[slot]).n)}">${icon(start.gear[slot])}</span>`).join("")}</div>
        <div class="meter"><i style="width:${from}%"></i></div><p class="note">${from}% of the best damage at level ${pick.level}. <a class="back" style="min-height:0" href="#/gear" data-set>See this set</a></p></section>
      <section class="card"><h3>Then buy, in this order</h3>${steps.length ? `<ol class="steps">${steps.map(({ gear, replaces, gain }, index) => {
        const ids = Object.values(gear);
        const price = ids.reduce((sum, id) => sum + (item(id).p || 0), 0);
        return `<li><span class="at">${index + 1}</span>${icon(gear.weapon || ids[0])}<span class="name">${ids.map((id) => esc(item(id).n)).join(" + ")}${replaces.length ? `<small>Instead of ${replaces.map((id) => esc(item(id).n)).join(", ")}</small>` : ""}${way(gear.weapon || ids[0])}</span><span class="cost"><span class="gain">+${gain}% damage</span>${price ? coins(price) : ""}</span></li>`;
      }).join("")}</ol><p class="note">After the last step you do ${last}% of the best damage at level ${pick.level}.</p>` : `<p class="note">The cheap set is already close to the best at level ${pick.level}. Train further before you spend more.</p>`}</section></div>`;
  }

  function slayerPage() {
    const kinds = D.more.slayer;
    const open = kinds[pick.task] ?? kinds[0];
    pick.task = kinds.indexOf(open);
    return `<p class="intro">Wear your normal gear with a Slayer helmet. These items are better for one kind of task.</p>
      <div class="picks">${choices("task", "Your task", kinds.map(({ kind }, index) => [index, kind]))}</div>
      <section class="card"><h3>${esc(open.kind)}</h3><p class="intro" style="margin:6px 0 14px">${esc(open.note)}</p>${open.groups.map(({ title, items }) => `<div class="group"><h3>${esc(title)}</h3>${rows(items, { level: true })}</div>`).join("")}</section>`;
  }

  const specialsPage = () => `<p class="intro">Weapons you switch to for one strong special attack, cheapest first. They only help <b>when you fight yourself</b>: idle fights don't use them.</p>
      <div class="two">${D.more.specials.map(({ title, items }) => card(esc(title), rows(items, { level: true }))).join("")}</div>`;

  const PAGES = { bosses: bossesPage, gear: gearPage, upgrades: upgradesPage, slayer: slayerPage, specials: specialsPage };
  function draw({ top = false } = {}) {
    const [, page = "bosses", key] = location.hash.split("/");
    const body = page === "boss" ? bossPage(decodeURIComponent(key || "")) : (PAGES[page] || bossesPage)();
    main.innerHTML = body + (body.includes('class="lock"') ? `<p class="note"><b>"Beat … first"</b>: this game lets you wear a boss's item after you kill that boss once.</p>` : "");
    for (const link of document.querySelectorAll("nav a")) link.toggleAttribute("aria-current", link.hash === `#/${PAGES[page] ? page : "bosses"}`);
    if (top) scrollTo(0, 0);
  }

  main.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pick]");
    if (button) {
      pick[button.dataset.pick] = /^(level|coins|task)$/.test(button.dataset.pick) ? Number(button.dataset.value) : button.dataset.value;
      keep(); draw();
      main.querySelector(`[data-pick="${button.dataset.pick}"][data-value="${button.dataset.value}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (event.target.closest("[data-set]")) { pick.kind = pick.style; pick.coins = 0; keep(); }
    const slot = event.target.closest("[data-show]");
    if (slot) document.getElementById(`i${slot.dataset.show}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  main.addEventListener("input", (event) => {
    if (!event.target.matches(".search")) return;
    pick.find = event.target.value;
    const at = event.target.selectionStart;
    draw();
    const box = main.querySelector(".search");
    box.focus(); box.setSelectionRange(at, at);
  });
  addEventListener("hashchange", () => draw({ top: true }));
  draw();
})();
