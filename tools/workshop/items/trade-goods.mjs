// What the caravans trade (server/plugins/trading): the shapes are in tools/workshop/trade/goods.mjs.
import GOODS from "../trade/goods.mjs";
import { S } from "../trade/kit.mjs";

// name: [id, examine, options]. Ids are never reused.
const POTION = { actions: ["Drink"], stackable: true };
const TREASURE = { tradeable: true };
const ITEMS = {
  "Pearls": [56100, "Money, if you live under the sea. Tidewarden's coin.", { stackable: true }],
  "Cinders": [56101, "Still warm. The desert kingdom's coin.", { stackable: true }],
  "Moonmarks": [56102, "Stamped by moonlight. The mage kingdom's coin.", { stackable: true }],
  "Sea glass": [56103, "The desert has sand but no sea. They pay well for this.", { stackable: true }],
  "Spices": [56104, "It's cold up north. The mages like it hot.", { stackable: true }],
  "Frost wax": [56105, "Burns under water. Sailors swear by it.", { stackable: true }],
  "Ranged overload": [56110, "Keeps Ranged at its highest boost for half an hour.", POTION],
  "Deepwater bait": [56111, "Smells terrible. Fish disagree.", { stackable: true }],
  "Drowned chest": [56112, "Something shifts inside.", { actions: ["Open"], stackable: true }],
  "Message in a bottle": [56113, "A buyer is looking for something.", { actions: ["Read"], stackable: true }],
  "Tide steel": [56114, "Folded under pressure. The forge can use this on ranged gear.", { stackable: true }],
  "Treasure net": [56115, "Catches more than fish."],
  "Crab pots": [56116, "The crabs do the fishing."],
  "Tide enchantment": [56117, "Every tenth hit strikes twice.", { stackable: true }],
  "Harbour seal": [56118, "Harbours open early for this."],
  "Giant oyster": [56119, "Feed it pearls. It makes more."],
  "Endless ranged flask": [56120, "It never runs dry.", { actions: ["Drink"] }],
  "Sea turtle": [56121, "Slow, but it never drops a crate."],
  "Melee overload": [56130, "Keeps Attack, Strength and Defence at their highest boost for half an hour.", POTION],
  "Herb burner": [56131, "Herbs in, knowledge out.", { actions: ["Burn"] }],
  "Djinn lamp": [56132, "One wish. Choose well.", { actions: ["Rub"], stackable: true }],
  "Smuggler's marker": [56133, "He'll know what it means.", { actions: ["Use-marker"], stackable: true }],
  "Ember": [56134, "A bar of fire that won't go out. The forge can use this on melee gear.", { stackable: true }],
  "Everburning coal": [56135, "Half the coal, all the heat."],
  "Sun King's hourglass": [56136, "The sand falls when you leave.", { actions: ["Turn"], stackable: true }],
  "Scarab miners": [56137, "They dig day and night."],
  "Ember enchantment": [56138, "Every hit leaves a burn that builds up.", { stackable: true }],
  "Forgemaster's contract": [56139, "The forge charges you less. Forever."],
  "Endless melee flask": [56140, "It never runs dry.", { actions: ["Drink"] }],
  "Fire camel": [56141, "Don't stand behind it."],
  "Magic overload": [56150, "Keeps Magic at its highest boost for half an hour.", POTION],
  "Prayer overload": [56151, "Slowly restores Prayer for half an hour.", POTION],
  "Frostfire potion": [56152, "Stops dragonfire and poison.", POTION],
  "Frostglass": [56153, "Never melts. The forge can use this on magic gear.", { stackable: true }],
  "Rune loom": [56154, "It weaves runes out of moonlight."],
  "Moonstone lens": [56155, "Shows the short way to every altar."],
  "Moon mirror": [56156, "Whatever looks in, comes out twice.", { actions: ["Copy"], stackable: true }],
  "Core prism": [56157, "Five small cores go in, one larger comes out.", { actions: ["Combine"] }],
  "Frost enchantment": [56158, "The first hit on each new enemy is a max hit.", { stackable: true }],
  "Potion still": [56159, "Drips prayer potions while you're away."],
  "Endless magic flask": [56160, "It never runs dry.", { actions: ["Drink"] }],
  "Frost elk": [56161, "It leaves no tracks."],
  "Endless overload": [56170, "All three flasks in one.", { actions: ["Drink"] }],
  "Drowned King's crown": [56171, "He won't need it any more. A collector would pay a fortune.", { ...TREASURE, value: 20_000_000 }],
  "Forge heart": [56172, "It beats when the forge is hot. Needed for the last forge upgrade.", { stackable: true }],
  "Twin-soul gem": [56173, "Lets one item hold two enchantments.", { stackable: true }],
  "Drowned King's goblet": [56174, "Still tastes of salt.", { ...TREASURE, value: 5_000_000 }],
  "Sun idol": [56175, "It never blinks.", { ...TREASURE, value: 5_000_000 }],
  "Moonstone orb": [56176, "It glows a little brighter at full moon.", { ...TREASURE, value: 10_000_000 }],
  "Drowned King's sceptre": [56177, "The tide used to listen to it.", { ...TREASURE, value: 10_000_000 }],
  "Frozen dragon egg": [56178, "Probably empty. Probably.", { ...TREASURE, value: 20_000_000 }],
  "Heart of the first sun": [56179, "Too bright to look at for long.", { ...TREASURE, value: 50_000_000 }],
  "The Throne Pearl": [56180, "Kings have sunk whole fleets for this.", { ...TREASURE, value: 50_000_000 }],
  "Fisher's tale": [56185, "The fish was THIS big. Teaches Fishing.", { actions: ["Study"], stackable: true }],
  "Camel feed": [56186, "Makes any animal walk faster. Your next caravan is back sooner.", { actions: ["Use-feed"], stackable: true }],
  "Smith's notes": [56187, "Hit it until it's flat. Teaches Smithing.", { actions: ["Study"], stackable: true }],
  "Apprentice's scroll": [56188, "Mostly doodles. Teaches Runecraft.", { actions: ["Study"], stackable: true }],
  "Lucky star": [56189, "Your next caravan surely finds something.", { actions: ["Use-star"], stackable: true }],
  "Old sea chart": [56190, "X marks a shorter way to Tidewarden."],
  "Captain's spyglass": [56191, "Your drivers see more of the road."],
  "Sun compass": [56192, "It points to the desert kingdom, and nowhere else."],
  "Merchant's scales": [56193, "They always tip a little your way."],
  "Star map": [56194, "The mages travel by night. Now you do too."],
  "Frozen lantern": [56195, "In its cold light, goods keep their price."],
};

const tall = (mesh) => Math.max(...[0, 1, 2].map((k) => Math.max(...mesh.vertices.map((v) => v[k])) - Math.min(...mesh.vertices.map((v) => v[k]))));
/** Machines and animals are drawn at world size: in the bag they're no bigger than anything else. */
const small = (mesh) => (tall(mesh) > 70 ? S.scale(mesh, 62 / tall(mesh)) : mesh);

export default GOODS.map(([name, , shape, icon]) => {
  const [id, examine, { actions, value = 1, ...stats } = {}] = ITEMS[name];
  return { key: `trade_${name.toLowerCase().replace(/'/g, "").replace(/[^a-z]+/g, "_")}`, id, name, examine, base: 1931, make: () => small(shape), icon, actions, stats: { value, ...stats } };
});
