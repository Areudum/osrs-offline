/**
 * Touch modes the hotkey bar toggles (game/plugins/touchhotkeys), as on OSRS Mobile:
 *   tapToDrop  a tap on an inventory item drops it (the item's shift-click option, as with Shift held)
 *   singleTap  a tap opens the options menu instead of doing the default action
 * Both reset when the client reloads, so neither can surprise you on the next launch.
 */
type Listener = () => void;

const state = { tapToDrop: false, singleTap: false };
const listeners = new Set<Listener>();

export type TouchModes = Readonly<typeof state>;

export function getTouchModes(): TouchModes {
    return state;
}

export function setTouchMode(mode: keyof typeof state, on: boolean): void {
    if (state[mode] === on) return;
    state[mode] = on;
    // The two modes conflict (one drops on tap, the other opens a menu): turning one on ends the other.
    if (on) state[mode === "tapToDrop" ? "singleTap" : "tapToDrop"] = false;
    for (const listener of listeners) listener();
}

export function subscribeTouchModes(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
