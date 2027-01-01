"use strict";

/**
 * Boss coach (custom, Idle World only): tile markers in every boss fight and a short lesson for each
 * boss. Markers.BossCoach.js draws the tiles, Lesson.BossCoach.js runs "Learn this boss",
 * data/*.json holds each boss's tiles and steps, and Tiles.js is what boss scripts call to light up
 * an attack before it lands. See README.md for adding a boss.
 */
const IdleWorld = require("../idleworld/IdleWorld");

function register(api) {
  if (!IdleWorld.active()) return;
  const Lesson = require("./coach/Lesson.BossCoach");
  const Markers = require("./coach/Markers.BossCoach");
  Markers.attach(api, { lesson: Lesson.lessonOf });
  Lesson.attach(api);
}

module.exports = {
  name: "BossCoach",
  description: "Idle World only: tile markers in every boss fight (where to stand, where to go, what is about to land) and a short practice lesson for each boss.",
  register,
};
