import { useCallback, useSyncExternalStore } from "react";

import type { HotkeyId, TouchHotkeysPlugin } from "./TouchHotkeysPlugin";
import "./TouchHotkeys.css";

/** Buttons own their touches: no browser gesture, nothing reaching the game canvas. */
const own = (event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
};

const ICONS: Record<HotkeyId, JSX.Element> = {
    home: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3 2 11.5h3V21h5.5v-6h3v6H19v-9.5h3z" />
        </svg>
    ),
    hub: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
            <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
            <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
            <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
        </svg>
    ),
    drop: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2.5v11m0 0-4.5-4.5M12 13.5l4.5-4.5" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4 16.5h16l-1.6 5H5.6z" />
        </svg>
    ),
    singleTap: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3.5" width="18" height="17" rx="2" fill="none" strokeWidth="2.2" />
            <path d="M7 9h10M7 13h10M7 17h6" fill="none" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
    ),
    plugins: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14.7 3.3a5 5 0 0 0-6 6.3L3.3 15a2.4 2.4 0 0 0 3.4 3.4l5.4-5.4a5 5 0 0 0 6.3-6l-3 3-2.8-.7-.7-2.8z" />
        </svg>
    ),
};

const BUTTONS: Array<{ id: HotkeyId; label: string }> = [
    { id: "home", label: "Hub" },
    { id: "hub", label: "Menu" },
    { id: "drop", label: "Drop" },
    { id: "singleTap", label: "1-Tap" },
    { id: "plugins", label: "Settings" },
];

export default function TouchHotkeys({ plugin }: { plugin: TouchHotkeysPlugin }): JSX.Element | null {
    const subscribe = useCallback((listener: () => void) => plugin.subscribe(listener), [plugin]);
    const getSnapshot = useCallback(() => plugin.getUiState(), [plugin]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    if (!state.visible) return null;
    const on: Record<HotkeyId, boolean> = {
        hub: false,
        drop: state.tapToDrop,
        singleTap: state.singleTap,
        plugins: state.pluginsOpen,
        home: state.homeLeft > 0,
    };
    return (
        <div
            className={`touch-hotkeys${state.portrait ? " portrait" : ""}`}
            style={{ "--touch-ui-scale": String((state.scale || 1) * (state.buttonScale || 1)) } as React.CSSProperties}
        >
            {state.tapToDrop && <div className="touch-hotkeys-banner">Tap to drop is on</div>}
            <div className="touch-hotkeys-bar" role="toolbar" aria-label="Hotkeys">
                {BUTTONS.filter(({ id }) => id !== "home" || state.home).map(({ id, label }) => (
                    <button
                        key={id}
                        type="button"
                        className={`touch-hotkey touch-hotkey-${id}${on[id] ? " is-on" : ""}`}
                        aria-pressed={id === "hub" || id === "home" ? undefined : on[id]}
                        aria-label={id === "home" ? "Hub teleport: tap three times" : undefined}
                        onPointerDown={own}
                        onPointerUp={(event) => {
                            own(event);
                            plugin.press(id);
                        }}
                        onClick={own}
                        onContextMenu={own}
                    >
                        {ICONS[id]}
                        <span>{id === "home" && state.homeLeft > 0 ? `${state.homeLeft} more` : label}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
