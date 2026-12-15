import { createElement, lazy, type ReactNode } from "react";

import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import type { ClientPlugin } from "../ClientPluginManager";
import { mobileHudScale } from "../../widgets/MobileHudLayout";
import {
    PORTRAIT_COMPONENTS,
    PORTRAIT_COVER_TOP,
    isMobilePortraitLayoutActive,
    setPortraitModalHeight,
    setPortraitModalCoversChat,
} from "../portraitmode/PortraitLayout";
import { ConfigChanged } from "@runelite/api/events";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { getCustomInterface } from "../../../common/gamemode/GamemodeContentStore";
import { send } from "../../../network/ServerConnection";
import { setMobileInterfaceScalingPercent } from "../../../ui/UiScale";
import { setTouchMenuSpacing } from "../../../widgets/gl/choose-option";
import { openConfiguration } from "@runelite/client/plugins/config/configurationRequests";
import { HOTKEY_SCALE, PhoneLayoutConfig, WindowSize, type HotkeySizeValue, type WindowSizeValue } from "./PhoneLayoutConfig";
import { getTouchModes, setTouchMode, subscribeTouchModes } from "../../input/touchModes";
import { haptic } from "../../input/haptics";
import { sendChat } from "../../../network/ServerConnection";
import { SETTINGS_MOBILE_TAPTODROP_ENABLED } from "@runelite/api/gameval/VarbitID";

const TouchHotkeys = lazy(() => import("./TouchHotkeys"));

/** The cache's main modal height; our windows are drawn for it. */
const NORMAL_MODAL_HEIGHT = 334;
/** Layout px kept free under a full-height window upright, for the hotkey row above the inventory. */
const HOTKEY_ROW_RESERVE = 92;

export type HotkeyId = "hub" | "drop" | "singleTap" | "plugins" | "home";

/** Taps in a row on Hub (each within HOME_TAP_GAP_MS of the last) that take you to the hub at once. */
export const HOME_TAPS = 3;
export const HOME_TAP_GAP_MS = 700;

/** The Idle World's page (web/idle/host/idle-host.js) offers the instant hub teleport. */
function idleWorldHub(): (() => void) | null {
    const hub = typeof window !== "undefined" ? (window as any).__idleWorld?.hubNow : null;
    return typeof hub === "function" ? hub : null;
}

