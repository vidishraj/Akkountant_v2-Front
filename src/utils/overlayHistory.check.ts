// Checks for utils/overlayHistory.ts (ak-n18d). No test runner:
//   npx esbuild src/utils/overlayHistory.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/overlayHistory.check.mjs && node node_modules/.cache/overlayHistory.check.mjs
import {createOverlayHistory, type HistoryLike} from "./overlayHistory.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

/** A fake history stack. back() pops synchronously-deferred like a browser: popstate fires on flush(). */
function fakeHistory(initial: unknown = {idx: 0}) {
    const stack: unknown[] = [initial];
    let index = 0;
    const pops: Array<() => void> = [];
    let onPop: () => void = () => undefined;
    const h: HistoryLike = {
        get state() {
            return stack[index];
        },
        pushState(data) {
            stack.splice(index + 1);
            stack.push(data);
            index += 1;
        },
        replaceState(data) {
            stack[index] = data;
        },
        back() {
            if (index === 0) return;
            pops.push(() => {
                index -= 1;
                onPop();
            });
        },
    };
    const deferred: Array<() => void> = [];
    return {
        h,
        stack,
        get index() {
            return index;
        },
        setOnPop(fn: () => void) {
            onPop = fn;
        },
        defer: (fn: () => void) => deferred.push(fn),
        /** User presses Back. */
        userBack() {
            h.back();
            this.flush();
        },
        /** Run deferred work and pending popstates until settled. */
        flush() {
            for (let guard = 0; guard < 20 && (deferred.length || pops.length); guard++) {
                while (deferred.length) deferred.shift()!();
                while (pops.length) pops.shift()!();
            }
        },
    };
}

function setup(initial?: unknown) {
    const f = fakeHistory(initial);
    const o = createOverlayHistory(f.h, f.defer);
    f.setOnPop(() => o.onPopState());
    return {f, o};
}

// 1. Open, then Back closes it and leaves the page entry on top.
{
    const {f, o} = setup();
    let closed = 0;
    o.push("a", () => (closed += 1));
    check("push adds one entry", f.index, 1);
    check("router state kept on the overlay entry", (f.h.state as {idx: number}).idx, 0);
    f.userBack();
    check("back closes the overlay", closed, 1);
    check("back lands on the page entry", f.index, 0);
    check("overlay no longer open", o.isOpen("a"), false);
}

// 2. Closing from the UI pops its own entry, and that pop closes nothing else.
{
    const {f, o} = setup();
    let closed = 0;
    o.push("a", () => (closed += 1));
    o.release("a");
    f.flush();
    check("UI close pops the entry", f.index, 0);
    check("UI close does not call onPop", closed, 0);
}

// 3. Nested: Back closes only the inner overlay.
{
    const {f, o} = setup();
    const closed: string[] = [];
    o.push("drawer", () => closed.push("drawer"));
    o.push("dialog", () => closed.push("dialog"));
    check("nested depth", f.index, 2);
    f.userBack();
    check("back closes the inner overlay only", closed, ["dialog"]);
    check("outer still open", o.isOpen("drawer"), true);
    f.userBack();
    check("second back closes the outer", closed, ["dialog", "drawer"]);
    check("at the page entry", f.index, 0);
}

// 4. Close one and open another in the same tick (menu item opens a dialog): the entry is reused.
{
    const {f, o} = setup();
    let menuClosed = 0;
    let dialogClosed = 0;
    o.push("menu", () => (menuClosed += 1));
    o.release("menu");
    o.push("dialog", () => (dialogClosed += 1));
    f.flush();
    check("handover keeps a single entry", f.index, 1);
    check("dialog owns it", (f.h.state as {akOverlay: string}).akOverlay, "dialog");
    f.userBack();
    check("back closes the dialog", dialogClosed, 1);
    check("menu onPop not called", menuClosed, 0);
    check("back to the page", f.index, 0);
}

// 5. Same group: the new drawer takes over before the old one closes (a render later).
{
    const {f, o} = setup();
    const closed: string[] = [];
    o.push("main", () => closed.push("main"), "drawer");
    o.push("page", () => closed.push("page"), "drawer");
    check("same group replaces, no stacking", f.index, 1);
    o.release("main"); // the old drawer closes on the next render
    f.flush();
    check("old drawer release is a no-op", f.index, 1);
    f.userBack();
    check("back closes the new drawer", closed, ["page"]);
    check("one back returns to the page", f.index, 0);
}

// 6. Different groups stack.
{
    const {f, o} = setup();
    o.push("drawer", () => undefined, "drawer");
    o.push("dialog", () => undefined);
    check("ungrouped overlay stacks on a grouped one", f.index, 2);
}

// 7. A route change from inside an overlay leaves a stale entry; Back steps over it.
{
    const {f, o} = setup({idx: 0, page: "A"});
    let closed = 0;
    o.push("a", () => (closed += 1));
    f.h.pushState({idx: 1, page: "B"}, ""); // router navigate
    o.release("a"); // overlay unmounts with the page
    f.flush();
    check("navigation entry kept", (f.h.state as {page: string}).page, "B");
    f.userBack();
    check("back skips the stale overlay entry", f.index, 0);
    check("lands on page A", (f.h.state as {page: string}).page, "A");
    check("stale skip calls no onPop", closed, 0);
}

// 8. A reload with an overlay entry on top strips the marker but keeps router state.
{
    const f = fakeHistory({idx: 3, akOverlay: "x", akOverlayDepth: 1});
    createOverlayHistory(f.h, f.defer);
    check("stale marker stripped on start", f.h.state, {idx: 3});
}

// 9. Pushing the same id twice is a no-op.
{
    const {f, o} = setup();
    o.push("a", () => undefined);
    o.push("a", () => undefined);
    check("double push ignored", f.index, 1);
}

// 10. StrictMode remount: push, release, push again in one tick -> one entry, still open.
{
    const {f, o} = setup();
    o.push("a", () => undefined);
    o.release("a");
    o.push("a", () => undefined);
    f.flush();
    check("strict remount keeps one entry", f.index, 1);
    check("strict remount still open", o.isOpen("a"), true);
}

if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
}
console.log("\nall overlayHistory checks passed");
