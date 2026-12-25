// Checks for utils/attentionItems.ts (ak-rns8). No test runner; run:
//   npx esbuild src/utils/attentionItems.check.ts --bundle --platform=node \
//     --format=esm --outfile=node_modules/.cache/attentionItems.check.mjs \
//     && node node_modules/.cache/attentionItems.check.mjs
import {buildAttentionItems, digestStaleSinceLabel, HOME_ATTENTION_ID, onPageInboxText} from "./attentionItems.ts";
import {readFileSync} from "node:fs";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const none = {digestStale: false, digestStaleSinceLabel: "", kiteAuthenticated: true, overdueInvoices: [], reconIssuesCount: 0};
check("nothing pending → empty (badge hidden)", buildAttentionItems(none), []);
check("recon unknown (null) → no item", buildAttentionItems({...none, reconIssuesCount: null}).length, 0);

const all = buildAttentionItems({
    digestStale: true,
    digestStaleSinceLabel: "30 Aug",
    kiteAuthenticated: false,
    overdueInvoices: [{invoiceNumber: "INV-1", clientName: "Client A"}, {invoiceNumber: "INV-2", clientName: "Client B"}],
    reconIssuesCount: 3,
});
check("order: digest, kite, invoices, recon", all.map((i) => i.key), ["digest-fail", "kite-session", "invoice-overdue", "recon-open"]);
check("digest sub uses the since-label", all[0].sub, "Since 30 Aug · digests are stale");
check("invoice title pluralises", all[2].title, "2 invoices overdue");
check("invoice sub names the first overdue", all[2].sub, "INV-1 · Client A");
// ak-nann: amount on the overdue card (design "RAHEE-2026-09 · Traivibe AI · $757.50").
const withAmt = buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-9", clientName: "Client Z", amountLabel: "$757.50"}]});
check("overdue sub carries the amount", withAmt[0].sub, "INV-9 · Client Z · $757.50");
const dashAmt = buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-9", clientName: "Client Z", amountLabel: "—"}]});
check("unknown amount is omitted, not shown as —", dashAmt[0].sub, "INV-9 · Client Z");
const bellAmt = buildAttentionItems({...none, detail: false, overdueInvoices: [{invoiceNumber: "INV-9", clientName: "Client Z", amountLabel: "$757.50"}]});
check("header bell stays generic (no amount)", bellAmt[0].sub, "Follow up in Freelance");
check("recon sub pluralises", all[3].sub, "3 issues to review");
check("recon routes to Home (hosts the drawer)", all[3].href, "/home");
check("singulars", buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "X", clientName: "Y"}], reconIssuesCount: 1})
    .map((i) => i.title + "|" + i.sub), ["1 invoice overdue|X · Y", "Reconciliation|1 issue to review"]);
check("digest without label", buildAttentionItems({...none, digestStale: true})[0].sub, "Digests are stale");
check("since-label: bad date → ''", digestStaleSinceLabel("not-a-date"), "");
check("since-label: null → ''", digestStaleSinceLabel(null), "");
check("since-label: IST day (UTC late evening rolls to next IST day)", digestStaleSinceLabel("2026-08-30T20:00:00Z"), "31 Aug");

// ak-h5jk (ak-rns8 review a): the bell variant carries no invoice detail.
const bell = buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-9", clientName: "Client Z"}], detail: false});
check("bell: invoice title still counts", bell[0].title, "1 invoice overdue");
check("bell: no invoice number / client in sub", bell[0].sub, "Follow up in Freelance");
check("bell: sub leaks neither id nor client", /INV-9|Client Z/.test(JSON.stringify(bell)), false);

// ak-52lq: /dataFreshness feeds.
const feed = (key: string, label: string, stale: boolean, since: string | null) =>
    ({key, label, asset: null, updatedAt: since, stale, notUpdatingSince: stale ? since : null, jobStopped: false});
const wdOnly = buildAttentionItems({...none, freshness: [feed("WealthDigest", "Wealth Digest", true, "2026-11-23T02:00:00Z")]});
check("stale digest feed alone raises the digest item (no last_error)", wdOnly.map((i) => [i.key, i.title, i.sub]),
    [["digest-fail", "Wealth Digest not updating", "Since 23 Nov · digests are stale"]]);
