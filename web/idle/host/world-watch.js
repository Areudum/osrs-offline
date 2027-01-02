/**
 * Notices when one of the page's two workers stopped for good: the world's (the game stands still)
 * or the map builder's (the world stays black). iOS can end or starve a worker and leave the page
 * up, and nothing tells the page. Runs in the page; idle-host.js saves and loads the page again.
 *
 * Silence only counts while the page is in front and its own timers run, one tick's worth at a
 * time: a phone that slept, or a page that was put away, has missed nothing. The limits are far
 * above the longest work either does in one go (paying a day away, building a busy map square).
 *
 * Plain script in the page (window.IdleWorldWatch) and a CommonJS module for the tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.IdleWorldWatch = api;
})(typeof self !== "undefined" ? self : this, () => {
  const TICK_MS = 5_000;
  const SILENT_MS = 60_000;
  /** Reloads that didn't help must not go on for ever. */
  const MAX_RELOADS = 3;
  const RELOADS_WITHIN_MS = 10 * 60_000;

  /**
   * `visible()`: the page is in front. `watched()`: names of the workers to watch now. `ping(name)`:
   * asks one for an answer, which the page passes on with heard(name). `dead(name)`: called once.
   * `reloads`: { read() -> [times], write(times) }, kept across page loads.
   */
  function createWatch({ visible, watched, ping, dead, reloads, now = Date.now }) {
    const silent = new Map(); // name -> ms in front without a word
    let over = false;
    const heard = (name) => { silent.set(name, 0); };
    const tick = () => {
      if (over) return;
      if (!visible()) { silent.clear(); return; }
      const names = watched();
      for (const name of silent.keys()) if (!names.includes(name)) silent.delete(name);
      for (const name of names) {
        const ms = silent.has(name) ? silent.get(name) + TICK_MS : 0;
        silent.set(name, ms);
        if (ms >= SILENT_MS) {
          const recent = reloads.read().filter((t) => now() - t < RELOADS_WITHIN_MS);
          over = true;
          if (recent.length >= MAX_RELOADS) { console.error(`[idle-watch] no answer from the ${name}; already reloaded ${recent.length} times`); return; }
          reloads.write([...recent, now()]);
          dead(name);
          return;
        }
        ping(name);
      }
    };
    return { tick, heard };
  }

  return { createWatch, TICK_MS, SILENT_MS, MAX_RELOADS, RELOADS_WITHIN_MS };
});
