// Checks for ak-38wg #10 (keyboard reach): the customer email viewer gets the
// shared modal hook, and Sign doc text boxes can be placed by typed X/Y.
// No test runner; run from the repo root:
//   npx esbuild src/utils/freelanceA11y.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/freelanceA11y.check.mjs && node node_modules/.cache/freelanceA11y.check.mjs
import {readFileSync} from "node:fs";
import {A4_MM, clampSignaturePos, clampTextPos, fieldText, parseTyped, round1} from "./signPlacement.ts";
import {sentinelTarget} from "./focusSentinel.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const cdm = readFileSync("src/components/CustomerManager/CustomerDetailModal.tsx", "utf8");
check("email viewer uses useModalA11y on its own panel",
    /useModalA11y\(\{\s*open: viewingEmail !== null,\s*panelRef: emailViewerRef/.test(cdm), true);
check("email viewer: phone Back closes just the viewer",
    /panelRef: emailViewerRef[\s\S]{0,80}onBack: \(\) => \{\s*setViewingEmail\(null\)/.test(cdm), true);
check("viewer panel still carries the ref + dialog role",
    /ref=\{emailViewerRef\}[\s\S]{0,120}role="dialog"/.test(cdm), true);

const ds = readFileSync("src/components/DocumentSigner/DocumentSigner.tsx", "utf8");
check("each text box has a labelled X input", /<label htmlFor=\{`dtext-\$\{box\.id\}-x`\}>Text \{i \+ 1\} X \(mm\)<\/label><input id=\{`dtext-\$\{box\.id\}-x`\}/.test(ds), true);
check("each text box has a labelled Y input", /<label htmlFor=\{`dtext-\$\{box\.id\}-y`\}>Text \{i \+ 1\} Y \(mm\)<\/label><input id=\{`dtext-\$\{box\.id\}-y`\}/.test(ds), true);
check("typed X/Y update the same box state the drag uses", /setTextPos\(`dtext-\$\{box\.id\}-x`, box\.id, 'x'[\s\S]*setTextPos\(`dtext-\$\{box\.id\}-y`, box\.id, 'y'/.test(ds) && /if \(n !== null\) updateTextBox\(id, \{\[k\]: n\}\)/.test(ds), true);
check("non-numeric typing is ignored (no NaN position)", [parseTyped(""), parseTyped("-"), parseTyped("abc"), parseTyped("12.34")], [null, null, null, 12.3]);
check("text inputs are told apart for screen readers", /aria-label=\{`Text \$\{i \+ 1\} on page`\}/.test(ds), true);

// ── review m1: Tab out of the email-body iframe comes back into the viewer ──
check("m1b: the sentinel picks its target with sentinelTarget(relatedTarget, stops without itself)",
    /className=\{styles\.focusSentinel\}\s*onFocus=\{\(e\) => \{[\s\S]{0,400}\.filter\(\(el\) => el !== e\.currentTarget\);\s*sentinelTarget\(e\.relatedTarget, stops\)\?\.focus\(\);/.test(cdm), true);

// ── review m1b, behaviour: simulate the viewer's Tab stops + the hook's trap ──
{
    type Stop = "close" | "iframe" | "sentinel";
    const withIframe: Stop[] = ["close", "iframe", "sentinel"];
    const trap = (list: Stop[], active: Stop, shift: boolean): Stop | null => {
        // useModalA11y: wraps only at the ends; otherwise the browser moves on.
        const first = list[0], last = list[list.length - 1];
        if (shift && active === first) return last;
        if (!shift && active === last) return first;
        const i = list.indexOf(active);
        return list[i + (shift ? -1 : 1)];
    };
    // focus arriving on the sentinel is redirected; relatedTarget = where it came from
    const land = (list: Stop[], to: Stop, from: Stop | null): Stop =>
        to === "sentinel" ? (sentinelTarget(from, list.filter((x) => x !== "sentinel")) as Stop) : to;
    const shiftFromClose = land(withIframe, trap(withIframe, "close", true)!, "close");
    check("m1b: Shift+Tab on Close goes back to the iframe (no bounce to Close)", shiftFromClose, "iframe");
    // Tab out of the iframe: the keydown never reaches the trap, focus lands on the sentinel.
    check("m1b: Tab out of the iframe comes round to Close", land(withIframe, "sentinel", "iframe"), "close");
    check("m1b: Tab out of the iframe with a cross-document null relatedTarget still goes to Close", land(withIframe, "sentinel", null), "close");
    check("m1b: forward Tab still cycles Close → iframe → Close",
        [trap(withIframe, "close", false), land(withIframe, "sentinel", "iframe")], ["iframe", "close"]);
    const textOnly: Stop[] = ["close", "sentinel"];
    check("m1b: plain-text body (no iframe): both directions stay on Close",
        [land(textOnly, trap(textOnly, "close", true)!, "close"), land(textOnly, trap(textOnly, "close", false)!, "close")], ["close", "close"]);
}
check("m1: sentinel is tab-focusable and comes after the iframe", (() => {
    const i = cdm.indexOf('title="Email content"'), j = cdm.indexOf("styles.focusSentinel");
    return i > 0 && j > i && /tabIndex=\{0\}\s*className=\{styles\.focusSentinel\}/.test(cdm);
})(), true);
check("Esc with focus inside the email body closes the viewer (listener on the frame's document)",
    /contentDocument\?\.addEventListener\('keydown', \(ev\) => \{\s*if \(ev\.key !== 'Escape'\) return;\s*ev\.preventDefault\(\);\s*setViewingEmail\(null\);/.test(cdm), true);

// ── review m2: typed X/Y obey the drag bounds ──
check("m2: text x clamps to 2..W-10, y to 2..H-5 (A4)", [clampTextPos(-5, -5, A4_MM), clampTextPos(500, 500, A4_MM), clampTextPos(50, 60, A4_MM)], [{x: 2, y: 2}, {x: 200, y: 292}, {x: 50, y: 60}]);
check("m2: text bounds follow the real page (Letter-ish 215.9 x 279.4)", clampTextPos(999, 999, {width: 215.9, height: 279.4}), {x: 205.9, y: 274.4});
check("m2: signature clamps like SignaturePlacer.clampPosition", clampSignaturePos({x: 200, y: 290, width: 50, height: 20}, A4_MM), {x: 158, y: 275, width: 50, height: 20});
check("m2: signature size floor/ceiling", clampSignaturePos({x: 20, y: 20, width: 5, height: 1}, A4_MM), {x: 20, y: 20, width: 15, height: 5});
// m2b: size first, then x/y from the clamped size, so one pass is final.
check("m2b: a too-small box at the right/bottom edge is clamped with its floor size",
    clampSignaturePos({x: 200, y: 295, width: 5, height: 1}, A4_MM), {x: 193, y: 290, width: 15, height: 5});
check("m2b: a too-big box is clamped with its ceiling size", clampSignaturePos({x: 50, y: 50, width: 400, height: 400}, A4_MM), {x: 2, y: 2, width: 206, height: 293});
{
    let stable = true;
    for (const x of [-10, 0, 2, 100, 193, 205, 400]) for (const y of [-10, 2, 150, 290, 500])
        for (const width of [0, 5, 15, 60, 206, 300]) for (const height of [0, 3, 5, 40, 293, 400]) {
            const once = clampSignaturePos({x, y, width, height}, A4_MM);
            if (JSON.stringify(clampSignaturePos(once, A4_MM)) !== JSON.stringify(once)) stable = false;
        }
    check("m2b: clamping is idempotent over a grid of positions and sizes", stable, true);
}
check("m2b: input mins are the real floors (size 15/5, position 2)",
    [/id="dsig-w"[^>]*min=\{SIG_MIN_W\}/.test(ds), /id="dsig-h"[^>]*min=\{SIG_MIN_H\}/.test(ds), /id="dsig-x"[^>]*min=\{POS_MIN\}/.test(ds), /id="dsig-y"[^>]*min=\{POS_MIN\}/.test(ds),
        (ds.match(/id=\{`dtext-\$\{box\.id\}-[xy]`\}[^>]*min=\{POS_MIN\}/g) || []).length], [true, true, true, true, 2]);
const placer = readFileSync("src/components/InvoiceSigner/SignaturePlacer.tsx", "utf8");
check("m2: helper formula is the placer's formula", /x: Math\.max\(2, Math\.min\(x, pageDims\.width - w - 2\)\)/.test(placer) && /Math\.max\(2, Math\.min\(textDragRef\.current\.startX \+ dx, pageDims\.width - 10\)\)/.test(placer), true);
check("m2: placer reports the page size up", /onPageDimsRef\.current\?\.\(dimsMm\)/.test(placer) && /onPageDims=\{setPageMm\}/.test(ds), true);
check("m2: signature inputs clamp on blur", (ds.match(/onBlur=\{\(\) => clampPos\("dsig-[xywh]"\)\}/g) || []).length, 4);
check("m2: text inputs clamp on blur", (ds.match(/onBlur=\{\(\) => clampTextBox\(`dtext-\$\{box\.id\}-[xy]`, box\.id\)\}/g) || []).length, 2);
check("m2: signing clamps again against the real page", /const sig = clampSignaturePos\(signaturePosition, signPage\)/.test(ds) && /const at = clampTextPos\(box\.x, box\.y, signPage\)/.test(ds), true);

// ── review m3: one decimal, step 0.1 ──
check("m3: round1", [round1(12.345), round1(12.35), round1(7), round1(-0.04)], [12.3, 12.4, 7, -0]);
check("m3: all six mm inputs show their draft or one decimal, step 0.1", (ds.match(/step=\{0\.1\} value=\{fieldText\(drafts\[/g) || []).length, 6);

// ── review m3b, behaviour: select-all, Backspace, then type 190 ──
{
    // The field's display + the committed value, driven exactly as DocumentSigner does.
    let draft: string | undefined; let width = 50;
    const type = (raw: string) => { draft = raw; const n = parseTyped(raw); if (n !== null) width = n; };
    const blur = () => { draft = undefined; width = clampSignaturePos({x: 2, y: 2, width, height: 20}, A4_MM).width; };
    const shown: string[] = [];
    for (const raw of ["", "1", "19", "190"]) { type(raw); shown.push(fieldText(draft, width)); }
    check("m3b: the field can be emptied and shows each keystroke", shown, ["", "1", "19", "190"]);
    blur();
    check("m3b: on blur it commits 190 (not 15 from a mid-typing clamp)", [width, fieldText(draft, width)], [190, "190"]);
    type(""); blur();
    check("m3b: leaving an emptied field keeps the last value", fieldText(draft, width), "190");
    type("60.37"); blur();
    const rounded = width;
    type("3"); blur();
    check("m3b: blur rounds to one decimal and applies the 15 mm floor", [rounded, width], [60.4, 15]);
}

if (failures > 0) {
    console.log(`\n${failures} freelanceA11y check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll freelanceA11y checks passed");
