import { GameState } from "@runelite/api/GameState";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import { getPrestigeRanks } from "../../../common/gamemode/GamemodeContentStore";
import { FONT_PLAIN_11 } from "../../../ui/fonts";
import { drawTextGL } from "../../../widgets/components/TextRenderer";
import type { OsrsClient } from "../../OsrsClient";
import type { WidgetOverlay, WidgetOverlayDrawContext } from "../ClientPluginManager";

/** The skills tab (interface 320). */
const STATS_GROUP = 320;
/** The server's prestige gold (its rarity scale's Legendary orange). */
const RANK_COLOUR = 0xff981f;

type Cell = { rank: number; x: number; y: number; w: number; h: number };

/**
 * Ours: each skill's prestige rank on the skills tab, a small "P3" in the corner of its cell. The
 * server sends the ranks ("prestigeRanks" content data, plugins/prestige Perks.Prestige.js) at
 * login and after every prestige.
 */
export class PrestigeRanksPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Prestige Ranks",
        description: "Show each skill's prestige rank on the skills tab",
        tags: ["prestige", "skills", "overlay"],
        enabledByDefault: true,
        configKey: "prestigeranksplugin",
    };

    private readonly osrsClient: OsrsClient;

    readonly widgetOverlay: WidgetOverlay = {
        signature: () => {
            const cells = this.cells();
            return cells.length ? JSON.stringify(cells) : "";
        },
        draw: (context) => this.draw(context),
    };

    constructor(osrsClient?: OsrsClient) {
        super();
        this.osrsClient = osrsClient ?? inject<OsrsClient>(CLIENT_TOKEN);
    }

    /** The visible skill cells that have a prestige rank, in device pixels. */
    private cells(): Cell[] {
        const client: any = this.osrsClient;
        const manager = client?.widgetManager;
        const ranks = getPrestigeRanks();
        if (!this.isStarted() || ranks.size === 0 || !manager || client.gameState !== GameState.LOGGED_IN) return [];
        const cells: Cell[] = [];
        for (const widget of manager.getWidgetsForGroup?.(STATS_GROUP) ?? []) {
            const uid = widget?.uid;
            if (typeof uid !== "number" || (uid >>> 16) !== STATS_GROUP) continue;
            const rank = ranks.get(uid & 0xffff);
            if (!rank || manager.isEffectivelyHidden?.(uid)) continue;
            const { _absX: x, _absY: y, _absWidth: w, _absHeight: h } = widget as any;
            if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) cells.push({ rank, x, y, w, h });
        }
        return cells;
    }

    private draw(context: WidgetOverlayDrawContext): { x: number; y: number; w: number; h: number }[] {
        const rects = [];
        for (const cell of this.cells()) {
            // A skill cell is 62x32 layout units; the rank sits in its lower-left corner, over the icon.
            const scale = cell.h / 32;
            const w = 24 * scale;
            const h = 12 * scale;
            const x = cell.x + 1 * scale;
            const y = cell.y + cell.h - h;
            drawTextGL(context.renderer, context.fontLoader, `P${cell.rank}`, x, y, w, h, FONT_PLAIN_11, RANK_COLOUR,
                0, 2, true, 1, undefined, scale, scale);
            rects.push({ x, y, w, h });
        }
        return rects;
    }
}
