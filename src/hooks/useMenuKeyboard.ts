import React, {useEffect} from "react";

/**
 * ak-glom a11y: WAI-ARIA menu-button keyboard behaviour for a role="menu"
 * popover whose items are role="menuitem".
 * - on open, focus moves to the first item;
 * - ArrowDown / ArrowUp move (wrapping), Home / End jump;
 * - Escape closes and returns focus to the trigger;
 * - Tab closes (focus continues naturally).
 * Pointer behaviour (click-outside) stays with the caller.
 */
export default function useMenuKeyboard(
    open: boolean,
    panelRef: React.RefObject<HTMLElement | null>,
    triggerRef: React.RefObject<HTMLElement | null>,
    close: () => void,
): void {
    useEffect(() => {
        if (!open) return;
        const panel = panelRef.current;
        if (!panel) return;
        const items = () => Array.from(panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])'));
        items()[0]?.focus();

        const onKey = (e: KeyboardEvent) => {
            const list = items();
            if (!list.length) return;
            const at = list.indexOf(document.activeElement as HTMLElement);
            switch (e.key) {
                case "ArrowDown":
                    e.preventDefault();
                    list[(at + 1 + list.length) % list.length].focus();
                    break;
                case "ArrowUp":
                    e.preventDefault();
                    list[(at - 1 + list.length) % list.length].focus();
                    break;
                case "Home":
                    e.preventDefault();
                    list[0].focus();
                    break;
                case "End":
                    e.preventDefault();
                    list[list.length - 1].focus();
                    break;
                case "Escape":
                    e.preventDefault();
                    close();
                    triggerRef.current?.focus();
                    break;
                case "Tab":
                    close();
                    break;
            }
        };
        panel.addEventListener("keydown", onKey);
        return () => panel.removeEventListener("keydown", onKey);
    }, [open, panelRef, triggerRef, close]);
}
