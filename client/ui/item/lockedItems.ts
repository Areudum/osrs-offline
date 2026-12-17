/**
 * Items the server says the player can't wear yet (Idle World boss gear, plugin message
 * "gear-locks"), each with the boss to defeat. Item icons draw a padlock for these and their
 * examine names the boss. Empty on every other world, so nothing changes there.
 */
const lockedBoss = new Map<number, string>();
let version = 0;

export type GearLocksMessage = { reset?: unknown; bosses?: unknown };

/** Applies one "gear-locks" message; true when the set changed. */
export function applyGearLocksMessage(data: GearLocksMessage | null | undefined): boolean {
    if (!data || typeof data !== "object") return false;
    const before = version;
    if (data.reset === true && lockedBoss.size > 0) {
        lockedBoss.clear();
        version++;
    }
    const bosses = data.bosses;
    if (!bosses || typeof bosses !== "object" || Array.isArray(bosses)) return version !== before;
    for (const [boss, ids] of Object.entries(bosses as Record<string, unknown>)) {
        if (!Array.isArray(ids) || !boss) continue;
        for (const id of ids) {
            if (typeof id !== "number" || !Number.isInteger(id) || id < 0) continue;
            if (lockedBoss.get(id) === boss) continue;
            lockedBoss.set(id, boss.slice(0, 64));
            version++;
        }
    }
    return version !== before;
}

/** Forgets the set (logout, world hop); true when there was one. */
export function clearLockedItems(): boolean {
    if (lockedBoss.size === 0) return false;
    lockedBoss.clear();
    version++;
    return true;
}

/** The boss to defeat before this item can be worn, or undefined when it isn't locked. */
export function lockedItemBoss(itemId: number): string | undefined {
    return lockedBoss.size === 0 ? undefined : lockedBoss.get(itemId | 0);
}

export function isItemLocked(itemId: number): boolean {
    return lockedBoss.size !== 0 && lockedBoss.has(itemId | 0);
}

/** Bumps whenever the set changes, for caches keyed on what an icon draws. */
export function lockedItemsVersion(): number {
    return version;
}

/** The examine line for a locked item. */
export function lockedItemExamine(itemId: number): string | undefined {
    const boss = lockedItemBoss(itemId);
    return boss ? `<col=ef1020>Locked: defeat ${boss}</col>` : undefined;
}

export type BadgeRect = { x: number; y: number; w: number; h: number; dark: boolean };

/**
 * A padlock in the icon's top-right corner, as rectangles in device pixels: a dark outline, then
 * the red body and shackle, then a keyhole. `scale` is device pixels per icon pixel (1 on a
 * 36x32 slot at native size), rounded so the lock stays crisp at any zoom.
 */
export function padlockRects(x: number, y: number, w: number, h: number, scale: number): BadgeRect[] {
    const u = Math.max(1, Math.round(Math.max(1, scale)));
    // Lock in icon pixels: body 7x5, shackle 5x4 above it (3 wide inside), 1px outline around.
    const bodyW = 7 * u;
    const bodyH = 5 * u;
    const shackleW = 5 * u;
    const shackleH = 4 * u;
    const totalW = bodyW + 2 * u;
    const totalH = bodyH + shackleH + 2 * u;
    const left = Math.round(x + w - totalW);
    const top = Math.round(y + Math.max(0, Math.min(u, h - totalH)));
    const bx = left + u;
    const by = top + u + shackleH;
    const sx = bx + u;
    const sy = top + u;
    return [
        // Outline: around the body, and around the shackle's arch.
        { x: bx - u, y: by - u, w: bodyW + 2 * u, h: bodyH + 2 * u, dark: true },
        { x: sx - u, y: sy - u, w: shackleW + 2 * u, h: shackleH + u, dark: true },
        // Shackle: two posts and a top bar, hollow inside.
        { x: sx, y: sy, w: shackleW, h: u, dark: false },
        { x: sx, y: sy, w: u, h: shackleH, dark: false },
        { x: sx + shackleW - u, y: sy, w: u, h: shackleH, dark: false },
        { x: bx, y: by, w: bodyW, h: bodyH, dark: false },
        // Keyhole.
        { x: bx + 3 * u, y: by + u, w: u, h: 2 * u, dark: true },
    ];
}

export const PADLOCK_RED: [number, number, number, number] = [0.86, 0.1, 0.1, 1];
export const PADLOCK_DARK: [number, number, number, number] = [0.08, 0.02, 0.02, 1];
