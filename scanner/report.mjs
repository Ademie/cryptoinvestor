#!/usr/bin/env node
// Turns results.json into report.html: what passed, what nearly passed, and which
// rules filtered out the most coins (to help tune the rules).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const { summary, coins } = JSON.parse(readFileSync(join(DIR, "results.json"), "utf8"));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const usd = (x) => (x == null ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}k` : `$${Number(x).toFixed(0)}`);
const order = { PASS: 0, NEAR: 1, FAIL: 2 };

function ruleTally(list) {
  const t = new Map();
  for (const c of coins.filter((x) => x.list === list)) {
    for (const f of c.failed) t.set(f.rule, (t.get(f.rule) || 0) + 1);
  }
  return [...t.entries()].sort((a, b) => b[1] - a[1]);
}

function coinCard(c) {
  const mark = (k) => (k.kind === "warning" ? "⚠" : k.kind === "bonus" ? "★" : k.pass === null ? "·" : k.pass ? "✓" : "✕");
  const cls = (k) => (k.kind === "warning" ? "warn" : k.kind === "bonus" ? "bonus" : k.pass === null ? "info" : k.pass ? "ok" : "bad");
  const links = [
    `<a href="https://dexscreener.com/solana/${esc(c.mint)}" target="_blank" rel="noopener">DexScreener</a>`,
    `<a href="https://rugcheck.xyz/tokens/${esc(c.mint)}" target="_blank" rel="noopener">RugCheck</a>`,
    c.twitter ? `<a href="${esc(c.twitter)}" target="_blank" rel="noopener">X</a>` : "",
  ].filter(Boolean).join(" · ");
  return `<details class="coin ${c.label.toLowerCase()}"${c.label !== "FAIL" ? " open" : ""}>
    <summary><span class="tag ${c.label.toLowerCase()}">${c.label === "NEAR" ? "NEARLY" : c.label}</span>
      <b>${esc(c.name)}</b> <span class="muted">${esc(c.symbol)} · ${c.list === 1 ? "established" : "new"} · mcap ${usd(c.mcap)} · liquidity ${usd(c.liq)}${c.launchpad && c.launchpad !== "unknown" ? ` · ${esc(c.launchpad)}` : ""}</span>
      ${c.failed.length ? `<span class="why">fails: ${c.failed.map((f) => esc(f.rule)).join("; ")}</span>` : ""}</summary>
    <ul class="checks">${c.checks.map((k) => `<li class="${cls(k)}"><span class="m">${mark(k)}</span><span>${esc(k.rule)}</span><span class="v">${esc(k.value)}</span></li>`).join("")}</ul>
    ${c.holders?.length ? `<p class="small muted">Top holders: ${c.holders.slice(0, 6).map((h) => `${h.pct.toFixed(1)}%${h.label ? ` (${esc(h.label.name)})` : h.insider ? " (insider)" : ""}`).join(", ")}</p>` : ""}
    <p class="small">${links} · <span class="muted mono">${esc(c.mint)}</span></p>
  </details>`;
}

function section(list, title, blurb) {
  const cs = coins.filter((c) => c.list === list).sort((a, b) => order[a.label] - order[b.label]);
  const n = (l) => cs.filter((c) => c.label === l).length;
  const tally = ruleTally(list);
  return `<section>
    <h2>${title}</h2>
    <p class="muted">${blurb}</p>
    <div class="stats"><div><b>${n("PASS")}</b>pass</div><div><b>${n("NEAR")}</b>fail one rule</div><div><b>${n("FAIL")}</b>fail</div><div><b>${cs.length}</b>checked</div></div>
    <h3>Which rules removed the most coins</h3>
    <table><tr><th>Rule</th><th class="num">Coins failing it</th></tr>${tally.map(([r, k]) => `<tr><td>${esc(r)}</td><td class="num">${k} of ${cs.length}</td></tr>`).join("")}</table>
    <h3>Coins</h3>
    ${cs.map(coinCard).join("")}
  </section>`;
}

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Memecoin test scan</title>
<style>
:root{color-scheme:light dark;--bg:#f7f7f5;--card:#fff;--line:#e4e4e0;--text:#191919;--muted:#6b6b6b;--ok:#0a7d2c;--okbg:#e4f5e8;--bad:#c0302f;--badbg:#fce7e7;--warn:#946100;--warnbg:#fcf1db}
@media (prefers-color-scheme:dark){:root{--bg:#111;--card:#1a1a1a;--line:#2f2f2f;--text:#efefef;--muted:#9c9c9c;--ok:#5fcf7b;--okbg:#15301c;--bad:#f07a7b;--badbg:#3a1b1b;--warn:#e8b04a;--warnbg:#332710}}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 16px 60px}h1{font-size:26px;margin:0 0 4px}h2{margin:34px 0 4px}h3{font-size:15px;margin:20px 0 8px}
.muted{color:var(--muted)}.small{font-size:13px}.mono{font-family:ui-monospace,Menlo,monospace;font-size:11px;word-break:break-all}
.note{background:var(--warnbg);border-radius:10px;padding:10px 14px;margin:14px 0}
.stats{display:flex;gap:10px;flex-wrap:wrap}.stats div{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 14px;min-width:90px;color:var(--muted);font-size:13px}.stats b{display:block;font-size:22px;color:var(--text)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:14px}th,td{text-align:left;padding:7px 12px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600;font-size:12px}.num{text-align:right}
.coin{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:8px 0;padding:10px 14px}.coin summary{cursor:pointer;line-height:1.6}
.why{display:block;font-size:13px;color:var(--bad)}
.tag{font-size:11px;font-weight:700;border-radius:5px;padding:1px 6px;margin-right:6px}.tag.pass{background:var(--okbg);color:var(--ok)}.tag.near{background:var(--warnbg);color:var(--warn)}.tag.fail{background:var(--badbg);color:var(--bad)}
.checks{list-style:none;padding:0;margin:10px 0}.checks li{display:grid;grid-template-columns:18px 1fr auto;gap:8px;padding:3px 0;font-size:14px;border-bottom:1px dashed var(--line)}.checks .v{color:var(--muted);text-align:right;font-size:13px}
.checks .ok .m{color:var(--ok)}.checks .bad .m{color:var(--bad)}.checks .warn .m{color:var(--warn)}.checks .bonus .m{color:var(--ok)}.checks .info .m{color:var(--muted)}
a{color:inherit}
@media (max-width:560px){.checks li{grid-template-columns:18px 1fr}.checks .v{grid-column:2;text-align:left}}
</style></head><body><main>
<h1>Memecoin test scan</h1>
<p class="muted">Run ${new Date(summary.ranAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · ${summary.minutes} min · ${summary.requests} requests · read-only, nothing bought or sent</p>
<p class="muted small">${summary.exchangesDetected ?? 0} exchange wallets recognised (known list plus wallets found in the top holders of ${summary.rules.exchangeMinCoins ?? 4}+ different coins); they are left out of the holder rules.</p>
<p class="note">This checks coins against the agreed rules in your rules doc. A pass means "worth a closer look", not "buy". Most coins that pass still fade.</p>
${section(1, "List 1: established Solana memecoins", `The ${summary.list1.checked} largest Solana memecoins on CoinGecko.`)}
${section(2, "List 2: new coins that survived their launch", `${summary.list2.poolsSeen} busy and trending Solana pools → ${summary.list2.tokensSeen} different tokens → ${summary.list2.inRange} roughly in the age and size range, each checked in full.`)}
</main></body></html>`;
writeFileSync(join(DIR, "report.html"), html);
console.log("wrote report.html");
