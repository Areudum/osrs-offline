import type { InputManager } from "../InputManager";
import type { VarManager } from "../../rs/config/vartype/VarManager";
import { isMobileMode, isTouchDevice } from "../../common/utils/DeviceUtil";
import { OSM_CHAT_KEYBOARD } from "../../runelite/api/gameval/VarClientID";

const CHAT_INPUT_VARC = 335;
const OSRS_KEY_ENTER = 84;
const OSRS_KEY_BACKSPACE = 85;

export type MobileChatKeyboardDeps = {
    inputManager: InputManager;
    varManager: VarManager;
    /** Whether a chatbox prompt (amount, name, search) is still up: the "Tap to type" button follows it. */
    isPromptOpen?: () => boolean;
};

/**
 * Soft-keyboard bridge for mobile chat (CS2 mobile_keyboardshow / hide).
 * Uses a near-invisible HTML input focused under the tap gesture when possible.
 */
export class MobileChatKeyboard {
    private input?: HTMLInputElement;
    private open = false;
    private lastValue = "";
    private tapButton?: HTMLButtonElement;
    private tapWatch?: ReturnType<typeof setInterval>;
    private searchWatch?: ReturnType<typeof setInterval>;

    constructor(private readonly deps: MobileChatKeyboardDeps) {}

    get isOpen(): boolean {
        return this.open;
    }

    /**
     * Opens the keyboard for a prompt. From a tap (`fromGesture`) the focus opens it at once; from a
     * prompt the server opened (an amount, a search, a name), iOS won't show a keyboard without a
     * tap, so a "Tap to type" button comes up over the game whose tap opens it.
     */
    show(hint: string = "", keyboardType: number = 0, fromGesture: boolean = false): void {
        if (!this.canShow()) return;
        this.initToggle();
        const input = this.ensureInput();
        input.placeholder = hint;
        input.inputMode = (keyboardType | 0) === 1 ? "numeric" : "text";
        input.value = this.deps.varManager.getVarcString(CHAT_INPUT_VARC) ?? "";
        this.lastValue = input.value;
        this.open = true;
        this.stopSearchWatch();
        this.focusInput(fromGesture);
        if (fromGesture) this.hideTapButton();
        else this.offerTapButton();
    }

    /**
     * Focus from the touchend of the chatbox input line. A server-run search may already have
     * focused the input outside a gesture, which iOS accepts without opening the keyboard;
     * blurring first makes the in-gesture focus show it.
     */
    showFromGesture(): void {
        if (!this.canShow()) return;
        this.initToggle();
        const input = this.ensureInput();
        input.value = this.deps.varManager.getVarcString(CHAT_INPUT_VARC) ?? "";
        this.lastValue = input.value;
        this.open = true;
        this.stopSearchWatch();
        this.focusInput(true);
        this.hideTapButton();
    }

    /**
     * Opens the keyboard on a window's search box, from the tap on it. `stillWanted` follows the
     * box's focus; the keyboard closes once it goes (a tap elsewhere, the window closed). The
     * first second is grace: the tap focuses the box a frame after this runs.
     */
    showForSearch(value: string, stillWanted: () => boolean): void {
        if (!this.canShow()) return;
        const input = this.ensureInput();
        input.placeholder = "";
        input.inputMode = "text";
        input.value = value;
        this.lastValue = value;
        this.open = true;
        this.focusInput(true);
        this.hideTapButton();
        this.stopSearchWatch();
        const since = Date.now();
        this.searchWatch = setInterval(() => {
            if (!this.open) return this.stopSearchWatch();
            if (Date.now() - since < 1000 || stillWanted()) return;
            this.stopSearchWatch();
            this.open = false;
            try {
                input.blur();
            } catch {}
        }, 250);
    }

    private stopSearchWatch(): void {
        if (this.searchWatch) clearInterval(this.searchWatch);
        this.searchWatch = undefined;
    }

