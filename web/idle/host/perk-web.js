/**
 * The perk web's page over the game (server/plugins/relics): eight sides of perks, one unlocked at a
 * time. The server owns every rule and number; it sends `show(state)` (Interface.Relics.js lists the
 * fields) and hears `send(action, id)`. What a perk is and where it stands comes from data/relics.json,
 * its icon and its share of "My power" from perk-web.json; build-site.mjs puts both in `data`:
 *   { sides, perks, icons: { id: uri }, nav: { side: uri }, fx: { id: {...} }, fonts: { plain, bold } }
 * An unlock is a show of its own (`celebrate`): light runs down the lines to the perk, it bursts open,
 * and the perks it opens wake up; a large one takes the screen for a moment.
 */
window.IdlePerkWeb = (data, send) => {
  "use strict";
  const KEYS = data.sides.map(({ key }) => key);
  const SIDES = Object.fromEntries(data.sides.map((side) => [side.key, side]));
  const HEART = { id: 0, side: null, size: 0, name: "Heart of the web", text: "Your start.", links: [], needs: [], col: 0, row: 0 };
  const N = [HEART, ...data.perks];
  const TOTAL = data.perks.reduce((sum, perk) => sum + perk.size, 0);
  const near = N.map(() => new Set());
  for (const perk of N) for (const id of perk.links) { near[perk.id].add(id); near[id].add(perk.id); }
  const SIZE = { 1: "Small", 2: "Medium", 4: "Large" };
  const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const colourOf = (perk) => (perk.id ? SIDES[perk.side].colour : "#f3dfae");

  // ---- The page -------------------------------------------------------------------------
  const font = document.createElement("style");
  font.textContent = `@font-face{font-family:PerkWeb;src:url(${data.fonts.plain})}@font-face{font-family:PerkWeb;font-weight:700;src:url(${data.fonts.bold})}`;
  document.head.appendChild(font);
  const host = document.createElement("div");
  host.id = "perk-web";
  host.style.cssText = "position:fixed;inset:0;z-index:9500;display:none";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
:host{color-scheme:dark}
/* A Home Screen app on an iPhone can end the page above the screen's edge: the window's colour goes on below it. */
:host::after{content:"";position:absolute;top:100%;left:0;right:0;height:120px;background:#2b2620}
*{box-sizing:border-box;min-width:0;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
#app{position:absolute;inset:0;overflow:hidden;color:#e8dfc8;font:16px/1.3 PerkWeb,Verdana,sans-serif;display:grid;grid-template:auto auto minmax(0,1fr) auto auto/minmax(0,1fr);background:#2b2620;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}
button{font:inherit;min-height:44px;padding:6px 12px;background:#4b4029;border:1px solid #927a45;color:#ffd98a;font-weight:700;cursor:pointer;touch-action:manipulation}
button:disabled{background:#29241c;border-color:#4a4235;color:#a79c84;cursor:default}
button:focus-visible,path:focus-visible{outline:2px solid #ffe45c}
.go{background:#2f5b28;border-color:#5ea04f;color:#dfffd6}.bad{background:#5a2a22;border-color:#9c5040;color:#ffd6cc}
h2{margin:0;font-size:19px;color:#ff981f}p{margin:8px 0}.why{color:#a79c84}.now{color:#58d158}[hidden]{display:none!important}
header{padding:6px 6px 6px 14px;display:flex;align-items:center;gap:12px;font-weight:700}
header b{color:#58d158;display:inline-block}.bar{flex:1;height:8px;background:#0f0d0a}.bar i{display:block;height:100%;background:#c4902c;transition:width .5s}
#shut{width:44px;padding:0;background:none;border:0;color:#b7ab90;font-size:20px}
nav{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));padding:0 6px;border-bottom:1px solid #0d0b08}
nav button{background:none;border:0;border-bottom:3px solid transparent;padding:4px 0;display:grid;place-items:center;opacity:.6;color:#e8dfc8}
nav button.on{opacity:1;border-color:var(--c);background:#1d1914}nav img{height:26px}nav span{display:none}
#stage{position:relative;overflow:hidden auto;background:#100d0b;-webkit-overflow-scrolling:touch}
.side{position:relative;min-height:100%;height:640px;max-width:560px;margin:auto}
.glow{position:absolute;inset:0 -50vw;background:radial-gradient(ellipse 36% 60% at 50% 45%,color-mix(in srgb,var(--c) 17%,transparent),transparent)}
.glow.lit{animation:lit 1.1s ease-out}
.crest{position:absolute;left:50%;top:50%;width:330px;transform:translate(-50%,-50%);opacity:.045}
.title{position:absolute;left:14px;top:10px;color:var(--c);font-weight:700;font-size:20px}.count{position:absolute;right:14px;top:12px;color:#a79c84}
.side>svg{position:absolute;inset:0;width:100%;height:100%}
.side line{stroke:#3d342b;stroke-width:3;vector-effect:non-scaling-stroke}.side line.half{stroke:#7b654a}.side line.two{stroke:var(--c);stroke-width:4}
.pk{position:absolute;transform:translate(-50%,-32px);width:32.5%;min-height:0;padding:0;background:none;border:0;display:grid;justify-items:center;gap:3px;color:#a59a82;font-weight:400;line-height:14px}
.pk.x1{transform:translate(-50%,-23px)}.pk.x4{transform:translate(-50%,-41px)}
.fr{position:relative;width:64px;height:64px;display:grid;place-items:center}.x1 .fr{width:46px;height:46px}.x4 .fr{width:82px;height:82px}
.fr svg{width:100%;height:100%;grid-area:1/1}.fr img{grid-area:1/1;width:58%;height:58%;object-fit:contain;filter:saturate(.4) brightness(.66)}
.face{fill:#1d1915}.edge{fill:none;stroke:#4d4438;stroke-width:3}.in{fill:none;stroke:#0b0908;stroke-width:2}
.pk span{background:#100d0bcc;border-radius:4px;padding:0 2px;max-width:100%}
.pk b{color:#ffcf6b;font-weight:400}.pk.can{color:#e8dfc8}.can .fr img{filter:none;opacity:.8}.can .edge{stroke:var(--c);animation:pulse 1.6s infinite alternate}
.pk.own{color:#fff}.own .fr img{filter:none}.own .edge{stroke:var(--c);stroke-width:4}.own .face{fill:color-mix(in srgb,var(--c) 27%,#17130f)}.own .fr{filter:drop-shadow(0 0 7px color-mix(in srgb,var(--c) 55%,transparent))}
.sel .edge{stroke:#fff!important;animation:none!important}
.pk:focus-visible{outline:0}.pk:focus-visible .edge{stroke:#ffe45c}
.lock{position:absolute;left:14px;right:14px;height:0;border-top:1px dashed #5b5141}.lock span{position:absolute;left:34%;transform:translateX(-50%);white-space:nowrap;top:-9px;padding:0 6px;background:#100d0b;color:#ffcf6b;line-height:18px}
.gate{position:absolute;transform:translate(-50%,-50%);width:44px;background:none;border:0;display:grid;place-items:center;padding:0}.gate i{width:15px;height:15px;transform:rotate(45deg);background:#1d1915;border:2px solid var(--g)}.gate.own i{background:var(--g)}
#over{min-height:100%;display:grid;grid-template-rows:minmax(0,1fr) auto;justify-items:center}
#over svg{width:100%;height:100%;min-height:380px;display:block}
#over path{cursor:pointer;fill:transparent;outline:0}#over path:hover,#over path:focus-visible{fill:#ffffff0a}#over text{font:700 38px PerkWeb,Verdana;text-anchor:middle;pointer-events:none}#over .n{font-weight:400;font-size:34px;fill:#a79c84}#over g{pointer-events:none}
.sum{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%;border-top:1px solid #3a332a;background:#1d1914;text-align:center;padding:9px 6px}.sum b{display:block;font-size:20px;color:#58d158}.sum span{color:#a79c84}
.combos{max-width:560px;margin:auto;padding:46px 14px 14px;position:relative;display:grid;gap:8px}
.cb{display:grid;grid-template-columns:42px 14px 42px 14px 54px minmax(0,1fr);gap:4px;align-items:center;text-align:left;background:#1d1915;border:1px solid #4a4235;color:#a59a82;font-weight:400;padding:9px 8px;min-height:72px}
.cb img{width:100%;height:38px;object-fit:contain;filter:saturate(.4) brightness(.66)}.cb img.y{filter:none}.cb img:nth-of-type(3){height:46px}.cb b{color:var(--c);font-weight:700}.cb i{font-style:normal;text-align:center;color:#a79c84}.cb span{padding-left:6px}
.cb.can{color:#e8dfc8;border-color:var(--c)}.cb.own{color:#fff;border-color:var(--c);background:color-mix(in srgb,var(--c) 15%,#17130f)}.cb.sel{outline:2px solid #fff}
#list{position:absolute;inset:0;overflow:auto;background:#2b2620;padding:4px 12px 24px;z-index:2}#list h2{margin:18px 0 2px}#list p{margin:0 0 6px;color:#a79c84}
.row{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;text-align:left;background:#1e1a15;border:1px solid #4a4235;color:#e8dfc8;font-weight:400;margin-bottom:4px;padding:6px 10px}
.row img{width:36px;height:36px;object-fit:contain;justify-self:center}.row.s img{width:24px}.row b{color:#ff981f}.row.own{background:#1f2a1a;border-color:#3f6d35}.row em{font-style:normal;color:#ffe45c;font-weight:700}.row.own em{color:#58d158}
#side{background:#2b2620;border-top:1px solid #5b5141;padding:10px 14px;overflow:auto;max-height:46vh}
.top{display:grid;grid-template-columns:48px minmax(0,1fr) auto;gap:12px;align-items:center}.top img{width:48px;height:48px;object-fit:contain}.top small{font-size:16px;color:#a79c84}.top button{width:44px;padding:0;background:none;border:0;font-size:20px}
.need{color:#ff6a5a}.need.ok{color:#58d158}.btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.btns>*{flex:1 1 auto}
dl{margin:8px 0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 14px}dd{margin:0;color:#58d158;font-weight:700;text-align:right}
footer{display:flex;border-top:1px solid #0d0b08}footer button{flex:1;background:none;border:0;color:#b7ab90}footer button.on{background:#1d1914;color:#ffcf6b}
@media(min-width:900px){#app{grid-template:auto auto minmax(0,1fr) auto/minmax(0,1fr) 380px}header,nav{grid-column:1/-1}nav{display:flex;justify-content:center;gap:4px}nav button{display:flex;align-items:center;gap:6px;padding:4px 12px}nav span{display:inline}#stage{grid-row:3/5}#side{max-height:none;grid-column:2;border-left:1px solid #5b5141;border-top:0}footer{grid-column:2}.side{min-height:620px;height:100%;max-height:900px}}
/* An unlock. */
#sparks{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}
.charge{animation:charge .52s ease-in forwards}.charge img{filter:none!important;opacity:1!important}
.born{animation:born .75s cubic-bezier(.2,1.6,.4,1)}.born img{animation:pop .75s cubic-bezier(.2,1.7,.4,1)}.born::after{content:"";position:absolute;inset:5%;border-radius:28%;background:#fff;opacity:0;animation:flash .6s ease-out}
.wake{animation:wake .5s ease-out}.name{animation:rise .7s ease-out}
.bump{animation:bump .5s ease-out}.shake{animation:shake .45s linear}
#grand{position:absolute;inset:0;z-index:4;display:grid;place-content:center;justify-items:center;text-align:center;background:#0a0806e0;opacity:0;pointer-events:none;overflow:hidden;padding:20px}
#grand.on{pointer-events:auto;animation:dim 3.4s ease both}
#grand .rays{position:absolute;left:50%;top:50%;width:170vmax;height:170vmax;margin:-85vmax;background:repeating-conic-gradient(color-mix(in srgb,var(--c) 34%,transparent) 0 7deg,transparent 7deg 20deg);-webkit-mask:radial-gradient(closest-side,#000 5%,transparent 62%);mask:radial-gradient(closest-side,#000 5%,transparent 62%);animation:spin 26s linear infinite}
#grand .halo{position:absolute;left:50%;top:50%;width:460px;height:460px;margin:-250px -230px;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--c) 60%,transparent),transparent)}
#grand>:not(.rays,.halo){position:relative}
#grand img{width:150px;height:150px;object-fit:contain;filter:drop-shadow(0 0 18px var(--c))}
#grand h2{font-size:34px;color:#ffe45c;text-shadow:2px 2px #000;margin:14px 0 4px}#grand p{max-width:330px;margin:0;text-shadow:1px 1px #000}
#grand.on img{animation:slam .8s .05s cubic-bezier(.2,1.5,.4,1) both}#grand.on h2{animation:rise .6s .45s ease-out both}#grand.on p{animation:rise .6s .65s ease-out both}
@keyframes pulse{from{stroke-opacity:.4}to{stroke-opacity:1}}
@keyframes lit{0%{filter:none}15%{filter:brightness(4)}100%{filter:none}}
@keyframes charge{0%{transform:none}30%{transform:scale(.94)}55%{transform:scale(.9) translate(1px,-1px)}65%{transform:scale(.89) translate(-2px,1px)}75%{transform:scale(.88) translate(2px,1px)}85%{transform:scale(.86) translate(-2px,-1px)}100%{transform:scale(.82);filter:brightness(1.9)}}
@keyframes born{0%{transform:scale(.7)}45%{transform:scale(1.3)}100%{transform:none}}
@keyframes pop{0%{transform:scale(.2) rotate(-25deg);filter:brightness(5)}50%{transform:scale(1.35) rotate(6deg);filter:brightness(2)}100%{transform:none}}
@keyframes flash{0%,15%{opacity:1}}
@keyframes wake{0%{transform:scale(1)}40%{transform:scale(1.16);filter:brightness(1.7)}100%{transform:none}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}}
@keyframes bump{40%{transform:scale(1.5);color:#ffe45c}}
@keyframes shake{20%{transform:translate(3px,-2px)}40%{transform:translate(-4px,2px)}60%{transform:translate(3px,2px)}80%{transform:translate(-2px,-1px)}}
@keyframes slam{0%{transform:scale(3.2);opacity:0}55%{transform:scale(.92);opacity:1}100%{transform:none}}
@keyframes dim{0%{opacity:0}8%,86%{opacity:1}100%{opacity:0}}
@keyframes spin{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){*{animation-duration:.01s!important;animation-delay:0s!important}#grand.on{animation-duration:2.4s!important}}
</style>
<div id="app" role="dialog" aria-label="Perk web">
<header><span id="lvl"></span><div class="bar"><i id="fill"></i></div><span><b id="pts"></b> <span id="word"></span></span><button id="shut" type="button" aria-label="Close the perk web">X</button></header>
<nav id="nav"></nav>
<div id="stage"><div id="board"></div><div id="list" hidden></div></div>
<section id="side" aria-live="polite"></section>
<footer><button id="b-list" type="button">All perks</button><button id="b-power" type="button">My power</button></footer>
<div id="grand"></div><canvas id="sparks"></canvas>
</div>`;
  const $ = (id) => root.getElementById(id);

  // ---- What it knows ----------------------------------------------------------------------
  let state = { level: 0, points: 0, from: 0, next: 75, left: 0, owned: [], notes: {} };
  /** The owned perks as drawn: an unlock shows at its burst, not when the server's answer comes. */
  let own = new Set([0]);
  let sel = null, focus = null, list = false, panel = "perk", asking = false, waiting = null, busy = false, open = false;

  const needsMet = (perk) => perk.needs.every((id) => own.has(id));
  const openYet = (perk) => state.level >= (perk.level ?? 0);
  /** The level a perk's row opens at; a few perks in it open later. */
  const rowLevel = (perk) => Math.min(...data.perks.filter(({ side, row, size }) => side === perk.side && row === perk.row && size < 4).map(({ level }) => level ?? 0));
  const canTake = (perk) => !own.has(perk.id) && openYet(perk) && needsMet(perk) && (perk.side === "com" || [...near[perk.id]].some((id) => own.has(id)));
  function canGive(id) {
    const rest = new Set(own);
    rest.delete(id);
    if ([...rest].some((other) => N[other].needs.includes(id))) return false;
    const seen = new Set([0]), queue = [0];
    while (queue.length) for (const next of near[queue.pop()]) if (rest.has(next) && !seen.has(next)) { seen.add(next); queue.push(next); }
    return [...rest].every((other) => seen.has(other) || N[other].side === "com");
  }

  /** Estimates against the same character without perks; speed for a weapon of 5 ticks. */
  function power(ids) {
    const sum = {}, best = {};
    const fx = (id) => data.fx[id] ?? {};
    for (const id of ids) for (const [key, value] of Object.entries(fx(id))) { sum[key] = (sum[key] || 0) + value; best[key] = Math.max(best[key] || 0, value); }
    const get = (key) => sum[key] || 0;
    const style = (s) => {
      const accuracy = 1 + (best[s + "Step"] || 0) + get(s + "Acc") + get("allDmg");
      let times = [1, 1.25, 5 / 3, 2][best[s + "Spd"] || 0] * ((1 - 0.3 / accuracy) / 0.7) * (1 + get(s + "Dmg") + get("allDmg")) / (1 - get("exec"));
      for (const id of ids) times *= 1 + (fx(id)[s + "X"] || 0);
      return times;
    };
    const keep = (key) => ids.reduce((left, id) => left * (1 - (fx(id)[key] || 0)), 1);
    const ran = style("ran"), mel = style("mel"), mag = style("mag"), top = Math.max(ran, mel, mag);
    return { ran, mel, mag, top, kills: 1 / (0.7 / (top * (1 + get("boss"))) + 0.2 * keep("gap") + 0.1 * keep("bank")), food: 1 - keep("food"), pot: 1 - keep("pot"), pray: 1 - keep("pray"), ammo: Math.min(1, get("ammo")), drop: get("drop"), pet: get("pet"), time: get("time") };
  }
  const pc = (v) => `${Math.round(v * 100)}%`, times = (v) => `${v.toFixed(v < 1.095 ? 2 : 1)} times`;

  // ---- Drawing ------------------------------------------------------------------------------
  const image = (perk, cls = "") => `<img alt="" draggable="false" class="${cls}" src="${data.icons[perk.id]}">`;
  const plate = (r, c = 50) => { const k = r * 0.44; return `${c - k},${c - r} ${c + k},${c - r} ${c + r},${c - k} ${c + r},${c + k} ${c + k},${c + r} ${c - k},${c + r} ${c - r},${c + k} ${c - r},${c - k}`; };
  const FRAME = {
    1: '<circle class="face" cx="50" cy="50" r="45"/><circle class="edge" cx="50" cy="50" r="45"/>',
    2: `<polygon class="face" points="${plate(46)}"/><polygon class="edge" points="${plate(46)}"/>`,
    4: `<polygon class="face" points="${plate(47)}"/><polygon class="edge" points="${plate(47)}"/><polygon class="in" points="${plate(41)}"/><polygon class="edge" style="stroke-width:1.5" points="${plate(37)}"/>`,
  };
  const px = (perk) => 50 + perk.col * 32, py = (perk) => [0, 11.5, 25.5, 42, 58.5, 75, 90][perk.row] - (perk.size === 4 ? 0.8 : 0);
  const look = (perk) => (own.has(perk.id) ? " own" : canTake(perk) ? " can" : "") + (sel === perk.id ? " sel" : "");

  function drawSide(key) {
    const side = SIDES[key], mine = data.perks.filter((perk) => perk.side === key);
    const head = `<div class="title">${esc(side.name)}</div><div class="count">${mine.filter(({ id }) => own.has(id)).length} of ${mine.length}</div>`;
    if (key === "com") {
      return `<div class="combos" style="--c:${side.colour}">${head}${mine.map((perk) => {
        const [a, b] = perk.needs.map((id) => N[id]);
        return `<button type="button" class="cb${look(perk)}" data-id="${perk.id}">${image(a, own.has(a.id) ? "y" : "")}<i>+</i>${image(b, own.has(b.id) ? "y" : "")}<i>=</i>${image(perk, own.has(perk.id) || canTake(perk) ? "y" : "")}<span><b>${esc(perk.name)}</b><br>${esc(perk.text)}</span></button>`;
      }).join("")}</div>`;
    }
    // Where the rows you can't reach yet begin, and the level that opens them.
    const shut = [...new Map(mine.filter((perk) => perk.size < 4 && !openYet(perk)).sort((a, b) => b.level - a.level).map((perk) => [perk.row, perk.level]))];
    const bars = shut.map(([row, level]) => `<div class="lock" style="top:${[0, 0, 0, 35.2, 51.8, 68.3][row]}%"><span>Level ${level}</span></div>`).join("");
    let lines = "", gates = "";
    const line = (x1, y1, x2, y2, a, b) => { lines += `<line class="${own.has(a) && own.has(b) ? "two" : own.has(a) || own.has(b) ? "half" : ""}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; };
    for (const perk of mine) for (const id of near[perk.id]) {
      const other = N[id];
      if (other.side === key) { if (id < perk.id) line(px(other), py(other), px(perk), py(perk), id, perk.id); } else if (!id) line(50, 0, px(perk), py(perk), 0, perk.id);
      else {
        const edge = perk.col < 0 ? 3.5 : 96.5;
        line(px(perk), py(perk), edge, py(perk), perk.id, id);
        gates += `<button type="button" class="gate${own.has(id) ? " own" : ""}" style="left:${edge}%;top:${py(perk)}%;--g:${SIDES[other.side].colour}" data-id="${id}" aria-label="To ${esc(SIDES[other.side].name)}: ${esc(other.name)}"><i></i></button>`;
      }
    }
    return `<div class="side" style="--c:${side.colour}"><div class="glow"></div>${image(mine.find(({ size }) => size === 4), "crest")}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${bars}${head}${gates}${
      mine.map((perk) => `<button type="button" class="pk x${perk.size}${look(perk)}" data-id="${perk.id}" style="left:${px(perk)}%;top:${py(perk)}%"><div class="fr"><svg viewBox="0 0 100 100" aria-hidden="true">${FRAME[perk.size]}</svg>${image(perk)}</div><span>${esc(perk.name)}${(perk.size === 4 || perk.level > rowLevel(perk)) && !openYet(perk) ? `<br><b>Level ${perk.level}</b>` : ""}</span></button>`).join("")}</div>`;
  }

  const at = (deg, r) => { const a = deg * Math.PI / 180; return [Math.sin(a) * r, -Math.cos(a) * r]; };
  function spot(perk) {
    if (!perk.id) return [0, 0];
    const a = SIDES[perk.side].angle * Math.PI / 180, com = perk.side === "com";
    const v = (com ? [0, 190, 190, 255, 255, 320, 320] : [0, 82, 140, 205, 270, 335, 405])[perk.row], u = com ? (perk.row % 2 ? -34 : 34) : perk.col * (18 + v * 0.17);
    return [u * Math.cos(a) + v * Math.sin(a), u * Math.sin(a) - v * Math.cos(a)];
  }
  function drawOver() {
    const total = power([...own]);
    let back = "", lines = "", dots = "";
    for (const [key, side] of Object.entries(SIDES)) {
      const [a, b] = at(side.angle, 250);
      back += `<radialGradient id="o-${key}"><stop stop-color="${side.colour}" stop-opacity=".2"/><stop offset="1" stop-color="${side.colour}" stop-opacity="0"/></radialGradient><circle cx="${a}" cy="${b}" r="230" fill="url(#o-${key})"/>`;
    }
    for (const perk of N) {
      const [a, b] = spot(perk), c = colourOf(perk), mine = own.has(perk.id), r = [34, 9, 14, 0, 34][perk.size];
      for (const id of perk.links) { const [e, f] = spot(N[id]), lit = own.has(id) && mine; lines += `<line x1="${a}" y1="${b}" x2="${e}" y2="${f}" stroke="${lit ? c : "#40362c"}" stroke-width="${lit ? 5 : 3}"/>`; }
      if (perk.size === 4 || !perk.id) dots += `<g transform="translate(${a} ${b})"><polygon transform="scale(${r / 47}) translate(-50 -50)" points="${plate(47)}" fill="${mine ? `color-mix(in srgb,${c} 30%,#17130f)` : "#1d1915"}" stroke="${c}" stroke-opacity="${mine ? 1 : 0.6}" stroke-width="6"/><image href="${data.icons[perk.id]}" x="${-r * 0.62}" y="${-r * 0.62}" width="${r * 1.24}" height="${r * 1.24}" opacity="${mine ? 1 : 0.55}"/></g>`;
      else dots += `<circle cx="${a}" cy="${b}" r="${r}" fill="${mine ? c : canTake(perk) ? "#4d4438" : "#1d1915"}" stroke="${c}" stroke-opacity="${mine || canTake(perk) ? 1 : 0.45}" stroke-width="3"/>`;
    }
    for (const [key, side] of Object.entries(SIDES)) {
      const [a, b] = at(side.angle - 22.5, 520), [e, f] = at(side.angle + 22.5, 520), mine = data.perks.filter((perk) => perk.side === key);
      const [x, y] = side.angle % 180 === 90 ? [side.angle === 90 ? 368 : -368, -150] : side.angle === 0 ? [0, -482] : key === "com" ? [0, 388] : [side.angle < 180 ? 300 : -300, Math.abs(side.angle - 180) > 90 ? -375 : 362];
      back += `<path d="M0 0L${a} ${b}A520 520 0 0 1 ${e} ${f}Z" data-s="${key}" tabindex="0" role="button" aria-label="${esc(side.name)}"/>`;
      dots += `<text x="${x}" y="${y}" fill="${side.colour}">${esc(side.name.split(" and")[0])}</text><text class="n" x="${x}" y="${y + 34}">${mine.filter(({ id }) => own.has(id)).length}/${mine.length}</text>`;
    }
    return `<div id="over"><svg viewBox="-455 -520 910 985">${back}<g>${lines}${dots}</g></svg><div class="sum"><div><b>${own.size - 1} of ${N.length - 1}</b><span>perks</span></div><div><b>${times(total.top)}</b><span>best damage</span></div><div><b>${times(total.kills)}</b><span>boss kills</span></div></div></div>`;
  }

  function drawHead() {
    const { level, left, from, next, points, title } = state;
    $("lvl").textContent = `${title ? `${title}, level` : "Level"} ${level}`;
    $("pts").textContent = left;
    $("word").textContent = left === 1 ? "point" : "points";
    $("fill").style.width = `${next == null ? 100 : Math.max(0, Math.min(100, (points - from) / Math.max(1, next - from) * 100))}%`;
  }

  function drawList() {
    const box = $("list"), y = box.scrollTop;
    box.innerHTML = KEYS.map((key) => `<h2 id="l-${key}" style="color:${SIDES[key].colour}">${esc(SIDES[key].name)}</h2><p>${esc(SIDES[key].line)}</p>${
      data.perks.filter((perk) => perk.side === key).sort((a, b) => b.size - a.size).map((perk) => `<button type="button" class="row ${perk.size === 1 ? "s" : ""} ${own.has(perk.id) ? "own" : ""}" data-id="${perk.id}">${image(perk)}<span><b>${esc(perk.name)}</b><br>${esc(perk.text)}</span><em>${own.has(perk.id) ? "Yours" : openYet(perk) ? plural(perk.size, "point") : `Level ${perk.level}`}</em></button>`).join("")}`).join("");
    box.scrollTop = y;
  }

  function drawPanel() {
    const box = $("side");
    if (panel === "power") {
      const now = power([...own]), full = power(N.map(({ id }) => id)), row = (name, value, end) => `<dt>${name}</dt><dd>${value}<span class="why"> / ${end}</span></dd>`;
      box.innerHTML = `<h2>My power</h2><p class="why">Now / with the full web. Estimates, against the same character without perks.</p><dl>${row("Melee damage", times(now.mel), times(full.mel))}${row("Ranged damage", times(now.ran), times(full.ran))}${row("Magic damage", times(now.mag), times(full.mag))}${row("Boss kills an hour", times(now.kills), times(full.kills))}${row("Food saved", pc(now.food), pc(full.food))}${row("Potions saved", pc(now.pot), pc(full.pot))}${row("Slower prayer drain", pc(now.pray), pc(full.pray))}${row("Ammo saved", pc(now.ammo), pc(full.ammo))}${row("Drop rate", `+${now.drop}%`, `+${full.drop}%`)}${row("Pet chance", `+${now.pet}%`, `+${full.pet}%`)}${row("Paid time away", `+${pc(now.time)}`, `+${pc(full.time)}`)}</dl>`;
      return;
    }
    if (sel === null) {
      const { next, points, level } = state;
      const more = next == null ? "You have every level." : `Level ${level + 1} takes ${fmt(next - points)} more task points.`;
      box.innerHTML = `<h2>${focus ? esc(SIDES[focus].name) : "Pick a side"}</h2><p>${focus ? `${esc(SIDES[focus].line)}.` : "Start next to the middle. Each perk opens the ones it touches."}</p><p class="why">Small perks cost 1 point, medium 2, large 4. A bright edge: you can unlock it now. Higher levels open the stronger rows. ${more}</p>`;
      return;
    }
    const perk = N[sel], mine = own.has(sel), short = perk.size - state.left;
    let button;
    if (mine) button = canGive(sel) ? `<button type="button" class="bad" id="drop">${asking ? `Yes, give it back for ${plural(perk.size, "point")}` : `Give back for ${plural(perk.size, "point")}`}</button>` : '<button type="button" disabled>Other perks depend on this</button>';
    else if (!openYet(perk)) button = `<button type="button" disabled>Opens at level ${perk.level}</button>`;
    else if (!needsMet(perk)) button = `<button type="button" disabled>${perk.needs.length > 1 ? "Unlock both first" : `Unlock ${esc(N[perk.needs[0]].name)} first`}</button>`;
    else if (!canTake(perk)) button = '<button type="button" disabled>Unlock a perk next to it first</button>';
    else if (short > 0) button = `<button type="button" disabled>${plural(short, "point")} short</button>`;
    else button = `<button type="button" class="go" id="take" ${busy || waiting !== null ? "disabled" : ""}>Unlock for ${plural(perk.size, "point")}</button>`;
    box.innerHTML = `<div class="top">${image(perk)}<span><h2 style="color:${colourOf(perk)}">${esc(perk.name)}</h2><small>${SIZE[perk.size]}, ${plural(perk.size, "point")}${!mine && perk.level ? `, level ${perk.level}` : ""}</small></span><button type="button" id="close" aria-label="Close">X</button></div><p>${esc(perk.text)}</p>${
      state.notes?.[sel] && mine ? `<p class="now">${esc(state.notes[sel])}</p>` : ""}${
      perk.needs.map((id) => `<div class="need ${own.has(id) ? "ok" : ""}">Needs ${esc(N[id].name)}${own.has(id) ? " (yours)" : ""}</div>`).join("")}<div class="btns">${mine && perk.name === "Second Self" ? '<button type="button" class="go" id="second">Choose activity</button>' : ""}${button}</div>`;
  }

  function draw() {
    drawHead();
    for (const button of $("nav").children) button.classList.toggle("on", !list && (button.dataset.s || null) === focus);
    $("board").style.height = focus === "com" ? "auto" : "100%";
    $("board").innerHTML = focus ? drawSide(focus) : drawOver();
    $("b-list").classList.toggle("on", list);
    $("b-power").classList.toggle("on", panel === "power");
    $("list").hidden = !list;
    // The list lies over the board: the board stops scrolling under it.
    if (list) { $("stage").scrollTop = 0; drawList(); }
    $("stage").style.overflow = list ? "hidden" : "";
    drawPanel();
    $("side").hidden = panel === "perk" && sel === null && window.innerWidth < 900;
  }

  // ---- An unlock -------------------------------------------------------------------------------
  const canvas = $("sparks"), pen = canvas.getContext("2d");
  let parts = [], frame = 0, last = 0;
  const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
  function spin(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016), scale = Math.min(2, window.devicePixelRatio || 1);
    last = now;
    if (canvas.width !== Math.round(canvas.clientWidth * scale)) canvas.width = Math.round(canvas.clientWidth * scale);
    if (canvas.height !== Math.round(canvas.clientHeight * scale)) canvas.height = Math.round(canvas.clientHeight * scale);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    pen.globalCompositeOperation = "lighter";
    parts = parts.filter((part) => (part.age += dt) < part.life && open);
    for (const part of parts) if (part.age >= 0) part.draw(part.age / part.life, dt);
    frame = parts.length ? requestAnimationFrame(spin) : 0;
    if (!frame) pen.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  }
  function add(part) {
    parts.push({ age: -(part.wait ?? 0), ...part });
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(spin); }
  }
  function spark(x, y, colour, { speed = 160, angle = Math.random() * Math.PI * 2, life = 0.5 + Math.random() * 0.5, size = 1.5 + Math.random() * 2, fall = 160, wait = 0 } = {}) {
    let vx = Math.cos(angle) * speed, vy = Math.sin(angle) * speed;
    add({ life, wait, draw(t, dt) {
      x += vx * dt; y += vy * dt; vy += fall * dt; vx *= 1 - 1.6 * dt; vy *= 1 - 1.6 * dt;
      pen.strokeStyle = `rgba(${colour},${1 - t})`; pen.lineWidth = size * (1 - t * 0.6); pen.lineCap = "round";
      pen.beginPath(); pen.moveTo(x, y); pen.lineTo(x - vx * 0.035, y - vy * 0.035); pen.stroke();
    } });
  }
  const ring = (x, y, colour, from, to, life, wait = 0, width = 5) => add({ life, wait, draw(t) {
    const out = 1 - (1 - t) ** 3;
    pen.strokeStyle = `rgba(${colour},${(1 - t) * 0.9})`; pen.lineWidth = Math.max(0.5, width * (1 - t));
    pen.beginPath(); pen.arc(x, y, from + (to - from) * out, 0, Math.PI * 2); pen.stroke();
  } });
  const bloom = (x, y, colour, size, life) => add({ life, draw(t) {
    const r = size * (0.5 + t * 0.6), glow = pen.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, `rgba(255,255,255,${(1 - t) * 0.9})`); glow.addColorStop(0.35, `rgba(${colour},${(1 - t) * 0.6})`); glow.addColorStop(1, `rgba(${colour},0)`);
    pen.fillStyle = glow; pen.fillRect(x - r, y - r, r * 2, r * 2);
  } });
  /** A ball of light running from one point to the next, burning the line behind it. */
  function run([x1, y1], [x2, y2], colour, life, { wait = 0, width = 6 } = {}) {
    add({ life: life + 0.25, wait, draw(all) {
      const t = Math.min(1, all * (life + 0.25) / life), fade = all * (life + 0.25) > life ? 1 - (all * (life + 0.25) - life) / 0.25 : 1, k = t * t;
      const x = x1 + (x2 - x1) * k, y = y1 + (y2 - y1) * k;
      for (const [w, tone, a] of [[width * 2.2, colour, 0.35], [width, colour, 0.8], [width * 0.4, "255,255,255", 1]]) {
        pen.strokeStyle = `rgba(${tone},${a * fade})`; pen.lineWidth = w; pen.lineCap = "round";
        pen.beginPath(); pen.moveTo(x1, y1); pen.lineTo(x, y); pen.stroke();
      }
      if (t < 1) {
        const glow = pen.createRadialGradient(x, y, 0, x, y, width * 4);
        glow.addColorStop(0, "rgba(255,255,255,1)"); glow.addColorStop(0.4, `rgba(${colour},.8)`); glow.addColorStop(1, `rgba(${colour},0)`);
        pen.fillStyle = glow; pen.fillRect(x - width * 4, y - width * 4, width * 8, width * 8);
        if (Math.random() < 0.7) spark(x, y, colour, { speed: 60, life: 0.35, fall: 60 });
      }
    } });
  }

  // The sounds: a rise, then bells; a large perk adds a low boom. As loud as the game's own effects.
  let audio = null;
  const wakeAudio = () => { try { audio ??= new (window.AudioContext ?? window.webkitAudioContext)(); audio.resume?.()?.catch?.(() => {}); } catch { audio = null; } };
  function tone(freq, start, length, loud, { type = "sine", to = freq } = {}) {
    const volume = Math.max(0, Math.min(1, state.volume ?? 0.6)) * loud;
    if (!audio || audio.state !== "running" || !(volume > 0)) return;
    const t = audio.currentTime + start, osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.03, length / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }
  const rise = () => { tone(180, 0, 0.55, 0.1, { type: "triangle", to: 900 }); tone(360, 0.1, 0.45, 0.05, { to: 1800 }); };
  function bells(size) {
    const notes = { 1: [784, 1175], 2: [659, 880, 1319], 4: [523, 659, 784, 1047, 1319, 1568] }[size];
    notes.forEach((freq, i) => { tone(freq, i * 0.075, 0.9, 0.16); tone(freq * 2.76, i * 0.075, 0.35, 0.035); });
    if (size === 4) { tone(110, 0, 0.9, 0.4, { to: 42 }); [1047, 1319, 1568].forEach((freq) => tone(freq, 0.55, 1.8, 0.09)); } else tone(150, 0, 0.25, 0.22, { to: 60 });
  }

  const element = (id) => root.querySelector(`#board .pk[data-id="${id}"],#board .cb[data-id="${id}"],#board .gate[data-id="${id}"]`);
  /** Where on the page a perk's picture is, and how wide; null when it isn't on this side. */
  function centre(el) {
    if (!el) return null;
    const box = (el.querySelector(".fr") ?? (el.classList.contains("cb") ? el.querySelectorAll("img")[2] : el)).getBoundingClientRect(), page = $("app").getBoundingClientRect();
    return [box.left + box.width / 2 - page.left, box.top + box.height / 2 - page.top, box.width];
  }
  function again(el, name) { if (!el) return; el.classList.remove(name); void el.offsetWidth; el.classList.add(name); }

  /** `next`: the owned perks with the new one in; they show at the burst. */
  async function celebrate(id, next) {
    const perk = N[id], colour = rgb(colourOf(perk));
    if (focus !== perk.side || list) { focus = perk.side; list = false; sel = id; draw(); }
    const still = calm();
    let el = element(id), to = centre(el);
    if (to && !still) {
      rise();
      const top = [to[0], centre($("stage"))[1] - $("stage").clientHeight / 2];
      const from = perk.side === "com"
        ? [...el.querySelectorAll("img")].slice(0, 2).map((img) => centre({ querySelector: () => null, classList: { contains: () => false }, getBoundingClientRect: () => img.getBoundingClientRect() }))
        : [...near[id]].filter((other) => own.has(other)).map((other) => (other === 0 ? top : centre(element(other)))).filter(Boolean);
      for (const point of from.length ? from : [top]) run(point, to, colour, 0.5, { width: 4 + perk.size });
      for (let i = 0; i < 10 + perk.size * 6; i++) {
        // Light drawn in from around it.
        const a = Math.random() * Math.PI * 2, far = to[2] * (0.9 + Math.random());
        spark(to[0] + Math.cos(a) * far, to[1] + Math.sin(a) * far, colour, { angle: a + Math.PI, speed: far * 2.6, life: 0.4, fall: 0, wait: 0.12 + Math.random() * 0.2 });
      }
      (el.querySelector(".fr") ?? el).classList.add("charge");
      await after(520);
    }
    own = next;
    draw();
    el = element(id);
    to = centre(el);
    again($("pts"), "bump");
    bells(perk.size);
    try { navigator.vibrate?.(perk.size === 4 ? [30, 40, 80] : 20); } catch {}
    if (to && open && !still) {
      const [x, y, width] = to;
      again(el.querySelector(".fr") ?? el.querySelectorAll("img")[2], "born");
      again(el.querySelector("span"), "name");
      again(root.querySelector(".glow"), "lit");
      bloom(x, y, colour, width * (1.3 + perk.size * 0.35), 0.55);
      ring(x, y, colour, width * 0.4, width * (1.3 + perk.size * 0.3), 0.6);
      ring(x, y, "255,255,255", width * 0.3, width * (0.9 + perk.size * 0.2), 0.45, 0.05, 3);
      if (perk.size > 1) ring(x, y, colour, width * 0.4, width * (2 + perk.size * 0.4), 0.8, 0.12, 3);
      for (let i = 0; i < { 1: 26, 2: 60, 4: 130 }[perk.size]; i++) spark(x, y, i % 3 ? colour : "255,236,170", { speed: 80 + Math.random() * (140 + perk.size * 70) });
      if (perk.size === 4) again($("stage"), "shake");
      // The perks it opened wake up, each as the light reaches it.
      const woken = [...near[id]].map((other) => N[other]).filter((other) => other.side === perk.side && canTake(other));
      woken.forEach((other, i) => {
        const there = centre(element(other.id));
        if (!there) return;
        run([x, y], there, colour, 0.35, { wait: 0.3 + i * 0.08, width: 3 });
        ring(there[0], there[1], colour, there[2] * 0.4, there[2] * 0.8, 0.45, 0.68 + i * 0.08, 3);
        setTimeout(() => again(element(other.id)?.querySelector(".fr"), "wake"), 650 + i * 80);
      });
      await after(450);
    }
    const all = own.size === N.length;
    if ((perk.size === 4 || all) && open) await grand(perk, all);
  }

  /** A large perk takes the screen for a moment; a tap ends it. */
  async function grand(perk, all) {
    const box = $("grand"), colour = colourOf(perk);
    box.style.setProperty("--c", colour);
    box.innerHTML = `<div class="rays"></div><div class="halo"></div>${image(perk)}<h2>${all ? "The web is complete" : esc(perk.name)}</h2><p>${all && state.title ? `Every perk is yours. You are now ${esc(state.title)}.` : esc(perk.text)}</p>`;
    again(box, "on");
    if (!calm()) {
      const { clientWidth: w, clientHeight: h } = $("app");
      for (let i = 0; i < 90; i++) spark(Math.random() * w, h + 10, i % 2 ? rgb(colour) : "255,228,92", { angle: -Math.PI / 2 + (Math.random() - 0.5) * 0.5, speed: 220 + Math.random() * 380, fall: -20, life: 1.2 + Math.random(), wait: 0.1 + Math.random() * 1.6 });
      for (let i = 0; i < 3; i++) ring(w / 2, h / 2 - 40, rgb(colour), 60, Math.max(w, h) * 0.6, 1.1, 0.3 + i * 0.25, 6);
    }
    await Promise.race([after(calm() ? 2400 : 3400), new Promise((resolve) => { box.onclick = resolve; })]);
    box.classList.remove("on");
    box.onclick = null;
  }

  // ---- From the server ----------------------------------------------------------------------------
  function show(next) {
    if (!next?.open) { hide(false); return; }
    const fresh = !open, richer = open && next.left > state.left;
    state = next;
    const owned = new Set([0, ...next.owned]);
    waiting = null;
    if (fresh) {
      open = true;
      host.style.display = "block";
      behind = document.documentElement.style.background;
      document.documentElement.style.background = "#2b2620";
      sel = null; focus = null; list = false; panel = "perk"; asking = false; busy = false;
      $("grand").classList.remove("on");
    }
    if (busy) { pending = owned; return; }
    if (next.unlocked && !fresh && !own.has(next.unlocked) && N[next.unlocked]) {
      busy = true;
      drawPanel();
      celebrate(next.unlocked, owned).catch((e) => console.warn("[perks]", e)).then(() => { busy = false; own = pending ?? owned; pending = null; if (open) refresh(); });
      return;
    }
    own = owned;
    draw();
    if (richer) again($("pts"), "bump");
    if (next.refused) $("side").querySelector(".btns")?.insertAdjacentHTML("beforebegin", `<div class="need">${esc(next.refused.why)}</div>`);
  }
  let pending = null;
  /** The page's own background while the web is shut. */
  let behind = "";
  /** After the show: everything but the board, whose last sparks are still landing, unless it changed. */
  function refresh() { drawHead(); drawPanel(); }

  function hide(tell = true) {
    if (!open) return;
    open = false;
    host.style.display = "none";
    document.documentElement.style.background = behind;
    parts = [];
    if (tell) send("closed");
  }

  // ---- Taps ------------------------------------------------------------------------------------------
  const go = (key) => { focus = key || null; sel = null; list = false; panel = "perk"; asking = false; draw(); $("stage").scrollTop = 0; };
  function pick(id) {
    if (!id) { go(null); return; }
    sel = id; panel = "perk"; list = false; focus = N[id].side; asking = false;
    draw();
    element(id)?.scrollIntoView({ block: "center" });
  }
  const board = $("board"), stage = $("stage");
  board.addEventListener("click", (event) => {
    if (busy) return;
    const target = event.target.closest("[data-id],[data-s]");
    if (target) { if (target.dataset.s) go(target.dataset.s); else pick(Number(target.dataset.id)); } else if (sel !== null) { sel = null; draw(); }
  });
  board.addEventListener("keydown", (event) => { const path = event.target.closest("path"); if (path && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); go(path.dataset.s); } });
  let start = null;
  const ORDER = [null, ...KEYS];
  stage.addEventListener("touchstart", (event) => { start = event.touches.length === 1 && !list && !busy ? [event.touches[0].clientX, event.touches[0].clientY] : null; }, { passive: true });
  stage.addEventListener("touchend", (event) => {
    if (!start) return;
    const { clientX, clientY } = event.changedTouches[0], dx = clientX - start[0], dy = clientY - start[1];
    start = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(ORDER[(ORDER.indexOf(focus) + (dx < 0 ? 1 : ORDER.length - 1)) % ORDER.length]);
  }, { passive: true });
  $("side").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled || busy) return;
    if (button.id === "close") { sel = null; draw(); } else if (button.id === "take") {
      wakeAudio();
      waiting = sel;
      button.disabled = true;
      send("unlock", sel);
      // An answer that never comes doesn't leave the button dead.
      const asked = sel;
      setTimeout(() => { if (waiting === asked && !busy) { waiting = null; if (open) drawPanel(); } }, 4000);
    } else if (button.id === "drop") {
      if (!asking) { asking = true; drawPanel(); } else { asking = false; send("give-back", sel); }
    } else if (button.id === "second") send("second-self", sel);
  });
  $("list").addEventListener("click", (event) => { const row = event.target.closest("[data-id]"); if (row) pick(Number(row.dataset.id)); });
  $("nav").innerHTML = `<button type="button" data-s="" aria-label="Whole web" style="--c:#f3dfae">${image(HEART)}<span>Whole web</span></button>${KEYS.map((key) => `<button type="button" data-s="${key}" aria-label="${esc(SIDES[key].name)}" style="--c:${SIDES[key].colour}"><img alt="" src="${data.nav[key]}"><span>${esc(SIDES[key].name)}</span></button>`).join("")}`;
  $("nav").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (list && button.dataset.s) root.getElementById(`l-${button.dataset.s}`).scrollIntoView(); else go(button.dataset.s);
  });
  $("b-list").addEventListener("click", () => { if (busy) return; list = !list; panel = "perk"; sel = null; draw(); });
  $("b-power").addEventListener("click", () => { if (busy) return; panel = panel === "power" ? "perk" : "power"; draw(); });
  $("shut").addEventListener("click", () => hide());
  // The game listens for these on the page: while the web is open they are its own.
  for (const name of ["pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "mousemove", "touchstart", "touchend", "touchmove", "click", "wheel", "contextmenu"]) host.addEventListener(name, (event) => event.stopPropagation(), { passive: true });
  window.addEventListener("keydown", (event) => {
    if (!open) return;
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); if (sel !== null || list || panel === "power") { sel = null; list = false; panel = "perk"; draw(); } else hide(); }
  }, true);
  window.addEventListener("resize", () => { if (open && !busy) draw(); });
  const mount = () => (document.body ? document.body.appendChild(host) : requestAnimationFrame(mount));
  mount();
  return { show, hide };
};
