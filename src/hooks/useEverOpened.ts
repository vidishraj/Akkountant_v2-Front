import {useState} from "react";

/**
 * ak-7am7: true from the first time `open` is true, and from then on. Used to
 * mount a lazy() dialog only once it is first opened (its code is not in the
 * entry chunk), and keep it mounted after, so close animations and state
 * behave as before.
 */
export function useEverOpened(open: boolean): boolean {
    const [ever, setEver] = useState(open);
    if (open && !ever) setEver(true);
    return ever || open;
}