    /** The "Tap to type" button: a real tap on it is what lets iOS open the keyboard. */
    private offerTapButton(): void {
        if (!isTouchDevice || typeof document === "undefined") return;
        if (!this.tapButton?.isConnected) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = "⌨  Tap to type";
            button.setAttribute("aria-label", "Tap to type");
            button.style.cssText =
                "position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);z-index:2147483000;min-height:48px;padding:10px 22px;" +
                "background:#3e3529;color:#ff981f;border:2px solid #000;box-shadow:inset 0 0 0 1px #5a5245,0 4px 14px rgba(0,0,0,.5);" +
                "border-radius:6px;font:600 16px/1.2 system-ui,-apple-system,sans-serif;touch-action:manipulation;-webkit-tap-highlight-color:transparent";
            const open = (event: Event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!this.open) return this.hideTapButton();
                this.focusInput(true); // inside the tap: iOS shows the keyboard
                this.hideTapButton();
            };
            button.addEventListener("touchend", open, { passive: false });
            button.addEventListener("click", open);
            this.tapButton = button;
        }
        if (!this.tapButton.isConnected) document.body.appendChild(this.tapButton);
        this.tapButton.style.display = "block";
        // Gone with the prompt (answered, cancelled, closed by the server).
        if (!this.tapWatch) {
            this.tapWatch = setInterval(() => {
                const promptUp = this.deps.isPromptOpen ? this.deps.isPromptOpen() : true;
                if (!this.open || !promptUp) {
                    if (!promptUp) this.open = false;
                    this.hideTapButton();
                }
            }, 300);
        }
    }

    private hideTapButton(): void {
        if (this.tapButton) this.tapButton.style.display = "none";
        if (this.tapWatch) {
            clearInterval(this.tapWatch);
            this.tapWatch = undefined;
        }
    }

    private canShow(): boolean {
        return typeof document !== "undefined" && (isMobileMode || isTouchDevice);
    }

    private initToggle(): void {
        // The chat toggle treats an unset (-1) varc as open and would immediately hide it.
        if (this.deps.varManager.getVarcInt(OSM_CHAT_KEYBOARD) < 0) {
            this.deps.varManager.setVarcInt(OSM_CHAT_KEYBOARD, 0);
        }
    }

    private focusInput(force: boolean): void {
        const input = this.input;
        if (!input) return;
        if (force && document.activeElement === input) {
            try {
                input.blur();
            } catch {}
        }
        try {
            input.focus({ preventScroll: true });
        } catch {
            try {
                input.focus();
            } catch {}
        }
    }

    hide(): void {
        this.open = false;
        this.hideTapButton();
        this.stopSearchWatch();
        this.deps.varManager.setVarcInt(OSM_CHAT_KEYBOARD, 0);
        try {
            this.input?.blur();
        } catch {}
    }

    private ensureInput(): HTMLInputElement {
        if (this.input?.isConnected) return this.input;
        const input = document.createElement("input");
        input.type = "text";
        input.autocomplete = "off";
        input.dataset.mobileChatInput = "true";
        // Keep the native caret above the keyboard so typing cannot pan the game out of view.
        input.style.cssText =
            "position:fixed;top:0;left:0;width:16px;height:16px;font-size:16px;border:0;padding:0;margin:0;opacity:0;pointer-events:none";
        input.addEventListener("input", () => {
            if (!this.open) return;
            const next = input.value;
            const prev = this.lastValue;
            for (let i = prev.length; i > 0 && next.length < i; i--) {
                this.deps.inputManager.enqueueOsrsKeyPress(OSRS_KEY_BACKSPACE, "Backspace");
            }
            const start = Math.min(prev.length, next.length);
            for (let i = start; i < next.length; i++) {
                this.deps.inputManager.enqueueTypedChar(next.charCodeAt(i));
            }
            this.lastValue = next;
        });
        // The keyboard closed (Done, a tap on the game) with the prompt still up: offer the button again.
        input.addEventListener("blur", () => {
            setTimeout(() => {
                if (this.open && document.activeElement !== input && (this.deps.isPromptOpen?.() ?? false)) this.offerTapButton();
            }, 150);
        });
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                this.deps.inputManager.enqueueOsrsKeyPress(OSRS_KEY_ENTER, "Enter");
            }
        });
        document.body.appendChild(input);
        this.input = input;
        return input;
    }
}
