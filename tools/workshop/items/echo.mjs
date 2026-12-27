// What the Echo bosses leave behind (server/plugins/echogate): a cluster of violet crystal, for the forge's tier VI.
import { S } from "../trade/kit.mjs";

const DEEP = "#4b2f96", VIOLET = "#7a55d6", PALE = "#cdbcf7";
/** One splinter standing on its point: `r` wide, `h` tall, leaning `lean` degrees. */
const splinter = (r, h, colour, lean, x, z) => S.move(S.turn(S.gem([0, -h / 2, 0], r, h / 2, colour, 5), "z", lean), x, 0, z);
const cluster = () => S.join(splinter(10, 50, VIOLET, 6, 0, 0), splinter(8, 34, DEEP, -32, -8, 4), splinter(7, 30, PALE, 36, 9, -3));

export default [
  { key: "echo_shard", id: 56200, name: "Echo shard", examine: "Broken off something that wasn't quite there. The forge uses it for its last tier.", base: 1931, make: cluster, icon: { xan2d: 90, yan2d: 130 }, stats: { value: 1, stackable: true } },
];
