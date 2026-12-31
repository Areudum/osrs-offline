"use strict";
/**
 * The gear guide's web page (gear/ on the Idle World site): boss sets and gear by level, without a
 * save. Everything comes from data.js (window.GEAR, written by tools/gear-guide/export-page.cjs),
 * the same data as the window in the game. The choices of style, level and budget stay in the
 * browser; the address says which page is open.
 */
(() => {
  const D = window.GEAR;
  const main = document.getElementById("main");
  const STYLE = { melee: "Melee", ranged: "Ranged", magic: "Magic" };
  const SLOTS = [["head", 2, 1], ["cape", 1, 2], ["neck", 2, 2], ["ammo", 3, 2], ["weapon", 1, 3], ["body", 2, 3], ["shield", 3, 3], ["legs", 2, 4], ["hands", 1, 5], ["feet", 2, 5], ["ring", 3, 5]];
  const saved = (() => { try { return JSON.parse(localStorage.getItem("gear-guide")) || {}; } catch { return {}; } })();
  const pick = { style: "melee", level: D.levels[2], budget: 1, find: "", ...saved };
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
  const about = (id) => [item(id).q, item(id).p ? null : item(id).f].filter(Boolean).join(" · ");
  const locked = (id) => (item(id).b ? `<small class="lock">Needs a ${esc(item(id).b)} kill</small>` : "");

  const choices = (name, label, options) => `<div><span>${label}</span><div class="pick" role="group" aria-label="${label}">${options.map(([value, words]) => `<button data-pick="${name}" data-value="${value}" aria-pressed="${String(pick[name]) === String(value)}">${words}</button>`).join("")}</div></div>`;
  const row = (id, extra = "", right = cost(id)) => `<li id="i${id}">${icon(id)}<span class="name">${esc(item(id).n)}<small>${esc(about(id))}</small>${locked(id)}${extra}</span><span class="cost">${right}</span></li>`;
  const worn = (gear) => `<div class="worn">${SLOTS.map(([slot, x, y]) => (gear[slot] ? `<button class="slot" data-show="${gear[slot]}" title="${esc(item(gear[slot]).n)}" aria-label="${esc(item(gear[slot]).n)}" style="grid-area:${y}/${x}">${icon(gear[slot])}</button>` : `<span class="slot" style="grid-area:${y}/${x}"></span>`)).join("")}</div>`;
  const list = (gear, extra = () => "") => `<ul class="gear">${SLOTS.filter(([slot]) => gear[slot]).map(([slot]) => row(gear[slot], extra(slot))).join("")}</ul>`;

  function bossesPage() {
    const wanted = pick.find.trim().toLowerCase();
    const found = D.bosses.filter(({ name }) => name.toLowerCase().includes(wanted));
    const tiers = D.tiers.map((title, tier) => [title, found.filter((boss) => boss.tier === tier)]).filter(([, bosses]) => bosses.length);
    return `<input class="search" type="search" placeholder="Find a boss" aria-label="Find a boss" value="${esc(pick.find)}">
      ${tiers.map(([title, bosses]) => `<h2>${title}</h2><div class="bosses">${bosses.map((boss) => `<a class="boss" href="#/boss/${encodeURIComponent(boss.key)}">${face(boss.key)}<b>${esc(boss.name)}</b><small>${boss.bring.map((style) => STYLE[style]).join(" + ")}</small></a>`).join("")}</div>`).join("") || `<p class="empty">No boss called "${esc(pick.find)}".</p>`}`;
  }

  function bossPage(key) {
    const boss = D.bosses.find((entry) => entry.key === key);
    if (!boss) return `<p class="empty">That boss isn't in the guide.</p>`;
    const styles = Object.keys(boss.sets);
    // Opens on the fastest style; the one picked stays until another boss.
    const speed = (name) => boss.sets[name][pick.level]?.[pick.budget]?.ticks ?? Infinity;
    const fastest = [...styles].sort((a, b) => speed(a) - speed(b))[0];
    if (pick.bossOf !== key) { pick.bossOf = key; pick.bossStyle = null; }
    const style = styles.includes(pick.bossStyle) ? pick.bossStyle : fastest;
    const set = boss.sets[style][pick.level]?.[pick.budget];
    const notes = boss.notes || {};
    const bag = notes.bags?.[pick.budget];
    const brought = (notes.bring || []).filter(({ id }) => !bag || !bag.some(([packed]) => packed === id));
    return `<a class="back" href="#/bosses">‹ All bosses</a>
      <div class="hero">${face(key)}<div><h2>${esc(boss.name)}</h2><p>${esc(boss.needs || "")}</p><div>${(notes.prayers || []).map((name) => `<span class="tag">${esc(name)}</span>`).join("")}</div></div></div>
      <div class="picks">${choices("bossStyle", "Style", styles.map((name) => [name, STYLE[name] + (name === fastest ? " · fastest" : "")]))}${choices("level", "Combat levels", D.levels.map((level) => [level, level]))}${budgets()}</div>
      <div class="two"><section class="card">${set ? `
        <div class="facts"><div><b>${set.kph}</b><span>idle kills an hour</span></div><div><b>${set.time}</b><span>fight</span></div><div><b>${coins(set.cost)}</b><span>total cost</span></div></div>
        ${worn(set.gear)}${list(set.gear)}
        ${set.switches ? `<h3 style="margin-top:14px">Weapon switches</h3><ul class="gear">${set.switches.map(({ id, for: enemy, share }) => row(id, `<small>For ${esc(enemy)}: ${(share / 100).toFixed(1)}× as fast</small>`)).join("")}</ul>` : ""}
        ${set.others.length ? `<h3 style="margin-top:14px">Other weapons</h3><ul class="gear">${set.others.map(({ id, share }) => row(id, `<small>${share}% of the speed</small>`)).join("")}</ul>` : ""}` : `<p class="empty">Nothing at level ${pick.level} on this budget can beat it with ${STYLE[style]}.</p>`}</section>
      <div>${notes.tips?.length ? `<section class="card"><h3>How to</h3><ul class="tips">${notes.tips.map((tip) => `<li>${esc(tip)}</li>`).join("")}</ul>${notes.prayerNote ? `<p class="note">${esc(notes.prayerNote)}</p>` : ""}${notes.avoid ? `<p class="note"><b>Avoid:</b> ${esc(notes.avoid)}</p>` : ""}${notes.idle ? `<p class="note"><b>Idling:</b> ${esc(notes.idle)}</p>` : ""}</section>` : ""}
        ${bag ? `<section class="card"><h3>Inventory</h3><div class="bag">${bag.flatMap(([id, amount, stack]) => Array.from({ length: stack ? 1 : amount }, () => `<span title="${esc(item(id).n)}">${icon(id)}${stack && amount > 1 ? `<span class="count">${coins(amount)}</span>` : ""}</span>`)).join("")}</div><ul class="gear" style="margin-top:10px">${bag.map(([id, amount, stack]) => row(id, "", `× ${stack ? coins(amount) : amount}`)).join("")}</ul></section>` : ""}
        ${brought.length ? `<section class="card"><h3>Also bring</h3><ul class="gear">${brought.map(({ id, why }) => row(id, `<small>${esc(why)}</small>`)).join("")}</ul></section>` : ""}
        ${notes.specials?.length ? `<section class="card"><h3>Special attacks</h3><ul class="gear">${notes.specials.map(({ id, why }) => row(id, `<small>${esc(why)}</small>`)).join("")}</ul></section>` : ""}</div></div>
      <p class="note">Gear is worked out with this game's own fight maths, without perks, potions or medals. Prices are this game's.</p>`;
  }

  const budgets = () => choices("budget", "Budget", D.budgets.map(({ label, coins: most }, index) => [index, `${label}${most < 1e11 ? ` · ${coins(most)}` : ""}`]));
  const card = (title, body) => `<section class="card"><h3>${title}</h3>${body}</section>`;
  const reasons = (rows) => `<ul class="gear">${rows.map(({ id, why, better }) => row(id, `<small>${esc(why)}</small>${better ? `<small>Better: ${esc(better)}</small>` : ""}`)).join("")}</ul>`;

  function gearPage() {
    const { budgets: sets, weapons } = D.general[pick.style][pick.level];
    const set = sets[pick.budget];
    return `<div class="picks">${choices("style", "Style", Object.entries(STYLE))}${choices("level", "Combat levels", D.levels.map((level) => [level, level]))}${budgets()}</div>
      <div class="two"><section class="card"><div class="facts two-facts"><div><b>${coins(set.cost)}</b><span>total cost</span></div><div><b>${set.share}%</b><span>of the best damage at ${pick.level}</span></div></div>${worn(set.gear)}${list(set.gear)}</section>
      <div>${set.others.length ? card("Other weapons on this budget", `<ul class="gear">${set.others.map(({ id, share }) => row(id, `<small>${share}% of the damage</small>`)).join("")}</ul>`) : ""}${weapons.length ? card("Better for some fights", reasons(weapons)) : ""}</div></div>
      <p class="note">Measured on two bosses and two Slayer monsters with this game's own fight maths. Prices are this game's.</p>`;
  }

  const MORE = { next: "What to buy next", slayer: "Slayer tasks", armour: "Tank and Prayer", specials: "Special attacks", skip: "Not worth it" };
  function morePage() {
    const open = MORE[pick.more] ? pick.more : "next";
    pick.more = open;
    const total = (gear) => coins(Object.values(gear).reduce((sum, id) => sum + (item(id).p || 0), 0));
    const outfit = (title, gear) => card(`${title} · ${total(gear)}`, worn(gear) + list(gear));
    const M = D.more;
    const body = {
      next: () => `<div class="picks">${choices("style", "Style", Object.entries(STYLE))}</div>${card(`${STYLE[pick.style]}, in order`, reasons(M.next[pick.style]))}`,
      slayer: () => `<div class="two">${M.slayer.map(({ kind, items }) => card(esc(kind), reasons(items))).join("")}</div>`,
      armour: () => `<div class="two">${outfit("Tank, budget", M.tank[0])}${outfit("Tank, best", M.tank[1])}${outfit("Prayer, budget", M.prayer[0])}${outfit("Prayer, best", M.prayer[1])}</div>`,
      specials: () => `<div class="two">${card("Special attack weapons", reasons(M.specials.slice(0, Math.ceil(M.specials.length / 2))))}${card("More of them", reasons(M.specials.slice(Math.ceil(M.specials.length / 2))))}</div><p class="note">Idle fights don't use special attacks.</p>`,
      skip: () => card("Buy something else first", reasons(M.skip)),
    }[open]();
    return `<div class="picks">${choices("more", "Show", Object.entries(MORE))}</div>${body}`;
  }

  function draw({ top = false } = {}) {
    const [, page = "bosses", key] = location.hash.split("/");
    main.innerHTML = page === "boss" ? bossPage(decodeURIComponent(key || "")) : page === "gear" ? gearPage() : page === "more" ? morePage() : bossesPage();
    for (const link of document.querySelectorAll("nav a")) link.toggleAttribute("aria-current", link.hash === `#/${/^(gear|more)$/.test(page) ? page : "bosses"}`);
    if (top) scrollTo(0, 0);
  }

  main.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pick]");
    if (button) {
      pick[button.dataset.pick] = /^(level|budget)$/.test(button.dataset.pick) ? Number(button.dataset.value) : button.dataset.value;
      keep(); draw();
      main.querySelector(`[data-pick="${button.dataset.pick}"][data-value="${button.dataset.value}"]`)?.focus({ preventScroll: true });
      return;
    }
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
