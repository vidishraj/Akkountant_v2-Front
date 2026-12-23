import {useEffect, useState} from "react";

/** True while `query` matches; follows changes (rotation, resize). */
export default function useMediaQuery(query: string): boolean {
    const [matches, setMatches] = useState<boolean>(
        () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches,
    );
    useEffect(() => {
        const mq = window.matchMedia?.(query);
        if (!mq) return;
        const onChange = () => setMatches(mq.matches);
        onChange();
        mq.addEventListener?.("change", onChange);
        return () => mq.removeEventListener?.("change", onChange);
    }, [query]);
    return matches;
}
