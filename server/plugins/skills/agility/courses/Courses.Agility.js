/** Every agility course, in ascending level order (the custom AFK zone track first). */
const COURSES = [
  // Custom: first, so its placed copies of the Gnome course's locs (which match anywhere) win.
  require("./AfkZone.Agility"),
  require("./GnomeStronghold.Agility"),
  require("./ShayzienBasic.Agility"),
  require("./DraynorRooftop.Agility"),
  require("./AlKharidRooftop.Agility"),
  require("./VarrockRooftop.Agility"),
  require("./AgilityPyramid.Agility"),
  require("./BarbarianOutpost.Agility"),
  require("./CanifisRooftop.Agility"),
  require("./ShayzienAdvanced.Agility"),
  require("./ApeAtoll.Agility"),
  require("./FaladorRooftop.Agility"),
  require("./ColossalWyrmBasic.Agility"),
  require("./WildernessCourse.Agility"),
  require("./SeersRooftop.Agility"),
  require("./Werewolf.Agility"),
  require("./ColossalWyrmAdvanced.Agility"),
  require("./PollnivneachRooftop.Agility"),
  require("./PrifddinasRooftop.Agility"),
  require("./RellekkaRooftop.Agility"),
  require("./ArdougneRooftop.Agility"),
];

module.exports = { COURSES };
