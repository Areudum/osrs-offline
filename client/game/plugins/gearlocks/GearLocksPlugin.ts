import { GameState } from "@runelite/api/GameState";
import type { GameStateChanged, PluginMessage } from "@runelite/api/events";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import { applyGearLocksMessage, clearLockedItems, type GearLocksMessage } from "../../../ui/item/lockedItems";

const CHANNEL = "gear-locks";

/**
 * Idle World gear locks: the server's GearLockBadges plugin sends the items the player can't wear
 * until they defeat a boss; item icons then draw a padlock and their examine names the boss.
 * Other worlds send nothing, so nothing is drawn.
 */
export class GearLocksPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Gear Locks",
        description: "Marks boss gear the world says you can't wear yet with a padlock.",
        hidden: true,
        configKey: "gearlocksplugin",
    };

    private readonly client = inject<OsrsClient>(CLIENT_TOKEN);

    onPluginMessage(event: PluginMessage): void {
        if (event.channel !== CHANNEL) return;
        if (applyGearLocksMessage(event.data as GearLocksMessage)) this.redraw();
    }

    onGameStateChanged(event: GameStateChanged): void {
        const state = event.getGameState();
        if (state !== GameState.LOGIN_SCREEN && state !== GameState.HOPPING) return;
        if (clearLockedItems()) this.redraw();
    }

    protected async shutDown(): Promise<void> {
        if (clearLockedItems()) this.redraw();
    }

    private redraw(): void {
        this.client?.widgetManager?.invalidateAll?.();
    }
}