check("digest last_error keeps its own title + label",
    buildAttentionItems({...none, digestStale: true, digestStaleSinceLabel: "30 Aug",
        freshness: [feed("WealthDigest", "Wealth Digest", true, "2026-11-23T02:00:00Z")]})[0].sub, "Since 30 Aug · digests are stale");
const oneFeed = buildAttentionItems({...none, freshness: [feed("GoldRate", "Gold rates", true, "2026-12-03T05:00:00Z"), feed("MFRate", "MF NAVs", false, null)]});
check("one stale feed", oneFeed.map((i) => [i.key, i.title, i.sub, i.href]),
    [["data-stale", "Gold rates not updating", "Since 3 Dec · Values may be out of date", "/investments"]]);
const twoFeeds = buildAttentionItems({...none, freshness: [feed("GoldRate", "Gold rates", true, "2026-12-03T05:00:00Z"), feed("NPSRate", "NPS NAVs", true, "2026-11-30T05:00:00Z")]});
check("two stale feeds: oldest since + labels", [twoFeeds[0].title, twoFeeds[0].sub], ["2 data feeds not updating", "Since 30 Nov · Gold rates, NPS NAVs"]);
check("fresh feeds / unknown → nothing", [buildAttentionItems({...none, freshness: [feed("MFRate", "MF", false, null)]}).length, buildAttentionItems({...none, freshness: null}).length], [0, 0]);

// ak-eke8 review M3: the server overdue count wins over the 5-recent list.
const srv = buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-1", clientName: "Client A"}], overdueCount: 7});
check("server count shown (7 > the 1 in the recent list)", srv.find((i) => i.key === "invoice-overdue")?.title, "7 invoices overdue");
const srvNoList = buildAttentionItems({...none, overdueInvoices: [], overdueCount: 3});
check("count with no recent overdue still alerts, generic sub", [srvNoList.find((i) => i.key === "invoice-overdue")?.title, srvNoList.find((i) => i.key === "invoice-overdue")?.sub], ["3 invoices overdue", "Follow up in Freelance"]);
check("unknown server count → no overdue item (never a guess)", buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-1", clientName: "A"}], overdueCount: null}).some((i) => i.key === "invoice-overdue"), false);
check("server 0 → no item even if a stale list has one", buildAttentionItems({...none, overdueInvoices: [{invoiceNumber: "INV-1", clientName: "A"}], overdueCount: 0}).some((i) => i.key === "invoice-overdue"), false);

// ── yr1w H7: on Home the header inbox points at the strip, never repeats it ──
check("H7 on-page text, one", onPageInboxText(1), "1 item needs you. It's on this page.");
check("H7 on-page text, many", onPageInboxText(3), "3 items need you. They're on this page.");
{
    const header = readFileSync("src/components/Header/Header.tsx", "utf8");
    const home = readFileSync("src/pages/Home/Home.tsx", "utf8");
    check("H7 Home strip carries the shared id", /<section id=\{HOME_ATTENTION_ID\}[^>]*className=\{style\.alerts\}/.test(home), true);
    check("H7 header inbox branches on Home before listing items",
        /inboxOnPage = location\.pathname === "\/home"/.test(header) && /: inboxOnPage \? \(/.test(header) && header.includes("onPageInboxText(inboxItems.length)"), true);
    check("H7 id is stable", HOME_ATTENTION_ID, "home-attention");
}
// ak-alg5 H4: no "Kite session expired" before /kite/status answers.
const hasKite = (x: Partial<Parameters<typeof buildAttentionItems>[0]>) => buildAttentionItems({...none, ...x}).some((i) => i.key === "kite-session");
check("H4: status not checked yet → no Kite alert", hasKite({kiteAuthenticated: false, kiteChecked: false}), false);
check("H4: checked and not connected → Kite alert", hasKite({kiteAuthenticated: false, kiteChecked: true}), true);
check("H4: connected → no Kite alert", hasKite({kiteAuthenticated: true, kiteChecked: true}), false);
check("H4: both call sites pass kiteChecked",
    ["src/pages/Home/Home.tsx", "src/hooks/useAttentionItems.ts"].every((f) => /kiteChecked: kiteState\.reconnect\.checked/.test(readFileSync(f, "utf8"))), true);

if (failures > 0) {
    console.log(`\n${failures} attention check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll attention checks passed");
