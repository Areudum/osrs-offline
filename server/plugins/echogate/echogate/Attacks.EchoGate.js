"use strict";
/**
 * The Echoes' extra attacks (custom, Idle World): tiles near you are marked by a shadow and blow up
 * 4 ticks later on whoever still stands there, whatever is prayed. One rule for every boss, "leave the
 * marked tiles", in four shapes (data/echo-gate.json `attacks`: before and after half its hitpoints):
 *   rain   your tile and a few around it      cross  lines through you: step off them diagonally
 *   chase  your tile, again and again: walk   ring   the tiles around you: stand still inside
 * Bosses whose Echo has recorded attacks of its own (the smoke devil, Amoxliatl) have none of these.
 */
const Gate = require("./Gate.EchoGate");
const Access = require("../../modes/echobosses/Access.EchoBosses");

const LAST_FORMS = new Set(["air", "dusk-final"]);
const HIT_WORDS = "You're caught in the blast.";

let api;
let core;
const fights = new Map(); // player -> Fight

const between = ([low, high], random = Math.random) => low + Math.floor(random() * (high - low + 1));

/** The marked tiles, as offsets from the player: a list per volley (one, or `marks` for a chase). */
function shape(attack, random = Math.random) {
  const steps = (reach) => Array.from({ length: reach }, (_, index) => index + 1);
  if (attack.pattern === "cross") return [[[0, 0], ...steps(attack.reach).flatMap((n) => [[n, 0], [-n, 0], [0, n], [0, -n]])]];
  if (attack.pattern === "ring") return [[-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => [x, y])).filter(([x, y]) => x || y)];
  if (attack.pattern === "chase") return Array.from({ length: attack.marks }, () => [[0, 0]]);
  const around = [];
  for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) if (x || y) around.push([x, y]);
  const tiles = [[0, 0]];
  while (tiles.length < attack.tiles) tiles.push(...around.splice(Math.floor(random() * around.length), 1));
  return [tiles];
}

class Fight {
  constructor(player, boss, token) {
    Object.assign(this, { player, boss, token, npcs: new Set(), roles: new Set(), tick: 0, next: Gate.DATA.telegraph.firstAfter, queue: [], stopped: false });
  }

  /** Past half: its last form, or under half of what its bodies have together. */
  secondHalf() {
    if ([...this.roles].some((role) => LAST_FORMS.has(role))) return true;
    const all = [...this.npcs];
    const most = all.reduce((sum, npc) => sum + npc.getMaxHitpoints(), 0);
    return all.reduce((sum, npc) => sum + Math.max(0, npc.getHitpoints()), 0) * 2 < most;
  }

  over() {
    return this.stopped || fights.get(this.player) !== this || this.player.isRegistered?.() === false || this.player.getHitpoints() <= 0;
  }

  /** The first blast waits until the boss and you are at it: no hits while you still walk up or drink your potions. */
  begun() {
    return [...this.npcs].some((npc) => npc.getHitpoints() < npc.getMaxHitpoints() || (npc.getInteractingMobile?.() === this.player && this.near(npc)));
  }

  process() {
    if (!this.started && !(this.started = this.begun())) return;
    this.tick++;
    for (const entry of this.queue.filter(({ at }) => at <= this.tick)) entry.run();
    this.queue = this.queue.filter(({ at }) => at > this.tick);
    if (this.tick < this.next || ![...this.npcs].some((npc) => npc.getHitpoints() > 0 && this.near(npc))) return;
    const attack = this.boss.attacks[this.secondHalf() ? 1 : 0];
    this.next = this.tick + attack.every;
    shape(attack).forEach((tiles, volley) => this.at(volley * 2, () => this.mark(tiles, attack)));
  }

  near(npc) {
    return npc.getPrivateArea?.() === this.player.getPrivateArea?.() && npc.getLocation().getDistance(this.player.getLocation()) <= 20;
  }

  at(ticks, run) {
    if (ticks <= 0) run(); else this.queue.push({ at: this.tick + ticks, run });
  }

  mark(offsets, attack) {
    const { Graphic, Location, RegionManager } = core;
    const at = this.player.getLocation();
    const area = this.player.getPrivateArea?.() ?? null;
    const tiles = offsets.map(([x, y]) => new Location(at.getX() + x, at.getY() + y, at.getZ())).filter((tile) => !RegionManager.blocked(tile, area));
    const sender = this.player.getPacketSender();
    for (const tile of tiles) sender.sendGraphic(new Graphic(spotanim(Gate.DATA.telegraph.shadow)), tile);
    this.at(Gate.DATA.telegraph.ticks, () => {
      for (const tile of tiles) sender.sendGraphic(new Graphic(spotanim(Gate.DATA.impacts[this.boss.impact])), tile);
      if (this.over() || !tiles.some((tile) => tile.equals(this.player.getLocation()))) return;
      const damage = between(attack.damage);
      this.player.getCombat().getHitQueue().addPendingDamage([new core.HitDamage(damage, core.HitMask.RED)]);
      this.player.sendMessage(HIT_WORDS);
    });
  }
}

const spotanim = (name) => core.CacheDefinitions.getSpotanimId(name);

/** "echo-boss:dressed": an Echo's body appeared or changed form. It gets the gate's hitpoints, and the fight its attacks. */
function dressed({ player, boss: key, role, npc, token, fresh }) {
  const boss = Gate.byKey(key);
  if (!boss || !Access.inIdleWorld(player)) return;
  if (boss.hp !== 1) {
    npc.setMaxHitpoints(Math.round(npc.getMaxHitpoints() * boss.hp));
    if (fresh) npc.setHitpoints(npc.getMaxHitpoints());
  }
  let fight = fights.get(player);
  if (fight?.token !== token) {
    if (fight) fight.stopped = true;
    fight = new Fight(player, boss, token);
    fights.set(player, fight);
    Gate.say(player, boss.warn);
    if (boss.attacks.length) run(fight);
  }
  fight.npcs.add(npc);
  fight.roles.add(role);
}

function run(fight) {
  core.TaskManager.submit(new (class extends core.Task {
    constructor() { super(1, null, false); }
    execute() {
      if (fight.over()) { this.stop(); return; }
      fight.process();
    }
  })());
}

function stop({ player, token }) {
  const fight = fights.get(player);
  if (!fight || (token && fight.token !== token)) return;
  fight.stopped = true;
  fights.delete(player);
}

function attach(pluginApi) {
  api = pluginApi;
  core = api.core;
  api.onCustomEvent("echo-boss:dressed", dressed);
  api.onCustomEvent("echo-boss:credited", stop);
  api.onCustomEvent("echo-boss:release", stop);
  api.onPlayerLogout(({ player }) => stop({ player }));
}

module.exports = { attach, shape, fights };
