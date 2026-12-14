import { ConfigChanged } from "@runelite/api/events";
import { ConfigGroup, ConfigItem } from "@runelite/client/config/ConfigItem";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import type { ClientPlugin } from "../ClientPluginManager";
import { send } from "../../../network/ServerConnection";

/**
 * Save sync setup (the server side is server/plugins/persistence/SaveSync.plugin.js): the repo
 * and access key are pasted here, where the chat's 80-character limit does not apply (a GitHub
 * fine-grained key is longer). Once logged in, they go to the server over plugin message
 * "save-sync:setup"; the key field is then cleared, so the key is only kept by the server.
 */
export const SaveSyncConfig = ConfigGroup("savesync", {
    repo: ConfigItem({
        name: "Repo",
        description: "Your private GitHub repo for saves, as owner/name (for example myname/osrs-saves).",
        position: 0,
        default: "",
    }),
    accessKey: ConfigItem({
        name: "Access key",
        description:
            "Paste the GitHub access key for that repo. It is sent to this device's game server and then cleared from here. ::savesync shows whether sync works; ::savesync off stops it.",
        position: 1,
        secret: true,
        default: "",
    }),
});

export class SaveSyncPlugin extends Plugin implements ClientPlugin {
    static descriptor: PluginDescriptor = {
        name: "Save sync",
        description: "Same character on the Steam Deck and the iPhone: set up the private GitHub repo that carries your save.",
        tags: ["save", "sync", "cloud", "github", "phone", "deck", "backup"],
        configKey: "savesyncplugin",
    };
    static config = SaveSyncConfig;

    private readonly client: OsrsClient;
    private readonly configManager?: ConfigManager;
    private pending?: { repo: string; token: string };

    constructor(client?: OsrsClient) {
        super();
        this.client = client ?? inject<OsrsClient>(CLIENT_TOKEN);
        try {
            this.configManager = inject(ConfigManager);
        } catch {}
    }

    onConfigChanged(event: ConfigChanged): void {
        if (event.getGroup() !== SaveSyncConfig.group) return;
        const config = this.configManager?.getConfig(SaveSyncConfig);
        const repo = String(config?.repo() ?? "").trim();
        const token = String(config?.accessKey() ?? "").trim();
        if (!repo || !token) return;
        // The Idle World's page syncs its saves itself (web/idle/host/save-sync.js) and keeps the
        // key on this device: it goes there, never to the world.
        const pageSync = (globalThis as any).__idleWorld?.saveSync;
        if (pageSync && typeof pageSync.configure === "function") {
            try {
                pageSync.configure(repo, token);
            } catch {}
            this.clearKey();
            pageSync.open?.();
            return;
        }
        this.pending = { repo, token };
        this.trySend();
    }

    onClientTick(): void {
        if (this.pending) this.trySend();
    }

    private trySend(): void {
        if (!this.pending || !this.client.isLoggedIn()) return;
        const { repo, token } = this.pending;
        this.pending = undefined;
        try {
            send({ type: "plugin_message", payload: { channel: "save-sync:setup", data: { repo, token } } } as any);
        } catch {
            this.pending = { repo, token };
            return;
        }
        // Kept only by the server from here on.
        this.clearKey();
    }

    private clearKey(): void {
        try {
            this.configManager?.setConfiguration(SaveSyncConfig.group, "accessKey", "");
        } catch {}
    }
}
