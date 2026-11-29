/**
 * Ours: the bank's "?" (bankmain:bank_tut, 12:4) is the server's Sort bank button (server
 * plugins/banksort). The cache draws its icon from a script this client doesn't run, so it
 * shows nothing; after the bank opens it is drawn here as an orange "Sort" label instead. Its
 * menu option reads "Sort bank" (widgets/menu/utils.ts) and a click still sends op 1.
 */
const BANK_GROUP = 12;
const SORT_BUTTON_UID = (BANK_GROUP << 16) | 4;

type Manager = {
    groupLoadedListeners?: Set<(groupId: number) => void>;
    getWidgetByUid?: (uid: number) => any;
    invalidateAll?: () => void;
};

function styleButton(manager: Manager): void {
    const widget = manager.getWidgetByUid?.(SORT_BUTTON_UID);
    if (!widget) return;
    widget.type = 4; // text
    widget.text = "Sort";
    widget.fontId = 494;
    widget.textColor = 0xff981f;
    widget.mouseOverColor = 0xffffff;
    widget.textShadowed = true;
    widget.xTextAlignment = 1;
    widget.yTextAlignment = 1;
    widget.width = Math.max(widget.width ?? 21, 30);
    // A real action, so the GL widget renderer registers it as clickable (an empty op is skipped).
    widget.actions = ["Sort bank"];
    widget.hidden = false;
    widget.isHidden = false;
    manager.invalidateAll?.();
}

/** Restyles the button each time the bank loads (after its scripts ran). */
export function installBankSortButton(manager: Manager): void {
    manager.groupLoadedListeners?.add((groupId) => {
        if (groupId !== BANK_GROUP) return;
        setTimeout(() => styleButton(manager), 0);
        setTimeout(() => styleButton(manager), 250);
    });
}
