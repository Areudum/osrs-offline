import { ConfigGroup, ConfigItem } from "@runelite/client/config/ConfigItem";
import {
    OSRS_INTERFACE_SCALING_DEFAULT_MOBILE_PERCENT,
    OSRS_INTERFACE_SCALING_MIN_MOBILE_PERCENT,
} from "../../../ui/UiScale";
import { DEFAULT_TOUCH_MENU_SPACING_PX } from "../../../widgets/gl/choose-option";

export const HotkeySize = { SMALL: "small", MEDIUM: "medium", LARGE: "large" } as const;
export type HotkeySizeValue = (typeof HotkeySize)[keyof typeof HotkeySize];
export const HOTKEY_SCALE: Record<HotkeySizeValue, number> = { small: 0.8, medium: 1, large: 1.3 };

export const WindowSize = { COMPACT: "compact", TALL: "tall", FULL: "full" } as const;
export type WindowSizeValue = (typeof WindowSize)[keyof typeof WindowSize];

/** Phone layout settings: Plugins (hotkey bar) > Configuration > Phone layout. */
export const PhoneLayoutConfig = ConfigGroup("touchhotkeys", {
    interfaceSize: ConfigItem({
        name: "Interface size",
        description:
            "How big the game's interface is drawn on a phone. 400% is the largest that fits the screen; lower is smaller and shows more of the world.",
        position: 0,
        units: "%",
        range: { min: OSRS_INTERFACE_SCALING_MIN_MOBILE_PERCENT, max: OSRS_INTERFACE_SCALING_DEFAULT_MOBILE_PERCENT },
        default: OSRS_INTERFACE_SCALING_DEFAULT_MOBILE_PERCENT,
    }),
    windowSize: ConfigItem<WindowSizeValue>({
        name: "Window size upright",
        description:
            "Holding the phone upright: how much of the free height our windows (hub menu, progress, tasks...) use. Taller shows more rows and cards.",
        position: 1,
        enum: { Compact: WindowSize.COMPACT, Tall: WindowSize.TALL, "Full height": WindowSize.FULL },
        default: WindowSize.FULL,
    }),
    hotkeySize: ConfigItem<HotkeySizeValue>({
        name: "Hotkey bar size",
        description: "Size of the hotkey bar's buttons (Menu, Drop, 1-Tap, Settings).",
        position: 2,
        enum: { Small: HotkeySize.SMALL, Medium: HotkeySize.MEDIUM, Large: HotkeySize.LARGE },
        default: HotkeySize.MEDIUM,
    }),
    menuSpacing: ConfigItem({
        name: "Options menu spacing",
        description: "Extra space between the rows of the long-press options menu, so each is easier to tap.",
        position: 3,
        units: "px",
        range: { min: 0, max: 40 },
        default: DEFAULT_TOUCH_MENU_SPACING_PX,
    }),
});
