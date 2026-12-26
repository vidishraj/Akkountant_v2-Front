// Checks for ak-xhhw (cgxj P3-B): B1 tap equivalents for hover-only info,
// B3 no dead rules in Freelance.module.scss. No test runner:
//   npx esbuild src/components/TapTip/tapTip.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/tapTip.check.mjs && node /tmp/tapTip.check.mjs
// Run from the repo root.
import {readFileSync} from "node:fs";
import {makeTapTipClick, placeTapTip, tapTipText, TIP_GAP, TIP_MARGIN} from "./tapTip.ts";

let failures = 0;
const check = (label: string, ok: boolean, detail = ""): void => {
    if (ok) { console.log(`ok   ${label}`); return; }
    failures += 1;
    console.log(`FAIL ${label}${detail ? `\n${detail}` : ""}`);
};
const read = (p: string): string => readFileSync(p, "utf8");
const attrs = (a: Record<string, string>) => ({getAttribute: (n: string) => a[n] ?? null});

// ── tip text ──
check("text: own attribute wins", tapTipText(attrs({"data-tap-tip": "own", title: "t"})) === "own");
check("text: empty attribute falls back to title", tapTipText(attrs({"data-tap-tip": "", title: "from title"})) === "from title");
check("text: nothing → empty (no bubble)", tapTipText(attrs({"data-tap-tip": ""})) === "");

// ── placement (390x780 phone) ──
const vp = {width: 390, height: 780};
const tip = {width: 200, height: 60};
const p1 = placeTapTip({left: 100, top: 100, width: 40, height: 20}, tip, vp);
check("place: below the target when it fits", p1.top === 100 + 20 + TIP_GAP, JSON.stringify(p1));
check("place: centred on the target", p1.left === 120 - 100, JSON.stringify(p1));
const p2 = placeTapTip({left: 100, top: 740, width: 40, height: 20}, tip, vp);
check("place: above when there is no room below", p2.top === 740 - TIP_GAP - 60, JSON.stringify(p2));
const p3 = placeTapTip({left: 370, top: 100, width: 16, height: 16}, tip, vp);
check("place: clamped inside the right edge", p3.left === 390 - TIP_MARGIN - 200, JSON.stringify(p3));
const p4 = placeTapTip({left: 0, top: 100, width: 16, height: 16}, tip, vp);
check("place: clamped inside the left edge", p4.left === TIP_MARGIN, JSON.stringify(p4));

// ── behaviour: the click handler (review n1/n3, per-tap pointer type) ──
type El = {getAttribute(n: string): string | null};
const run = (pointerType: string | undefined, onTag: boolean, opts: {last?: string; open?: boolean} = {}) => {
    const tag: El = attrs({"data-tap-tip": "", title: "note"});
    const r = {shown: "", closed: false, stopped: false, prevented: false};
    const h = makeTapTipClick<El>({
        lastPointerType: () => opts.last,
        isOpen: () => !!opts.open,
        show: (t) => { r.shown = t; },
        close: () => { r.closed = true; },
    });
    h({
        target: {closest: () => (onTag ? tag : null)},
        pointerType,
        stopPropagation: () => { r.stopped = true; },
        preventDefault: () => { r.prevented = true; },
    });
    return r;
};
const mouse = run("mouse", true);
check("mouse click on a tag is NOT swallowed (reaches the row/button, no bubble)", !mouse.stopped && !mouse.prevented && mouse.shown === "");
const finger = run("touch", true);
check("finger tap on a tag shows the tip and is consumed", finger.shown === "note" && finger.stopped && finger.prevented);
const pen = run("pen", true);
check("pen tap shows the tip (iPadOS shows no title tooltip for pens)", pen.shown === "note" && pen.stopped);
const kbd = run("", true);
check("keyboard click (no pointer) is not swallowed", !kbd.stopped && kbd.shown === "");
const kbdAfterTouch = run("", true, {last: "touch"});
check("keyboard click after an earlier finger tap is still not swallowed", !kbdAfterTouch.stopped && kbdAfterTouch.shown === "");
const legacyTouch = run(undefined, true, {last: "touch"});
check("non-PointerEvent click falls back to the last pointerdown (touch)", legacyTouch.shown === "note" && legacyTouch.stopped);
const legacyMouse = run(undefined, true, {last: "mouse"});
check("non-PointerEvent click falls back to the last pointerdown (mouse)", !legacyMouse.stopped);
const away = run("touch", false, {open: true});
check("finger tap elsewhere closes an open tip and is not swallowed", away.closed && !away.stopped);

