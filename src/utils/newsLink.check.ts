// Checks for utils/newsLink.ts (ak-8bt3, security). No test runner:
//   npx esbuild src/utils/newsLink.check.ts --bundle --platform=node --format=esm \
//     --outfile=/tmp/newsLink.check.mjs && node /tmp/newsLink.check.mjs
import {cleanNewsSource, newsLinkView, safeNewsUrl} from "./newsLink.ts";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

// ── allowed ──
check("https link kept", safeNewsUrl("https://news.example.com/a/b?x=1#c"), "https://news.example.com/a/b?x=1#c");
check("http link kept", safeNewsUrl("http://news.example.com/a"), "http://news.example.com/a");
check("surrounding whitespace trimmed", safeNewsUrl("  https://news.example.com/a  "), "https://news.example.com/a");

// ── refused ──
for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<b>x</b>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://files.example.com/a",
    "mailto:a@example.com",
    "//news.example.com/a",
    "/relative/path",
    "news.example.com/a",
    "https://user:pw@news.example.com/a",
    "https://user@news.example.com/a",
    "https://localhost/a",
    "https://intranet/a",
    "https://news.example.com/a b",
    "https://news.example.com/\"onmouseover=x",
    "https://news.example.com/<script>",
    "https://" + "a".repeat(2050) + ".com",
    "",
    "   ",
]) {
    check(`refused: ${bad.slice(0, 40)}`, safeNewsUrl(bad), null);
}
for (const bad of [null, undefined, 42, {}, ["https://news.example.com"]]) {
    check(`refused non-string: ${JSON.stringify(bad)}`, safeNewsUrl(bad), null);
}

// ── source ──
check("source collapsed to one line", cleanNewsSource("  Economic\n  Times "), "Economic Times");
check("source capped at 80", cleanNewsSource("x".repeat(200))?.length, 80);
check("blank source is null", cleanNewsSource("  \n "), null);
check("non-string source is null", cleanNewsSource(7), null);

// ── what the card shows ──
check("link + source", newsLinkView("Reuters", "https://news.example.com/a"), {href: "https://news.example.com/a", label: "Reuters"});
check("link without source is labelled 'Source'", newsLinkView(null, "https://news.example.com/a"), {href: "https://news.example.com/a", label: "Source"});
check("source without link is plain text", newsLinkView("Reuters", null), {href: null, label: "Reuters"});
check("unsafe link + source falls back to plain text", newsLinkView("Reuters", "javascript:alert(1)"), {href: null, label: "Reuters"});
check("old digest (neither) shows nothing", newsLinkView(undefined, undefined), {href: null, label: null});

if (failures) {
    console.log(`\n${failures} newsLink check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll newsLink checks passed");
