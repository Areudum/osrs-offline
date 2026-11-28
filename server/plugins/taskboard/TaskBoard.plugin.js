/**
 * Task board (custom, not OSRS): three daily and three weekly tasks across skilling, slayer and
 * bossing, each paying its own tokens, some of the others and coins (::tasks). Also the luck stat
 * (::luck): every drop-rate boost the player has, added up in one place ("luck:report").
 */
const Tasks = require("./board/Tasks.TaskBoard");
const Interface = require("./board/Interface.TaskBoard");
const Luck = require("./board/Luck.TaskBoard");

module.exports = {
  name: "TaskBoard",
  description: "Daily and weekly tasks for skilling, slayer and bossing (::tasks), and the luck stat (::luck).",
  register(api) {
    Tasks.attach(api);
    Interface.attach(api);
    Luck.attach(api);
  },
};
