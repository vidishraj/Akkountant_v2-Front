// Checks for utils/mutationBus.ts (ak-sd3k). No test runner:
//   npx esbuild src/utils/mutationBus.check.ts --bundle --platform=node --format=esm \
//     --outfile=node_modules/.cache/mutationBus.check.mjs && node node_modules/.cache/mutationBus.check.mjs
import {createMutationBus} from "./mutationBus.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const bus = createMutationBus();
const got: string[][] = [];
const off = bus.subscribe((m) => got.push(m));
bus.publish(["insert_investment", "update_transaction"]);
check("subscriber gets the tool names", got, [["insert_investment", "update_transaction"]]);

bus.publish([]);
bus.publish(null);
bus.publish(undefined);
bus.publish(["", 3 as unknown as string]);
check("empty / missing / junk lists don't trigger a refresh", got.length, 1);

const mutated = ["create_invoice"];
bus.publish(mutated);
got[1].push("x");
check("each listener gets its own copy", mutated, ["create_invoice"]);

off();
bus.publish(["create_customer"]);
check("unsubscribed page no longer refreshes", got.length, 2);

// A throwing page refresh doesn't stop another page's.
const bus2 = createMutationBus();
const seen: string[] = [];
bus2.subscribe(() => {
    throw new Error("boom");
});
bus2.subscribe((m) => seen.push(m[0]));
bus2.publish(["record_payment"]);
check("one failing listener doesn't block the rest", seen, ["record_payment"]);

// Unsubscribing during a publish doesn't skip the next listener.
const bus3 = createMutationBus();
const order: string[] = [];
let offA = () => {};
offA = bus3.subscribe(() => {
    order.push("a");
    offA();
});
bus3.subscribe(() => order.push("b"));
bus3.publish(["t"]);
bus3.publish(["t"]);
check("self-unsubscribe mid-publish is safe", order, ["a", "b", "b"]);

if (failures > 0) {
    console.log(`\n${failures} mutationBus check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll mutationBus checks passed");
