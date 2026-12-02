/**
 * Light vibrations on touch, through the iPhone app (ios/App/Sources/GameViewController.swift,
 * message handler "haptic"). Does nothing in a browser: Safari has no vibration API.
 *   "tap"  a tap that does something (an action, a hotkey)
 *   "menu" the options menu opening on a long press
 */
export type HapticKind = "tap" | "menu";

type HapticWindow = Window & {
    webkit?: { messageHandlers?: { haptic?: { postMessage(body: string): void } } };
};

let lastAt = 0;

export function haptic(kind: HapticKind): void {
    if (typeof window === "undefined") return;
    const handler = (window as HapticWindow).webkit?.messageHandlers?.haptic;
    if (!handler) return;
    const now = Date.now();
    if (kind === "tap" && now - lastAt < 60) return; // one buzz per gesture, not per event
    lastAt = now;
    try {
        handler.postMessage(kind);
    } catch {
        // the app went away (backgrounded): nothing to do
    }
}
