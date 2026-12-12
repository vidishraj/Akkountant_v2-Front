import {useEffect, useState} from "react";
import {fetchUserSecurities} from "../services/investmentService";
import type {LoadedLists, MsnListKey} from "../utils/dayChange";

const SERVICES: Record<MsnListKey, string> = {mf: "Mutual_Funds", stocks: "Stocks", nps: "NPS"};

/**
 * ak-52lq review M3: the three MSN holdings lists, each null until it has
 * actually loaded (or after a failure). Same approach as Home (ak-3qom):
 * cached GETs, so a list the context already loaded is a cache hit. Feeds
 * utils/dayChange.aggregateDayChange so a partial sum is never shown.
 */
export function useLoadedMsnLists(): LoadedLists {
    const [lists, setLists] = useState<LoadedLists>({});
    useEffect(() => {
        let live = true;
        (Object.entries(SERVICES) as [MsnListKey, string][]).forEach(([key, serviceType]) => {
            fetchUserSecurities(serviceType)
                .then((res) => {
                    if (live) setLists((prev) => ({...prev, [key]: Array.isArray(res.data) ? res.data : []}));
                })
                .catch(() => {
                    if (live) setLists((prev) => ({...prev, [key]: null}));
                });
        });
        return () => {
            live = false;
        };
    }, []);
    return lists;
}

/** True when every MSN list has loaded (an empty loaded list counts). */
export const allMsnListsLoaded = (lists: LoadedLists): boolean =>
    (Object.keys(SERVICES) as MsnListKey[]).every((k) => Array.isArray(lists[k]));
