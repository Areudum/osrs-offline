import { createElement, lazy, type ReactNode } from "react";

import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import type { ClientPlugin } from "../ClientPluginManager";
import { mobileHudScale } from "../../widgets/MobileHudLayout";
import { isMobilePortraitLayoutActive } from "../portraitmode/PortraitLayout";
import { getTouchModes, setTouchMode, subscribeTouchModes } from "../../input/touchModes";
import { haptic } from "../../input/haptics";
import { sendChat } from "../../../network/ServerConnection";
import { SETTINGS_MOBILE_TAPTODROP_ENABLED } from "@runelite/api/gameval/VarbitID";

const TouchHotkeys = lazy(() => import("./TouchHotkeys"));

export type HotkeyId = "hub" | "drop" | "singleTap" | "plugins";

export type TouchHotkeysUiState = {
    visible: boolean;
    portrait: boolean;
    scale: number;
    tapToDrop: boolean;
    singleTap: boolean;
    pluginsOpen: boolean;
};

/** Phones and tablets: a coarse pointer without hover. ?touch=1 / ?touch=0 override, as for the joystick. */
function detectTouchDevice(): boolean {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get("touch") === "0") return false;
    if (params.get("touch") === "1") return true;
    return typeof window.matchMedia === "function"
        && window.matchMedia("(pointer: coarse)").matches
        && window.matchMedia("(hover: none)").matches;
}

/**
 * The touch hotkey bar (OSRS Mobile has one too): a column of buttons on the left edge.
 *   Menu     the hub menu (as Tab on the Deck, or ::menu)
 *   Drop     tap-to-drop: a tap on an inventory item drops it (game/input/touchModes.ts)
 *   1-Tap    single-tap mode: a tap opens the options menu
 *   Plugins  shows or hides the plugin toolbar, which starts hidden on touch screens so the
 *            game gets the width back (its panels still open from "Configure" entries)
 */
export class TouchHotkeysPlugin extends Plugin implements ClientPlugin {
    static descriptor: PluginDescriptor = {
        name: "Touch Hotkeys",
        description: "Hotkey bar for touch screens: hub menu, tap-to-drop, single-tap mode and the plugin toolbar.",
        tags: ["input", "mobile", "hotkeys"],
        configKey: "touchhotkeysplugin",
    };

    private readonly client: OsrsClient;
    private readonly touchDevice = detectTouchDevice();
    private readonly listeners = new Set<() => void>();
    private uiState: TouchHotkeysUiState = {
        visible: false, portrait: false, scale: 1, tapToDrop: false, singleTap: false, pluginsOpen: false,
    };
    private uiKey = "";
    private toolbarTucked = false;
    private unsubscribeModes?: () => void;

    constructor(client?: OsrsClient) {
        super();
        this.client = client ?? inject<OsrsClient>(CLIENT_TOKEN);
    }

    async startUp(): Promise<void> {
        // Only on a change of the hotkey, so the game's own settings menu can still switch it.
        this.unsubscribeModes = subscribeTouchModes(() => {
            this.syncNativeTapToDrop(getTouchModes().tapToDrop);
            this.publish();
        });
    }

    async shutDown(): Promise<void> {
        this.unsubscribeModes?.();
        this.unsubscribeModes = undefined;
        setTouchMode("tapToDrop", false);
        setTouchMode("singleTap", false);
        this.publish();
    }

    renderHud(): ReactNode {
        return createElement(TouchHotkeys, { plugin: this });
    }

    onClientTick(): void {
        // The toolbar starts tucked away once per session on touch screens.
        if (this.touchDevice && !this.toolbarTucked && this.client.isLoggedIn()) {
            this.toolbarTucked = true;
            try {
                this.client.sidebar?.setCollapsed(true);
            } catch {}
        }
        this.publish();
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    getUiState(): TouchHotkeysUiState {
        return this.uiState;
    }

    press(id: HotkeyId): void {
        haptic("tap");
        const modes = getTouchModes();
        if (id === "hub") sendChat("::menu", "public", 0);
        else if (id === "drop") setTouchMode("tapToDrop", !modes.tapToDrop);
        else if (id === "singleTap") setTouchMode("singleTap", !modes.singleTap);
        else if (id === "plugins") {
            try {
                this.client.sidebar?.toggleCollapsed();
            } catch {}
        }
        this.publish();
    }

    private pluginsOpen(): boolean {
        try {
            return !(this.client.sidebar as any)?.getState?.().collapsed;
        } catch {
            return false;
        }
    }

    /**
     * The mobile gameframe's own tap-to-drop (varbit 16111, read by the cache's inventory scripts,
     * which put Drop first and handle the items that have another shift action), kept in step
     * with the hotkey. widgets/menu/utils.ts applies the same order as a fallback.
     */
    private syncNativeTapToDrop(on: boolean): void {
        try {
            const settings = (this.client as any).settings;
            if (settings) settings.tapToDrop = on;
            const vars = (this.client as any).varManager;
            if (vars && (vars.getVarbit?.(SETTINGS_MOBILE_TAPTODROP_ENABLED) ?? -1) !== (on ? 1 : 0)) {
                vars.setVarbit?.(SETTINGS_MOBILE_TAPTODROP_ENABLED, on ? 1 : 0);
            }
        } catch {}
    }

    private publish(): void {
        const modes = getTouchModes();
        const visible = this.isEnabled() && this.touchDevice && this.client.isLoggedIn();
        const portrait = isMobilePortraitLayoutActive();
        const scale = mobileHudScale(this.client.widgetManager?.rootInterface,
            this.client.renderer?.canvas?.clientWidth ?? 0, this.client.widgetManager?.canvasWidth);
        const pluginsOpen = this.pluginsOpen();
        const key = JSON.stringify([visible, portrait, scale, modes.tapToDrop, modes.singleTap, pluginsOpen]);
        if (key === this.uiKey) return;
        this.uiKey = key;
        this.uiState = { visible, portrait, scale, tapToDrop: modes.tapToDrop, singleTap: modes.singleTap, pluginsOpen };
        for (const listener of [...this.listeners]) {
            try {
                listener();
            } catch (err) {
                console.warn("[touch-hotkeys] listener failed", err);
            }
        }
    }
}
