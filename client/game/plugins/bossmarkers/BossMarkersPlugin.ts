import { GameState } from "@runelite/api/GameState";
import type { GameStateChanged, PluginMessage } from "@runelite/api/events";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import { ClientState } from "../../ClientState";
import type { OsrsClient } from "../../OsrsClient";
import { toLocalInstance, type InstanceScene } from "../../scene/worldPoint";

const CHANNEL = "boss-markers";

type Tile = [number, number, number];
type Look = { slot: number; rgb: number; thickness: number; alpha: number };
/** TileHighlightManager's always-on-top flag: over planks, rubble and bodies, as RuneLite's markers are. */
const ON_TOP = 0x10;
type Live = { id: number; kind: string; ticks: number; tiles: Tile[] };
export type BossMarkersMessage = {
    fixed?: { stand?: Tile[]; next?: Tile[]; avoid?: Tile[] };
    show?: Live[];
    clear?: number[];
};

const GREEN = 0x3ddc5a;
const BLUE = 0x3fa9ff;
const RED = 0xff3326;
/** Bottom to top: a tile with two markers shows the later one. Live ones are fuller than fixed. */
const LOOKS: Record<string, Look> = {
    stand: { slot: 60011, rgb: GREEN, thickness: 2, alpha: 12 },
    avoid: { slot: 60012, rgb: RED, thickness: 2, alpha: 12 },
    next: { slot: 60013, rgb: BLUE, thickness: 2, alpha: 20 },
    safe: { slot: 60014, rgb: GREEN, thickness: 3, alpha: 28 },
    go: { slot: 60015, rgb: BLUE, thickness: 3, alpha: 28 },
    danger: { slot: 60016, rgb: RED, thickness: 3, alpha: 32 },
};
const ORDER = Object.keys(LOOKS);

const pack = ([x, y, plane]: Tile) => ((plane & 3) << 28) | ((x & 0x3fff) << 14) | (y & 0x3fff);
const isTile = (tile: unknown): tile is Tile =>
    Array.isArray(tile) && tile.length >= 3 && tile.slice(0, 3).every((v) => Number.isInteger(v) && v >= 0 && v <= 0x3fff);
const tilesIn = (value: unknown): Tile[] => (Array.isArray(value) ? value.filter(isTile) : []);

/**
 * Idle World boss tiles: the server's BossCoach plugin sends where to stand, where to go next and
 * where an attack is about to land; they're drawn on the ground. Green: stand here. Blue: go here
 * next. Red: stay off. Other worlds send nothing, so nothing is drawn.
 */
export class BossMarkersPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Boss Markers",
        description: "Draws the world's boss fight tiles: where to stand, where to go and what to dodge.",
        hidden: true,
        configKey: "bossmarkersplugin",
    };

    private readonly client = inject<OsrsClient>(CLIENT_TOKEN);
    private fixed: Record<"stand" | "next" | "avoid", Tile[]> = { stand: [], next: [], avoid: [] };
    private live: Live[] = [];
    private sceneTemplates: InstanceScene["templates"] = null;
    private sceneBase = "";

    onPluginMessage(event: PluginMessage): void {
        if (event.channel !== CHANNEL) return;
        const message = (event.data ?? {}) as BossMarkersMessage;
        if (message.fixed) {
            this.fixed = { stand: tilesIn(message.fixed.stand), next: tilesIn(message.fixed.next), avoid: tilesIn(message.fixed.avoid) };
        }
        for (const marker of message.show ?? []) {
            if (!LOOKS[marker?.kind]) continue;
            // One tick longer than it takes to land: the message and the hit share the last tick.
            this.live.push({ id: marker.id, kind: marker.kind, ticks: Math.max(1, marker.ticks | 0), tiles: tilesIn(marker.tiles) });
        }
        if (message.clear?.length) this.live = this.live.filter((marker) => !message.clear!.includes(marker.id));
        this.draw();
    }

    onGameTick(): void {
        let changed = false;
        if (this.live.length > 0) {
            for (const marker of this.live) marker.ticks--;
            const left = this.live.filter((marker) => marker.ticks >= 0);
            changed = left.length !== this.live.length;
            this.live = left;
        }
        // A new scene or instance: the fixed tiles are somewhere else in it.
        const base = `${ClientState.inInstance}:${ClientState.baseX},${ClientState.baseY}`;
        if (base !== this.sceneBase || this.scene().templates !== this.sceneTemplates) changed = true;
        if (changed) this.draw();
    }

    onGameStateChanged(event: GameStateChanged): void {
        const state = event.getGameState();
        if (state === GameState.LOGIN_SCREEN || state === GameState.HOPPING) this.forget();
    }

    protected async shutDown(): Promise<void> {
        this.forget();
    }

    private forget(): void {
        this.fixed = { stand: [], next: [], avoid: [] };
        this.live = [];
        this.draw();
    }

    private scene(): InstanceScene {
        return { templates: ClientState.inInstance ? ClientState.instanceTemplateChunks : null, baseX: ClientState.baseX, baseY: ClientState.baseY };
    }

    private draw(): void {
        const manager = this.client?.tileHighlightManager;
        if (!manager) return;
        const scene = this.scene();
        this.sceneTemplates = scene.templates;
        this.sceneBase = `${ClientState.inInstance}:${ClientState.baseX},${ClientState.baseY}`;
        const kindOf = new Map<number, string>();
        const rank = (kind: string) => ORDER.indexOf(kind);
        const put = (kind: string, tile: Tile) => {
            const key = pack(tile);
            const before = kindOf.get(key);
            if (before === undefined || rank(kind) >= rank(before)) kindOf.set(key, kind);
        };
        for (const kind of ["stand", "avoid", "next"] as const) {
            for (const [x, y, plane] of this.fixed[kind]) {
                for (const at of toLocalInstance(scene, { x, y, plane })) put(kind, [at.x, at.y, at.plane]);
            }
        }
        for (const marker of this.live) for (const tile of marker.tiles) put(marker.kind, tile);
        for (const kind of ORDER) {
            const look = LOOKS[kind];
            manager.clear(look.slot);
            manager.configure(look.slot, look.rgb, look.thickness, look.alpha, ON_TOP);
        }
        for (const [key, kind] of kindOf) manager.set(key, LOOKS[kind].slot, 0);
    }
}