export type TouchHotkeysUiState = {
    visible: boolean;
    portrait: boolean;
    scale: number;
    /** The Hotkey bar size setting's factor, on top of the HUD scale. */
    buttonScale: number;
    tapToDrop: boolean;
    singleTap: boolean;
    pluginsOpen: boolean;
    /** The Hub button: shown in the Idle World; taps still needed while a triple tap is under way (0: none). */
    home: boolean;
    homeLeft: number;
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
 * Phone layout: the touch hotkey bar (OSRS Mobile has one too) and the phone settings
 * (PhoneLayoutConfig: interface size, window size upright, hotkey bar size, menu spacing).
 * The bar is a column of buttons on the left edge (a row above the inventory upright):
 *   Menu     the hub menu (as Tab on the Deck, or ::menu)
 *   Drop     tap-to-drop: a tap on an inventory item drops it (game/input/touchModes.ts)
 *   1-Tap    single-tap mode: a tap opens the options menu
 *   Settings opens the plugin toolbar on these Phone layout settings, or hides it again; the
 *            toolbar starts hidden on touch screens so the game gets the width back
 */
export class TouchHotkeysPlugin extends Plugin implements ClientPlugin {
    static descriptor: PluginDescriptor = {
        name: "Phone layout",
        description:
            "Hotkey bar for touch screens (hub menu, tap-to-drop, single-tap mode, plugin toolbar) and phone sizes: interface, windows upright, hotkey bar, options menu.",
        tags: ["input", "mobile", "hotkeys", "phone", "size", "scale", "portrait"],
        configKey: "touchhotkeysplugin",
    };

    static config = PhoneLayoutConfig;

    private readonly client: OsrsClient;
    private readonly configManager?: ConfigManager;
    private settings = {
        interfaceSize: 400, windowSize: WindowSize.FULL as WindowSizeValue,
        hotkeySize: "medium" as HotkeySizeValue, menuSpacing: 12,
    };
    /** The window height last sent to the server (phone-layout), and the one applied to the layout. */
    private sentModalHeight = -1;
    private readonly touchDevice = detectTouchDevice();
    private readonly listeners = new Set<() => void>();
    private uiState: TouchHotkeysUiState = {
        visible: false, portrait: false, scale: 1, buttonScale: 1, tapToDrop: false, singleTap: false, pluginsOpen: false, home: false, homeLeft: 0,
    };
    private homeTaps = 0;
    private homeLastTap = 0;
    private homeReset: ReturnType<typeof setTimeout> | null = null;
    private uiKey = "";
    private toolbarTucked = false;
    private unsubscribeModes?: () => void;

    constructor(client?: OsrsClient) {
        super();
        this.client = client ?? inject<OsrsClient>(CLIENT_TOKEN);
        try {
            this.configManager = inject(ConfigManager);
        } catch {
            // Built standalone (tests): the defaults apply.
        }
        this.readConfig();
    }

    onConfigChanged(event: ConfigChanged): void {
        if (event.getGroup() !== PhoneLayoutConfig.group) return;
        this.readConfig();
        this.publish();
    }

    private readConfig(): void {
        const config = this.configManager?.getConfig(PhoneLayoutConfig);
        if (config) {
            this.settings = {
                interfaceSize: Number(config.interfaceSize()) || 400,
                windowSize: config.windowSize(),
                hotkeySize: config.hotkeySize(),
                menuSpacing: Number(config.menuSpacing()),
            };
        }
        setTouchMenuSpacing(this.settings.menuSpacing);
        // Phones only: a desktop's interface size is the in-game Interface scaling setting.
        if (this.touchDevice) setMobileInterfaceScalingPercent(this.settings.interfaceSize);
        this.sentModalHeight = -1; // re-send and re-apply the window height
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
        this.updateModalHeight();
        this.publish();
    }

    /**
     * Upright, our windows (portraitFill: progress and card windows) may use the free height
     * between the chat and the bottom HUD, as the Window size upright setting asks. The height is
     * sent to the server (progress windows show more rows for it) and applied to the main modal
     * while such a window is open. One that may cover the chat too (portraitCover: the Boss log)
     * starts at the top of the screen at Full height, with the chat moved out of its way.
     */
    private updateModalHeight(): void {
        const manager = this.client.widgetManager;
        if (!this.client.isLoggedIn() || !manager) {
            this.sentModalHeight = -1; // the server forgets it at logout: send again next login
            return;
        }
        // Only while one of our windows that can grow is the open modal.
        const group = manager.interfaceParents?.get(PORTRAIT_COMPONENTS.mainModal)?.group;
        const definition = typeof group === "number" ? getCustomInterface(group) : undefined;
        const grows = definition?.portraitFill === true;
        // A window that may cover the chat too (portraitCover) at Full height: the host starts at
        // the top, so it gets the chat's height on top of the free height below it.
        const covers = grows && definition?.portraitCover === true && isMobilePortraitLayoutActive()
            && this.settings.windowSize === WindowSize.FULL;
        let height = NORMAL_MODAL_HEIGHT;
        if (isMobilePortraitLayoutActive() && this.settings.windowSize !== WindowSize.COMPACT) {
            const host = manager.getWidgetByUid?.(PORTRAIT_COMPONENTS.hudContainerFront);
            const reserve = this.touchDevice ? Math.round(HOTKEY_ROW_RESERVE * (HOTKEY_SCALE[this.settings.hotkeySize] ?? 1)) : 0;
            // Covering the chat, the window sits at the top: from there down to the hotkey row,
            // which hangs half its reserve above the host's bottom (a centred window splits it).
            const free = covers
                ? Math.max(NORMAL_MODAL_HEIGHT, (((host?.y ?? 0) + (host?.height ?? 0)) | 0) - PORTRAIT_COVER_TOP - 4 - Math.round(reserve / 2))
                : Math.max(NORMAL_MODAL_HEIGHT, ((host?.height ?? 0) | 0) - 4 - reserve);
            height = this.settings.windowSize === WindowSize.FULL ? free : Math.round((NORMAL_MODAL_HEIGHT + free) / 2);
        }
        if (height !== this.sentModalHeight) {
            this.sentModalHeight = height;
            try {
                send({ type: "plugin_message", payload: { channel: "phone-layout", data: { modalHeight: height } } } as any);
            } catch {}
        }
        if (setPortraitModalCoversChat(covers)) {
            for (const uid of [PORTRAIT_COMPONENTS.hudContainerFront, PORTRAIT_COMPONENTS.chatContainer, PORTRAIT_COMPONENTS.sideLeftChat]) {
                const widget = manager.getWidgetByUid?.(uid);
                if (widget) manager.invalidateWidget?.(widget, "phone layout window covers chat");
            }
        }
        if (setPortraitModalHeight(grows && height > NORMAL_MODAL_HEIGHT ? height : 0)) {
            const modal = manager.getWidgetByUid?.(PORTRAIT_COMPONENTS.mainModal);
            if (modal) manager.invalidateWidget?.(modal, "phone layout window size");
        }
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
        if (id === "home") return this.pressHome();
        if (id === "hub") sendChat("::menu", "public", 0);
        else if (id === "drop") setTouchMode("tapToDrop", !modes.tapToDrop);
        else if (id === "singleTap") setTouchMode("singleTap", !modes.singleTap);
        else if (id === "plugins") {
            // Settings: opens the toolbar on these Phone layout settings (Back lists every
            // plugin); pressed again, tucks the toolbar away.
            try {
                if (this.pluginsOpen()) this.client.sidebar?.setCollapsed(true);
                else openConfiguration(TouchHotkeysPlugin);
            } catch {}
        }
        this.publish();
    }

    /**
     * Hub: three taps in a row go to the hub at once, mid-fight or not (HubEscape.IdleWorld.js);
     * one or two only count down, so a stray tap does nothing.
     */
    pressHome(now = Date.now()): void {
        if (this.homeReset) clearTimeout(this.homeReset);
        this.homeReset = null;
        this.homeTaps = now - this.homeLastTap <= HOME_TAP_GAP_MS ? this.homeTaps + 1 : 1;
        this.homeLastTap = now;
        if (this.homeTaps >= HOME_TAPS) {
            this.homeTaps = 0;
            haptic("menu");
            const hub = idleWorldHub();
            if (hub) hub();
            else sendChat("::hubnow", "public", 0);
        } else {
            this.homeReset = setTimeout(() => {
                this.homeTaps = 0;
                this.homeReset = null;
                this.publish();
            }, HOME_TAP_GAP_MS);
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
        const buttonScale = HOTKEY_SCALE[this.settings.hotkeySize] ?? 1;
        const home = idleWorldHub() !== null;
        const homeLeft = this.homeTaps > 0 ? HOME_TAPS - this.homeTaps : 0;
        const key = JSON.stringify([visible, portrait, scale, buttonScale, modes.tapToDrop, modes.singleTap, pluginsOpen, home, homeLeft]);
        if (key === this.uiKey) return;
        this.uiKey = key;
        this.uiState = { visible, portrait, scale, buttonScale, tapToDrop: modes.tapToDrop, singleTap: modes.singleTap, pluginsOpen, home, homeLeft };
        for (const listener of [...this.listeners]) {
            try {
                listener();
            } catch (err) {
                console.warn("[touch-hotkeys] listener failed", err);
            }
        }
    }
}