// ── wiring ──
const layer = read("src/components/TapTip/TapTipLayer.tsx");
check("layer: no device-level pointer:coarse gate (decided per tap)", !layer.includes("(pointer: coarse)") && layer.includes("makeTapTipClick"));
check("layer: tracks pointerdown type for the fallback", layer.includes('document.addEventListener("pointerdown", onPointerDown, true)'));
check("layer: capture-phase click so the row/button under it is not toggled",
    layer.includes('document.addEventListener("click", onClick, true)') && layer.includes("stopPropagation: () => e.stopPropagation()"));
check("layer: announced to screen readers", layer.includes('role="status"'));
check("main mounts the layer once", (read("src/main.tsx").match(/<TapTipLayer\/>/g) ?? []).length === 1);

// ── B1 sites ──
const home = read("src/pages/Home/Home.tsx");
const msn = read("src/components/MSNHome/MSNList.tsx");
const jobs = read("src/components/JobsDialogComponent/JobsDialogComponent.tsx");
const tagged = (src: string, needle: string): boolean => {
    const i = src.indexOf(needle);
    if (i < 0) return false;
    // the data-tap-tip must sit on the same element as the title
    const open = src.lastIndexOf("<", i);
    const close = src.indexOf(">", i);
    return src.slice(open, close).includes("data-tap-tip");
};
check("Home: hide-amounts note has a touch info button",
    home.includes("className={style.hideInfo}") && home.includes("data-tap-tip={HIDE_AMOUNTS_NOTE}") && home.includes("title={HIDE_AMOUNTS_NOTE}"));
check("Home: unpriced note tappable", tagged(home, 'title="P&L and the exact total are unknown'));
check("Home: unknown day change '—' tappable", tagged(home, 'title="Unknown until every holdings list'));
check("Home: unknown total '—' tappable", tagged(home, 'title={portfolioReadiness === "error"'));
check("Home: may-be-stale tappable", tagged(home, 'title="The last refresh failed for at least one asset"'));
check("MSNList: T+1 tag tappable", tagged(msn, "title={`${formatQuantity(buyQuant)} settled"));
check("MSNList: sources-disagree icon tappable", tagged(msn, 'title="Sources disagree'));
check("MSNList: stale chip tappable", tagged(msn, "title={staleNote(staleInfo.priceAsOf)}"));
check("MSNList: unpriced reason tappable", tagged(msn, "title={unknownReason.note}") && tagged(msn, "title={unknownReason.label}"));
check("MSNList: unpriced cells themselves are not tip targets (rest of the cell expands the row)",
    !/role="cell"[^>]*data-tap-tip/.test(msn));
check("Jobs: no-run strip days tappable (run days are buttons that open the day)", tagged(jobs, "title={`${label}: no runs`}"));

const homeCss = read("src/pages/Home/Home.module.scss");
check("Home: info button hidden for the mouse, 44px on touch",
    /\.hideInfo \{\s*display: none;/.test(homeCss) && /@media \(pointer: coarse\) \{\s*\.hideInfo \{[^}]*min-width: 44px;[^}]*min-height: 44px;/.test(homeCss));

const donut = read("src/components/WealthDigest/AllocationDonut.tsx");
const wd = read("src/components/WealthDigest/WealthDigest.module.scss");
check("Donut: legend shows the rupee value on touch through the masking formatter",
    donut.includes("<span className={style.donutLegendAmount}>₹{formatCompact(s.value)}</span>")
    && /\.donutLegendAmount \{\s*display: none;/.test(wd)
    && /@media \(pointer: coarse\) \{\s*\.donutLegendAmount \{\s*display: inline;/.test(wd));
const inv = read("src/pages/Investments/InvestmentsLanding.tsx");
check("Allocation bar: label, % and ₹ are already in its always-visible legend",
    inv.includes("<span className={style.allocationLegendValue}>₹{formatCompact(a.value)}</span>"));

// ── B3: every class in Freelance.module.scss is used by a component ──
const fl = read("src/pages/Freelance/Freelance.module.scss").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const users = [
    "src/pages/Freelance/Freelance.tsx",
    "src/components/FreelanceDashboard/FreelanceDashboard.tsx",
    "src/components/InvoiceSigner/SignaturePlacer.tsx",
].map(read).join("\n");
const classes = [...new Set([...fl.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]))];
const unused = classes.filter((c) => !new RegExp(`\\bstyles\\.${c}\\b|\\["${c}"\\]`).test(users));
check(`B3: all ${classes.length} Freelance classes are used`, unused.length === 0, unused.join(", "));

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log("\nall ak-xhhw checks passed");
