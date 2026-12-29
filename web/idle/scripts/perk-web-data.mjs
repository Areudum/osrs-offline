/**
 * What the perk web's page (host/perk-web.js) draws from: the perks and sides of the server's own
 * list (server/plugins/relics/data/relics.json), their pictures (host/perk-web.json) and the fonts.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "../../..");
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const font = (name) => `data:font/ttf;base64,${fs.readFileSync(path.join(REPO, "client/media", name)).toString("base64")}`;

export function perkWebData() {
  const { sides, perks } = json(path.join(REPO, "server/plugins/relics/data/relics.json"));
  const { icons, nav, fx } = json(path.join(HERE, "../host/perk-web.json"));
  for (const { id, name } of perks) if (!icons[id]) throw new Error(`perk-web.json has no picture for ${name} (${id})`);
  return { sides, perks: perks.map(({ icon, ...perk }) => perk), icons, nav, fx, fonts: { plain: font("RuneScape-Plain-12.ttf"), bold: font("RuneScape-Bold-12.ttf") } };
}

export const perkWebScript = () => `window.IdlePerkWebData=${JSON.stringify(perkWebData()).replaceAll("</", "<\\/")};`;
