import { getCustomInterface } from "../../common/gamemode/GamemodeContentStore";
import type { WidgetLike } from "../../widgets/layout/WidgetLayout";

/**
 * A taller, wider main modal on the resizable desktop frame (toplevel_osrs_stretch, 161) for a
 * custom window that asks for it (its definition's `desktopFill`, e.g. the Boss log): the cache
 * keeps every main modal at 512x334 above the chat, which leaves most of a desktop screen empty.
 * While such a window is open its host (161:15) takes the frame's full height, the chat (161:96)
 * steps below the screen, and the modal grows to fill the host up to the window's maximum size.
 * Everything goes back once the window closes. Only computed geometry changes, as with the
 * portrait phone layout (game/plugins/portraitmode/PortraitLayout.ts).
 */

const ROOT = 161;
const uidOf = (child: number) => ((ROOT << 16) | child) >>> 0;
/** toplevel_osrs_stretch: the main modal's host, the main modal, the chatbox's pane. */
export const DESKTOP_COMPONENTS = { host: uidOf(15), mainModal: uidOf(16), chat: uidOf(96) } as const;
/** Space kept between the grown modal and the host's edges, in layout px. */
const EDGE = 4;
/** The cache's main modal size. */
const MODAL_WIDTH = 512;
const MODAL_HEIGHT = 334;

type Fill = { maxWidth: number; maxHeight: number };
let fill: Fill | null = null;

type ManagerLike = {
    rootInterface?: number;
    interfaceParents?: Map<number, { group: number }>;
    getWidgetByUid?: (uid: number) => any;
    invalidateWidget?: (widget: any, source?: string) => void;
};

/** The fill the open main modal asks for, or null. */
function wanted(manager: ManagerLike): Fill | null {
    if (manager.rootInterface !== ROOT) return null;
    const group = manager.interfaceParents?.get(DESKTOP_COMPONENTS.mainModal)?.group;
    const fillOf = typeof group === "number" ? getCustomInterface(group)?.desktopFill : undefined;
    if (!fillOf) return null;
    return { maxWidth: Number(fillOf.maxWidth) || Infinity, maxHeight: Number(fillOf.maxHeight) || Infinity };
}

/** Each client tick: follows the open main modal, and relayouts the panes when that changes. */
export function updateDesktopModalFill(manager: ManagerLike | undefined): boolean {
    if (!manager) return false;
    const next = wanted(manager);
    if (next?.maxWidth === fill?.maxWidth && next?.maxHeight === fill?.maxHeight) return false;
    fill = next;
    for (const uid of Object.values(DESKTOP_COMPONENTS)) {
        const widget = manager.getWidgetByUid?.(uid);
        if (widget) manager.invalidateWidget?.(widget, "desktop modal fill");
    }
    return true;
}

/** Whether a window is growing the desktop main modal now (for tests). */
export function isDesktopModalFilled(): boolean {
    return fill !== null;
}

/** The layout adjuster (widgets/layout/WidgetLayout.ts) for the desktop frames. */
export function adjustDesktopWidget(node: WidgetLike, parentW: number, parentH: number): void {
    if (!fill) return;
    const uid = (node as WidgetLike & { uid?: number }).uid;
    if (typeof uid !== "number" || uid >>> 16 !== ROOT) return;
    switch (uid >>> 0) {
        case DESKTOP_COMPONENTS.host:
            // Over the chat: from the top of the frame to its bottom.
            node.y = 0;
            node.height = parentH;
            break;
        case DESKTOP_COMPONENTS.mainModal: {
            const width = Math.max(Math.min(MODAL_WIDTH, parentW), Math.min(fill.maxWidth, parentW - EDGE * 2));
            const height = Math.max(Math.min(MODAL_HEIGHT, parentH), Math.min(fill.maxHeight, parentH - EDGE * 2));
            node.width = width;
            node.height = height;
            node.x = Math.max(0, (parentW - width) >> 1);
            node.y = Math.max(0, (parentH - height) >> 1);
            break;
        }
        case DESKTOP_COMPONENTS.chat:
            // Out of the way below the frame until the window closes.
            node.y = parentH + EDGE;
            break;
    }
}
