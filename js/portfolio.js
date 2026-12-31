// Portfolio tab: watches your own addresses on any network, plus purchases you type in, and shows what you bought, when, and how it's doing.
// Wallet addresses and the data key stay in this browser. The app never asks for a seed phrase.

import * as store from "./store.js";
import { useKey, useRpc, isHelius, BadKey, TooBig, checkKey, syncWallets, solanaBalances, tokenInfo, tokenPriceAt, STABLE } from "./wallet.js";
import { NETWORKS, EVM, detect, readAddress } from "./chains.js";
import { build } from "./ledger.js";
import { fetchPrices, searchCoins, dayPrice, isPeer } from "./data.js";
import { SIGNALS } from "./accumulation.js";
import { guideHtml, isCoin } from "./walletguide.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const usd = (x, sign = false) => {
  const a = Math.abs(x), s = x < -0.004 ? "−" : sign && x > 0.004 ? "+" : "";
  return s + "$" + a.toLocaleString("en-US", { minimumFractionDigits: a >= 10000 ? 0 : 2, maximumFractionDigits: a >= 10000 ? 0 : 2 });
};
const price = (x) => (x == null ? "—" : x >= 1 ? "$" + x.toLocaleString("en-US", { maximumFractionDigits: 2 }) : x === 0 ? "$0" : "$" + x.toFixed(Math.min(12, 2 - Math.floor(Math.log10(x)))).replace(/0+$/, ""));
const pct = (x) => Math.abs(x) < 0.05 ? "0%" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x) >= 100 ? Math.round(Math.abs(x)).toLocaleString("en-US") : Math.abs(x).toFixed(1)}%`;
const qty = (x) => (x >= 1e9 ? (x / 1e9).toFixed(2) + "B" : x >= 1e6 ? (x / 1e6).toFixed(2) + "M" : x >= 1000 ? Math.round(x).toLocaleString("en-US") : x >= 1 ? x.toFixed(2) : x.toPrecision(3));
const date = (t) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const cls = (x) => (x > 0.004 ? "up" : x < -0.004 ? "down" : "");

const CFG = "cx-portfolio";
let cfg = { addrs: [], key: "", since: 0, manual: [], paid: {}, keep: [], ...JSON.parse(localStorage.getItem(CFG) || "null") };
if (cfg.wallets) { cfg.addrs = cfg.wallets.map((w) => ({ net: "solana", address: w.address })); delete cfg.wallets; delete cfg.others; }
const save = () => localStorage.setItem(CFG, JSON.stringify(cfg));
const WSOL = "So11111111111111111111111111111111111111112";

let cat = null, data = null, busy = false, again = false, note = "", error = "", chosen = null, active = false, ringBy = "value";
let screen = null; // "setup" | "add" | null
let draft = null, setting = null;
const opened = new Set();

// ---------------------------------------------------------------- coins

async function catalog() {
  if (cat) return cat;
  const get = (f) => fetch(f, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [coins, memes] = await Promise.all([get("coins.json"), get("memecoins.json")]);
  if (!coins) throw new Error("the coin list isn't available right now");
  const byAddr = {}, byId = {};
  for (const c of coins) {
    if (!c.usd && !c.as) byId[c.id] = c;
    for (const [net, a] of Object.entries(c.p)) byAddr[`${net}|${net === "solana" || net === "tron" || net === "sui" ? a : a.toLowerCase()}`] = c.usd ? "usd" : c.as || c.id;
  }
  const mints = new Map((memes?.coins || []).map((c) => [c.mint, c]));
  for (const m of memes?.known || []) { const k = typeof m === "string" ? m : m.mint; if (k && !mints.has(k)) mints.set(k, null); } // checked by the scan, not on the list
  cat = { byAddr, byId, mints, coinAt: (net, a) => { const c = byAddr[`${net}|${a}`]; return c ? { coin: c } : null; } };
  return cat;
}
const mintCoin = (m) => (m === WSOL ? "solana" : STABLE.has(m) ? "usd" : cat.byAddr[`solana|${m}`] || `solana:${m}`);

// ---------------------------------------------------------------- past prices

const sameCoin = {}, candles = new Map(), missing = new Set();
const STEPS = [["1m", 60, 6.5], ["5m", 300, 34], ["15m", 900, 103], ["30m", 1800, 207], ["1h", 3600, 415], ["4h", 14400, 1660], ["1d", 86400, 9000]];
const gate = async (q) => { for (let i = 0; ; i++) try { const r = await fetch("https://api.gateio.ws/api/v4/spot/candlesticks?" + q, { signal: AbortSignal.timeout(20000) }); if (r.status === 400 || r.status === 404) return []; if (!r.ok) throw new Error(`HTTP ${r.status}`); return (await r.json()).map((x) => [+x[0], +x[5], +x[2]]); } catch (e) { if (i === 2) throw e; await new Promise((s) => setTimeout(s, 1500)); } };
async function exchangePrice(sym, t) {
  const now = Date.now() / 1000, age = (now - t) / 86400, [name, step] = STEPS.find((s) => age < s[2]);
  const from = Math.floor(t / (step * 500)) * step * 500, key = sym + name + from;
  if (!candles.has(key)) { const p = gate(`currency_pair=${encodeURIComponent(sym)}_USDT&interval=${name}&from=${Math.floor(Math.max(from, now - 9990 * step))}&to=${Math.floor(Math.min(from + step * 500, now))}`); candles.set(key, p); p.catch(() => candles.delete(key)); }
  let best = null;
  for (const r of await candles.get(key)) if (r[0] <= t) best = r;
  if (!best || t - best[0] > step * 3) return null;
  const f = Math.min(1, (t - best[0]) / step); // between the candle's open and close
  return best[1] + (best[2] - best[1]) * f;
}
async function pastPrice(coin, t, live) {
  if (coin === "usd") return 1;
  if (coin.startsWith("solana:")) return tokenPriceAt(coin.slice(7), t);
  if (coin.includes(":")) return null;
  const sym = (cat.byId[coin] || cfg.manual.find((m) => m.coin.id === coin)?.coin)?.s;
  if (sym) {
    // tickers can be shared, so make sure the exchange means the same coin
    const today = await (sameCoin[sym] ??= exchangePrice(sym, Date.now() / 1000 - 120).catch(() => null));
    if (today && live && Math.abs(today / live - 1) < 0.1) { const p = await exchangePrice(sym, t).catch(() => null); if (p) return p; }
  }
  return dayPrice(coin, t).catch(() => null);
}

// ---------------------------------------------------------------- reading everything

async function sync() {
  if (busy) { again = true; return; }
  if (!cfg.addrs.length && !cfg.manual.length) return;
  busy = true; error = ""; note = "Connecting…"; render();
  let shown = 0;
  const say = (t) => { note = t; if (Date.now() - shown > 250) { shown = Date.now(); render(); } };
  const problems = [];
  try {
    await catalog();
    const later = {}, txs = [], bal = {}, mints = new Set(), groups = {};
    const plus = (o, k, v) => (o[k] = (o[k] || 0) + v);
    // the same transaction seen from two of your own addresses is one transaction
    const merge = (part, link, L) => { const g = (groups[part] ??= { link, txs: {} }); for (const [id, x] of Object.entries(L)) { const y = (g.txs[id] ??= { t: x.t, ord: x.ord, d: {}, fee: {} }); for (const c in x.d) plus(y.d, c, x.d[c]); for (const c in x.fee || {}) plus(y.fee, c, x.fee[c]); } };

    const sol = cfg.addrs.filter((a) => a.net === "solana").map((a) => a.address);
    const jobs = [];
    if (sol.length && !cfg.key) problems.push("Solana needs a free key: press Edit addresses");
    else if (sol.length) jobs.push((async () => {
      /^https:\/\//.test(cfg.key) ? useRpc(cfg.key, 8) : useKey(cfg.key);
      const id = "wallet:" + sol.join(","), cache = await syncWallets(sol, await store.get(id), cfg.since, (k, n, all) => (k === "save" ? store.set(id, n) : say(k === "history" ? `Solana: finding transactions… ${n}` : `Solana: reading transactions… ${n} of ${all}`)));
      await store.set(id, cache);
      const L = {};
      for (const [sig, x] of Object.entries(cache.txs)) {
        const y = (L[sig] = { t: x.t, ord: x.n, d: {}, fee: {} });
        for (const w of sol) { const d = x.d[w]; if (!d) continue; if (d.sol) plus(y.d, "solana", d.sol); if (d.fee) plus(y.fee, "solana", d.fee); for (const m in d.tok) { plus(y.d, mintCoin(m), d.tok[m]); mints.add(m); } }
      }
      merge("solana", NETWORKS.solana.tx, L);
      const b = await solanaBalances(cache, sol);
      plus(bal, "solana", b.sol);
      for (const m in b.bal) { plus(bal, mintCoin(m), b.bal[m]); mints.add(m); }
    })().catch((e) => { if (e instanceof BadKey) problems.push("Your key was refused: press Edit addresses to replace it"); else if (e instanceof TooBig) problems.push("Solana: over 10,000 transactions. Choose a shorter period in Edit addresses"); else problems.push(`Solana couldn't be read (${e.message})`); }));

    for (const a of cfg.addrs.filter((x) => x.net !== "solana")) jobs.push((async () => {
      const id = `addr:${a.net}:${a.address}:${cfg.since}`, had = (await store.get(id)) || {}, name = NETWORKS[a.net].name;
      const seen = new Set(Object.entries(had).flatMap(([p, L]) => Object.keys(L).map((k) => p === "ethereum" || a.net !== "evm" ? k : k)));
      const parts = await readAddress(a.net, a.address, { since: cfg.since, key: isHelius(cfg.key) || /^https:/.test(cfg.key) ? "" : cfg.key, coinAt: cat.coinAt, known: (k) => seen.has(k), say: (n) => say(`${name}: reading transactions… ${n}`) });
      for (const p of parts) {
        if (p.error) { problems.push(`${NETWORKS[p.part]?.name || p.part.replaceAll("-", " ")} couldn't be read (${p.error})`); continue; }
        const L = (had[p.part] = { ...had[p.part], ...p.txs });
        merge(p.part, p.link, L);
        for (const c in p.bal) plus(bal, c, p.bal[c]);
        // token balances for every token this address has moved
        const dec = (had[p.part + ":dec"] = { ...had[p.part + ":dec"], ...p.dec });
        for (const [addr, d] of Object.entries(p.dec || {}).concat(Object.entries(dec).filter(([k]) => !(k in (p.dec || {}))))) {
          const coin = cat.coinAt(p.part, addr)?.coin || (p.E && `${p.E.dex}:${addr}`);
          if (!coin || !Object.values(L).some((x) => coin in x.d)) continue;
          if (coin.includes(":")) (later[coin] ??= []).push(() => p.tokenBal(addr, d)); // unknown token: only asked for if it counts
          else plus(bal, coin, await p.tokenBal(addr, d));
        }
      }
      for (const k in had) if (!k.endsWith(":dec") && !parts.some((p) => p.part === k)) delete had[k];
      await store.set(id, had);
    })().catch((e) => problems.push(e.tooBig ? `${NETWORKS[a.net].name}: over 10,000 transactions. Choose a shorter period in Edit addresses` : `${NETWORKS[a.net].name} couldn't be read (${e.message})`)));
    await Promise.all(jobs);

    for (const [part, g] of Object.entries(groups)) for (const [id, x] of Object.entries(g.txs)) if (id && x.t) txs.push({ id: `${part}:${id}`, t: x.t, ord: x.ord, d: x.d, fee: x.fee, link: g.link && !id.startsWith("hl") ? g.link + id : null });
    say("Working out what you paid…"); render();
    const info = await names([...new Set([...txs.flatMap((x) => Object.keys(x.d)), ...Object.keys(bal), ...cfg.manual.map((m) => m.coin.id)])].filter((c) => c !== "usd"));
    // unknown tokens that simply appeared are often spam: they're listed separately, not counted, unless you traded them or say they're yours
    const swaps = (spent) => new Set(txs.filter((x) => { const v = Object.entries(x.d); return v.some(([c, q]) => !c.includes(":") && q + (spent ? x.fee?.[c] || 0 : 0) < -1e-9) && v.some(([, q]) => q > 0); }).flatMap((x) => Object.keys(x.d)));
    const paidFor = swaps(true), claimed = swaps(false); // claimed: you only paid the network fee, so it needs a real price to count
    const listed = (c) => !c.includes(":") || (c.startsWith("solana:") && cat.mints.has(c.slice(7))) || paidFor.has(c) || (claimed.has(c) && info[c]?.price > 0) || cfg.keep.includes(c);
    const loose = {};
    for (const x of txs) for (const c in x.d) if (!listed(c)) { const l = (loose[c] ??= { coin: c, qty: 0, t: x.t }); l.qty += x.d[c]; l.t = Math.max(l.t, x.t); }
    const others = Object.values(loose).filter((l) => l.qty > 0 && info[l.coin]?.price > 0 && info[l.coin].liq >= 20000 && l.qty * info[l.coin].price >= 1).sort((a, b) => b.t - a.t).slice(0, 20);
    for (const c in later) if (listed(c)) for (const f of later[c]) plus(bal, c, await f());
    for (const x of txs) for (const c in x.d) if (!listed(c)) delete x.d[c];
    for (const c in bal) if (!listed(c)) delete bal[c];
    const px = (await store.get("past-prices")) || {};
    const priceAt = async (c, t) => { const k = `${c}@${Math.round(t)}`; if (missing.has(k)) return null; if (px[k] == null) { const p = await pastPrice(c, t, info[c]?.price); if (p == null) { missing.add(k); return null; } px[k] = p; } return px[k]; };
    // look up all the past prices up front, several at a time, saving as we go
    const wanted = new Map();
    for (const x of txs) for (const c of Object.keys(x.d)) if (c !== "usd") wanted.set(`${c}@${Math.round(x.t)}`, [c, x.t]);
    const todo = [...wanted].filter(([k]) => px[k] == null).map(([, v]) => v), count = todo.length;
    let done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let v; (v = todo.shift()); ) { await priceAt(...v).catch(() => null); say(`Looking up past prices… ${++done} of ${count}`); if (done % 100 === 0) await store.set("past-prices", px); }
    }));
    const r = await build({ txs, bal, manual: cfg.manual, paid: cfg.paid, since: cfg.since, priceAt, priceNow: (c) => (c === "usd" ? 1 : info[c]?.price ?? null), deepMarket: (c) => !c.includes(":") });
    await store.set("past-prices", px);
    data = { ...r, info, cash: Math.max(0, bal.usd || 0), at: Date.now(), txs: txs.length, problems, others };
  } catch (e) {
    error = `Couldn't finish (${e.message}). Nothing is lost: press Refresh to carry on.`;
  }
  busy = false; note = ""; render();
  if (again) { again = false; sync(); }
}

async function names(coins) {
  const out = {}, dex = {};
  const mints = coins.filter((c) => c.startsWith("solana:")).map((c) => c.slice(7)), ids = coins.filter((c) => !c.includes(":"));
  for (const c of coins) if (c.includes(":") && !c.startsWith("solana:")) { const [d, a] = c.split(":"); (dex[d] ??= []).push(a); }
  const [p, t] = await Promise.all([ids.length ? fetchPrices(ids) : {}, mints.length ? tokenInfo(mints) : {}]);
  for (const id of ids) { const c = cat.byId[id] || cfg.manual.find((m) => m.coin.id === id)?.coin; out[id] = { symbol: c?.s || id, name: c?.n || id, icon: c?.img, price: p[id] ?? data?.info[id]?.price ?? null }; }
  for (const id of ids) if (out[id].price == null && cat.byId[id]) out[id].price = await exchangePrice(cat.byId[id].s, Date.now() / 1000 - 120).catch(() => null);
  for (const m of mints) if (t[m]) out["solana:" + m] = t[m];
  for (const [d, L] of Object.entries(dex)) for (let i = 0; i < L.length; i += 30) {
    const j = await fetch(`https://api.dexscreener.com/tokens/v1/${d}/${L.slice(i, i + 30).join(",")}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    for (const q of j) { const k = `${d}:${q.baseToken?.address?.toLowerCase()}`; const l = q.liquidity?.usd || 0; if (+q.priceUsd > 0 && l > (out[k]?.liq ?? -1)) out[k] = { symbol: q.baseToken.symbol, name: q.baseToken.name, icon: q.info?.imageUrl, price: +q.priceUsd, liq: l }; }
  }
  return out;
}

async function refreshPrices() {
  if (busy || !data) return;
  const i = await names(Object.values(data.pos).filter((p) => p.qty > 0).map((p) => p.coin));
  for (const c in i) if (i[c].price > 0) data.info[c] = i[c];
  data.at = Date.now(); if (!setting && !screen) render();
}

// ---------------------------------------------------------------- numbers

function summary() {
  const rows = Object.values(data.pos).filter((p) => p.events.some((e) => e.type !== "sent")).map((p) => {
    const i = data.info[p.coin] || {}, value = i.price > 0 ? p.qty * i.price : null, buys = p.events.filter((e) => e.type === "buy"), sells = p.events.filter((e) => e.type === "sell");
    return { ...p, mint: p.coin, ...i, symbol: (i.symbol || "?").trim().replace(/^\$/, ""), value, gain: value == null ? null : value - p.cost, buys, sells, bought: p.events.filter((e) => ["buy", "received", "held"].includes(e.type)).reduce((s, e) => s + e.usd, 0), first: p.events[0]?.t };
  });
  const held = rows.filter((p) => p.qty > 0 && (p.value ?? 1) >= 0.01).sort((a, b) => (b.value || 0) - (a.value || 0));
  const closed = rows.filter((p) => !held.includes(p) && p.sells.length).sort((a, b) => b.realised - a.realised);
  const sum = (L, f) => L.reduce((s, x) => s + (f(x) || 0), 0), priced = held.filter((p) => p.value != null);
  return { held, closed, value: sum(priced, (p) => p.value), cost: sum(priced, (p) => p.cost), realised: sum(rows, (p) => p.realised), noPrice: held.length - priced.length };
}

// ---------------------------------------------------------------- what the app says about each coin

let screened = new Map(), notRated = new Map();
export function setSignals(results, skipped) {
  screened = new Map(results.map((r) => [r.coin.id, r]));
  notRated = new Map(skipped.map((x) => [x.skip.id, x.why]));
  if (active && !screen && !setting) render();
}
// First thing you see before you have a wallet, below your coins once you do
function drawGuide() {
  const box = $("#wallet-guide"), main = $("#portfolio");
  if (!box) return;
  const coins = Object.values(cat?.byId || {}).filter((c) => isCoin(c.id) && isPeer({ id: c.id, symbol: c.s, name: c.n, current_price: 1 }));
  const memes = cat ? [...cat.mints.values()].filter((c) => c?.label === "PASS").length : 0;
  box.innerHTML = guideHtml(coins, memes, box.querySelector("details")?.open);
  cfg.addrs.length || cfg.manual.length ? main.after(box) : main.before(box);
}
const memeOf = (coin) => { const m = coin.startsWith("solana:") ? coin.slice(7) : cat?.byId[coin]?.p.solana; return m && cat?.mints.has(m) ? { m, c: cat.mints.get(m) } : null; };
function verdict(coin) {
  const r = screened.get(coin), k = memeOf(coin), out = [];
  if (k?.c?.label === "PASS") out.push({ cls: "good", label: "On the memecoin list", why: "It passes every memecoin rule right now." });
  if (r) out.push({ cls: SIGNALS[r.acc.signal].cls, label: SIGNALS[r.acc.signal].label, why: { buy: "It passes every bear-market buy rule right now.", watch: "It's close, but it doesn't pass every bear-market buy rule right now.", avoid: "It fails the bear-market buy rules right now." }[r.acc.signal] });
  if (k && k.c?.label !== "PASS" && !out.length) out.push(k.c?.label === "NEAR" ? { cls: "warn", label: "Nearly on the list", why: `Misses a memecoin rule: ${k.c.failed.map((f) => f.replace(/\s*\(.*?\)\s*/g, " ").trim()).join(", ")}.` } : { cls: "bad", label: "Not on the list", why: "The memecoin scan checked it and it didn't pass." });
  if (!out.length) out.push({ cls: "none", label: !screened.size && !coin.includes(":") ? "Checking…" : "Not rated", why: notRated.has(coin) ? `The app can't rate this coin (${notRated.get(coin)}).` : "The app doesn't cover this coin, so it has no view on it." });
  return out.find((v) => v.cls === "good") || out[0];
}
// Your coins side by side with the app's current picks
function compare(s) {
  if (!screened.size) return "";
  const held = new Set(s.held.filter((p) => p.value >= 1).map((p) => p.coin)), heldMint = new Set([...held].map((c) => memeOf(c)?.m).filter(Boolean));
  const picks = [...[...screened.values()].filter((r) => r.acc.signal === "buy").sort((a, b) => b.acc.score - a.acc.score).map((r) => ({ name: r.coin.symbol.toUpperCase(), full: r.coin.name, have: held.has(r.coin.id) })), ...[...cat.mints.values()].filter((c) => c?.label === "PASS").map((c) => ({ name: c.symbol, full: c.name, have: heldMint.has(c.mint) }))];
  const good = s.held.filter((p) => p.value >= 1 && verdict(p.coin).cls === "good"), share = s.value > 0 ? Math.round((100 * good.reduce((n, p) => n + p.value, 0)) / s.value) : 0;
  const have = picks.filter((p) => p.have), not = picks.filter((p) => !p.have), list = (L) => L.map((p) => `<span class="ptag" title="${esc(p.full)}">${esc(p.name)}</span>`).join("");
  return `<section class="card pcmp"><h2>Compared with the app's picks</h2>
    ${picks.length ? `<p>${good.length ? `<b>${share}%</b> of your money is in coins the app picks right now.` : "None of your coins are on the app's pick lists right now."}</p>
    ${have.length ? `<div class="pset"><span>Picks you own</span><div>${list(have)}</div></div>` : ""}
    ${not.length ? `<div class="pset"><span>Picks you don't own</span><div>${list(not.slice(0, 12))}${not.length > 12 ? `<span class="muted small">+${not.length - 12} more</span>` : ""}</div></div>` : ""}` : `<p>The app has no picks right now, so there's nothing to match.</p>`}
    <p class="fine">Picks come from the Bear-market buys and Memecoins tabs and change as the rules are rechecked. They aren't proven to beat Bitcoin.</p></section>`;
}

// ---------------------------------------------------------------- drawing

const COLOURS = 7; // the 8th slice and beyond share one "Everything else" slice
function ring(s) {
  const key = ringBy === "cost" ? (p) => p.cost : (p) => p.value || 0;
  const L = s.held.filter((p) => key(p) > 0), total = L.reduce((x, p) => x + key(p), 0);
  if (!total) return "";
  // colours follow the coin (order of first purchase), so they don't jump when sizes change
  const order = [...s.held].sort((a, b) => a.first - b.first), top = new Set([...L].sort((a, b) => key(b) - key(a)).slice(0, L.length > COLOURS + 1 ? COLOURS : COLOURS + 1).map((p) => p.mint));
  let c = 0;
  for (const p of order) p.colour = top.has(p.mint) ? (c++ % 8) + 1 : 0;
  const parts = L.filter((p) => p.colour).sort((a, b) => key(b) - key(a)).map((p) => ({ id: p.mint, v: key(p), c: `var(--c${p.colour})`, name: p.symbol }));
  const rest = L.filter((p) => !p.colour).reduce((x, p) => x + key(p), 0);
  if (rest) parts.push({ id: "rest", v: rest, c: "var(--text-secondary)", name: "Everything else" });
  const R = 82, C = 2 * Math.PI * R, sep = parts.length > 1 ? 3 : 0;
  let at = 0;
  const arcs = parts.map((p) => {
    const len = (p.v / total) * C, vis = Math.max(1.5, len - sep), a = `<circle class="slice ${chosen && chosen !== p.id ? "dim" : ""}" data-slice="${p.id}" tabindex="0" role="button" aria-label="${esc(p.name)}, ${((100 * p.v) / total).toFixed(0)}%" r="${R}" cx="110" cy="110" style="stroke:${p.c}" stroke-dasharray="${vis} ${C - vis}" stroke-dashoffset="${-at - sep / 2}"></circle>`;
    at += len;
    return a;
  }).join("");
  const p = chosen && s.held.find((x) => x.mint === chosen), share = p && (100 * key(p)) / total;
  const mid = p ? `<b>${esc(p.symbol)}</b><span class="rbig">${share.toFixed(share < 10 ? 1 : 0)}%</span><span>${usd(key(p))}</span>${p.gain != null ? `<span class="${cls(p.gain)}">${usd(p.gain, true)}</span>` : ""}`
    : chosen === "rest" ? `<b>Everything else</b><span class="rbig">${((100 * rest) / total).toFixed(0)}%</span><span>${usd(rest)}</span>`
    : `<b>${ringBy === "cost" ? "You put in" : "Worth now"}</b><span class="rbig">${usd(total)}</span><span>${L.length} coin${L.length > 1 ? "s" : ""}</span>`;
  return `<div class="ringbox"><div class="ring"><svg viewBox="0 0 220 220" aria-label="Share of each coin in your portfolio">${arcs}</svg><div class="rmid">${mid}</div></div>
    <div class="seg" role="group" aria-label="Show the ring by"><button data-ring="value" aria-pressed="${ringBy === "value"}">Worth now</button><button data-ring="cost" aria-pressed="${ringBy === "cost"}">Put in</button></div></div>`;
}

const LABEL = { buy: "Bought", sell: "Sold", received: "Received", sent: "Sent out", held: "Already held" };
function events(p) {
  return [...p.events].reverse().filter((e) => e.type === "sent" || e.usd >= 0.01 || e.set).map((e) => {
    const each = e.qty ? e.usd / e.qty : 0, since = ["buy", "received", "held"].includes(e.type) && p.price > 0 && each > 0 ? 100 * (p.price / each - 1) : null;
    const right = e.type === "sell" ? (e.gain == null ? "" : `<span class="${cls(e.gain)}">${usd(e.gain, true)} ${e.gain < 0 ? "loss" : "profit"}</span>`) : since == null ? "" : `<span class="${cls(since)}">${pct(since)} since</span>`;
    const tail = [e.link ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">proof</a>` : e.manual ? "typed in" : "", e.manual ? `<button class="linkish" data-del="${esc(e.manual)}">remove</button>` : e.key ? `<button class="linkish" data-set="${esc(e.key)}">${e.set ? "change what I paid" : "set what I paid"}</button>` : ""].filter(Boolean).join(" · ");
    const edit = e.key && setting === e.key ? `<form class="setpaid" data-key="${esc(e.key)}"><label>What you really paid for these, in dollars<input name="v" type="number" min="0" step="any" inputmode="decimal" value="${e.set ? e.usd : ""}" required></label><button class="btn primary">Save</button>${e.set ? '<button class="btn" type="button" data-unset>Use that day\'s price</button>' : ""}</form>` : "";
    return `<li><span class="edot ${e.type}"></span><span><b>${LABEL[e.type]} ${qty(e.qty)}</b><small>${date(e.t)}${e.type === "sent" ? "" : ` at ${price(each)} each`}${e.set ? " (your figure)" : e.est ? " (estimated)" : ["received", "held"].includes(e.type) ? " (that day's price)" : ""}${tail ? " · " + tail : ""}</small>${edit}</span><span class="er">${e.type === "sent" ? "" : `<b>${usd(e.usd)}</b>`}${right}</span></li>`;
  }).join("");
}

function row(p) {
  const open = opened.has(p.mint), g = p.gain, gp = p.cost > 0.005 && g != null ? (100 * g) / p.cost : null, avg = p.qty ? p.cost / p.qty : 0;
  return `<div class="prow ${chosen === p.mint ? "on" : ""}"><button class="phead" data-open="${esc(p.mint)}" aria-expanded="${open}">
      <span class="pdot" style="background:${p.colour ? `var(--c${p.colour})` : "var(--text-secondary)"}"></span>
      ${p.icon ? `<img src="${esc(p.icon)}" alt="" width="36" height="36" onerror="this.style.visibility='hidden'">` : `<span class="noimg">${esc(p.symbol[0])}</span>`}
      <span class="pname"><b>${esc(p.symbol)} <em class="vd ${verdict(p.coin).cls}">${esc(verdict(p.coin).label)}</em></b><small>${p.buys.length ? `${p.buys.length} buy${p.buys.length > 1 ? "s" : ""} · cost ${usd(p.cost)}` : `Received · from ${usd(p.cost)}`}</small></span>
      <span class="pval"><b>${p.value == null ? "No price" : usd(p.value)}</b>${g == null ? "" : `<small class="${cls(g)}">${usd(g, true)}${gp == null ? "" : ` (${pct(gp)})`}</small>`}</span>
    </button>${open ? `<div class="pbody"><p class="vwhy">${esc(verdict(p.coin).why)}</p><dl><div><dt>You hold</dt><dd>${qty(p.qty)}</dd></div><div><dt>Average price paid</dt><dd>${price(avg)}</dd></div><div><dt>Price now</dt><dd>${price(p.price)}</dd></div>${p.sells.length ? `<div><dt>Made from sales</dt><dd class="${cls(p.realised)}">${usd(p.realised, true)}</dd></div>` : ""}</dl><ul class="evs">${events(p)}</ul></div>` : ""}</div>`;
}

const mask = (a) => (a.length > 16 ? a.slice(0, 7) + "…" + a.slice(-5) : a);
function chips() {
  return draft.addrs.map((a, i) => `<li><b>${esc(NETWORKS[a.net].name)}</b><span title="${esc(a.address)}">${esc(mask(a.address))}</span><button type="button" data-rm="${i}" aria-label="Remove ${esc(NETWORKS[a.net].name)} address">×</button></li>`).join("");
}
function setupForm() {
  const sol = draft.addrs.some((a) => a.net === "solana"), evm = draft.addrs.some((a) => a.net === "evm");
  return `<form id="pform" class="card pform" autocomplete="off">
    <h2>Watch my wallet</h2>
    <p class="muted">Paste your wallet address. That's all you enter: the app finds every coin that arrives, with the date, amount, cost and profit or loss.</p>
    <div class="addrow"><label>Wallet address<input name="a" placeholder="Bitcoin, 0x…, Solana, XRP…" spellcheck="false" autocapitalize="off"></label><button class="btn" type="submit" name="do" value="add">Add</button></div>
    <p class="perr" id="perr" role="alert"></p>
    <ul class="chips" id="chips">${chips()}</ul>
    <details class="how"><summary>Which networks and coins work?</summary><p><b>Watched automatically:</b> Solana (all memecoins), Bitcoin, Ethereum and its tokens (LINK, UNI, AAVE, PEPE, ENA, OKB…), BNB, Base, Arbitrum, Hyperliquid, XRP, Dogecoin, Tron, Stellar, Sui, Hedera, Zcash, Litecoin, Bitcoin Cash, Avalanche, TON and Algorand.</p><p><b>Can't be watched:</b> Bittensor, Monero, Cardano and coins still sitting on an exchange. If you want those included you can <button class="linkish" type="button" data-p="add">add them by hand</button>.</p><p>Wallet apps like Trust Wallet give you a separate address for each network. Open a coin and tap Receive to copy its address. All Ethereum tokens share one 0x address.</p></details>
    <div id="keybox" ${sol || evm ? "" : "hidden"}><label>Free Alchemy key ${sol ? "" : '<small class="muted">(optional: adds BNB, Base, Arbitrum and others. Ethereum works without it)</small>'}<input name="key" type="password" value="${esc(draft.key)}" placeholder="Paste your key" spellcheck="false"></label>
    <details class="how"><summary>How do I get a free key?</summary><ol><li>Open <a href="https://dashboard.alchemy.com/signup" target="_blank" rel="noopener">alchemy.com</a> and sign up for the Free plan.</li><li>Create an app and turn on Solana, Ethereum, BNB, Base, Arbitrum and Hyperliquid.</li><li>Copy its API key and paste it above. You only do this once.</li></ol><p class="muted">Free services without a key only keep about 10 days of Solana history. A Helius key also works, but only for Solana.</p></details></div>
    <label>Track purchases from<select name="since"><option value="0">The very beginning</option><option value="365">The last year</option><option value="90">The last 90 days</option><option value="1">Today onwards</option>${cfg.since ? `<option value="keep" selected>${date(cfg.since)} (current)</option>` : ""}</select></label>
    <div class="pbtns"><button class="btn primary" type="submit" name="do" value="save">${cfg.addrs.length ? "Save" : "Start watching"}</button>${data || cfg.addrs.length || cfg.manual.length ? `<button class="btn" type="button" data-p="cancel">Cancel</button>` : ""}${cfg.addrs.length ? `<button class="btn" type="button" data-p="forget">Remove everything</button>` : ""}</div>
    <p class="fine">🔒 Saved only in this browser. To read your history, each address is sent to that network's public data service. <b>Never type your seed phrase or private key here or anywhere else.</b></p>
  </form>`;
}
function addForm() {
  const L = [...Object.values(cat?.byId || {}).map((c) => `${c.n} (${c.s})`)];
  return `<form id="padd" class="card pform" autocomplete="off">
    <h2>Type in a purchase</h2>
    <p class="muted">For coins on an exchange, or on a network the app can't watch. Don't add coins that are already in a watched wallet, or they'll count twice.</p>
    <label>Coin<input name="coin" list="coinlist" placeholder="Name or ticker" required><datalist id="coinlist">${L.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
    <div id="cfound" class="cfound"></div>
    <div class="two"><label>I<select name="side"><option value="buy">Bought</option><option value="sell">Sold</option></select></label><label>Date<input name="date" type="date" max="${new Date().toLocaleDateString("en-CA")}" value="${new Date().toLocaleDateString("en-CA")}" required></label></div>
    <div class="two"><label>Amount of coins<input name="qty" type="number" min="0" step="any" inputmode="decimal" placeholder="0.5" required></label><label>Total in dollars<input name="usd" type="number" min="0" step="any" inputmode="decimal" placeholder="150" required></label></div>
    <button type="button" class="linkish left" data-p="dayprice">I don't remember: use that day's price</button>
    <p class="perr" id="perr" role="alert"></p>
    <div class="pbtns"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-p="cancel">Cancel</button></div>
  </form>`;
}

function render() {
  const box = $("#portfolio");
  if (!box || !active) return;
  if (!cfg.addrs.length && !cfg.manual.length && !screen) { screen = "setup"; draft = { addrs: [], key: cfg.key }; }
  if (screen) {
    const id = screen === "setup" ? "#pform" : "#padd"; // don't wipe what's being typed
    if (!$(id)) { box.innerHTML = screen === "setup" ? setupForm() : addForm(); window.scrollTo(0, 0); }
    return;
  }
  if (setting && $(".setpaid")) return;
  const bar = busy ? `<p class="pstat"><span class="spinner"></span>${esc(note)}</p>` : "";
  const buttons = `<div class="pbtns"><button class="btn" data-p="refresh" ${busy ? "disabled" : ""}>Refresh</button><button class="btn" data-p="edit">Edit addresses</button>${data ? `<span class="muted small">Updated ${new Date(data.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>` : ""}</div>`;
  if (!data) { box.innerHTML = `<div class="card">${bar || `<p>${esc(error || "Ready.")}</p>`}${busy ? "" : buttons}</div>`; return; }
  const s = summary(), gain = s.value - s.cost, gp = s.cost > 0 ? (100 * gain) / s.cost : 0, r = ring(s), wasOpen = $(".pclosed")?.open;
  const offNames = data.off.filter((c) => s.held.some((p) => p.coin === c && (p.value ?? 0) >= 1)).map((c) => data.info[c]?.symbol || "?");
  const warn = [...data.problems, offNames.length ? `The history found doesn't fully explain your ${offNames.join(", ")} balance${offNames.length > 1 ? "s" : ""}, so what you paid is partly estimated` : "", s.noPrice ? `${s.noPrice} coin${s.noPrice > 1 ? "s have" : " has"} no market price and ${s.noPrice > 1 ? "aren't" : "isn't"} in the totals` : ""].filter(Boolean);
  const all = gain + s.realised;
  box.innerHTML = `${s.held.length ? `<section class="card phero">
      <div class="ptop"><span class="muted">Your portfolio is worth</span><b class="ptotal">${usd(s.value)}</b><span class="pgain ${cls(gain)}">${gain >= 0 ? "▲" : "▼"} ${usd(gain, true)} (${pct(gp)})</span></div>
      <div class="pfacts"><div><span>You put in</span><b>${usd(s.cost)}</b></div><div><span>Made from sales</span><b class="${cls(s.realised)}">${usd(s.realised, true)}</b></div><div><span>All-time ${all >= 0 ? "profit" : "loss"}</span><b class="${cls(all)}">${usd(all, true)}</b></div></div>
      ${r}</section>` : `<section class="card"><h2>No coins yet</h2><p class="muted">I read ${data.txs} transactions. Coins you buy will show up here.</p></section>`}
    ${s.held.length ? compare(s) : ""}
    ${warn.length ? `<div class="pwarn">${warn.map((w) => `<p>⚠ ${esc(w)}.</p>`).join("")}</div>` : ""}
    ${s.held.length ? `<h2 class="ph2">Your coins</h2><div class="plist">${s.held.map(row).join("")}</div>` : ""}
    ${s.closed.length ? `<details class="pclosed" ${wasOpen ? "open" : ""}><summary>Sold completely (${s.closed.length})</summary><div class="plist">${s.closed.map((p) => `<div class="prow"><button class="phead" data-open="${esc(p.mint)}" aria-expanded="${opened.has(p.mint)}"><span class="pname"><b>${esc(p.symbol)}</b><small>Put in ${usd(p.bought)}</small></span><span class="pval"><b class="${cls(p.realised)}">${usd(p.realised, true)}</b></span></button>${opened.has(p.mint) ? `<div class="pbody"><ul class="evs">${events(p)}</ul></div>` : ""}</div>`).join("")}</div></details>` : ""}
    ${data.others.length ? `<details class="pclosed"><summary>Other tokens that arrived (${data.others.length})</summary><p class="muted small">Nobody checked these and you didn't buy them, so they aren't counted. Strangers often send scam tokens: don't visit links in their names.</p><ul class="evs">${data.others.map((o) => { const i = data.info[o.coin]; return `<li><span class="edot received"></span><span><b>${esc(i.symbol)}</b><small>${qty(o.qty)} arrived ${date(o.t)} · <button class="linkish" data-keep="${esc(o.coin)}">it's mine, count it</button></small></span><span class="er"><b>${usd(o.qty * i.price)}</b></span></li>`; }).join("")}</ul></details>` : ""}
    ${error ? `<p class="perr">${esc(error)}</p>` : ""}${bar}${buttons}
    <p class="fine">${data.cash >= 0.01 ? `You also have ${usd(data.cash)} in digital dollars, not counted above. ` : ""}Costs include fees where the network shows them. Repeat buys are averaged. Coins that arrive from an exchange start at that day's price until you set what you paid. Not for tax use. Coins on an exchange aren't seen: <button class="linkish" data-p="add">add one by hand</button>.</p>`;
}

export function showPortfolio(on) {
  const was = active;
  active = on;
  $("#portfolio").hidden = $("#wallet-guide").hidden = !on;
  if (!on || was) return;
  render();
  drawGuide();
  catalog().then(() => active && drawGuide()).catch(() => {});
  if (!data || Date.now() - data.at > 5 * 60_000) sync();
}

// ---------------------------------------------------------------- actions

const say = (t) => { const e = $("#perr"); if (e) e.textContent = t; };
const phrase = (x) => x.trim().split(/\s+/).length > 5 || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(x.trim()) || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(x.trim()) || /^[0-9a-f]{64}$/i.test(x.trim());
const redraft = () => { const f = $("#pform"), key = f.key.value, since = f.since.value; draft.key = key; f.outerHTML = setupForm(); $("#pform").since.value = since; };

async function saveSetup(f, act) {
  const a = f.a.value.trim(), key = f.key.value.trim();
  if (phrase(a) || phrase(key)) { f.a.value = ""; f.key.value = ""; return say("Stop: that looks like a seed phrase or private key. Never paste it anywhere. I've cleared it, and it wasn't saved or sent."); }
  if (a) {
    const net = detect(a);
    if (!net) return say("I don't recognize that address. Copy it again from your wallet app's Receive screen.");
    if (draft.addrs.some((x) => x.address.toLowerCase() === a.toLowerCase())) return say("You've already added that one.");
    draft.addrs.push({ net, address: a }); redraft();
    if (act === "add") return $("#pform").a.focus();
  } else if (act === "add") return say("Paste an address first.");
  if (!draft.addrs.length) return say("Add at least one address.");
  const g = $("#pform"), sol = draft.addrs.some((x) => x.net === "solana");
  if (sol && !key) return say("Solana needs a free key. See \"How do I get a free key?\"");
  if (sol) {
    say("Checking your key…");
    try { /^https:\/\//.test(key) ? useRpc(key, 8) : useKey(key); await checkKey(); } catch { return say("That key didn't work. Check that you copied all of it, and that Solana is turned on for it."); }
  }
  const d = g.since.value, since = d === "keep" ? cfg.since : d === "0" ? 0 : d === "1" ? Math.floor(new Date().setHours(0, 0, 0, 0) / 1000) : Math.floor(Date.now() / 1000) - d * 86400;
  cfg = { ...cfg, addrs: draft.addrs, key, since };
  save(); screen = null; data = null; error = ""; $("#pform")?.remove(); sync();
}

let picked = null;
async function findCoin(q) {
  await catalog().catch(() => {});
  const x = q.trim().toLowerCase(), local = Object.values(cat?.byId || {}).filter((c) => `${c.n} (${c.s})`.toLowerCase() === x || c.s.toLowerCase() === x || c.n.toLowerCase() === x);
  if (local.length === 1) return local[0];
  const L = await searchCoins(q);
  if (L.length === 1) return L[0];
  $("#cfound").innerHTML = L.length ? `<p class="muted">Which one?</p>${L.map((c) => `<button type="button" class="chip" data-pick='${esc(JSON.stringify(c))}'>${esc(c.n)} (${esc(c.s)})</button>`).join("")}` : "";
  return null;
}
const when = (f) => { const t = Date.parse(f.date.value + "T12:00:00") / 1000; return Math.min(t, Date.now() / 1000 - 60); };

document.addEventListener("submit", async (e) => {
  const f = e.target;
  if (f.id === "pform") { e.preventDefault(); saveSetup(f, e.submitter?.value || "add"); }
  else if (f.id === "padd") {
    e.preventDefault();
    const q = +f.qty.value, u = +f.usd.value;
    try { if (!picked) picked = await findCoin(f.coin.value); } catch { return say("Couldn't look up that coin. Try again in a minute."); }
    if (!picked) return say($("#cfound").innerHTML ? "Pick the right coin above, then press Save." : "No coin found with that name.");
    if (!(q > 0)) return say("Enter how many coins.");
    cfg.manual.push({ id: Date.now().toString(36), coin: { id: picked.id, s: picked.s, n: picked.n, img: picked.img }, side: f.side.value, t: when(f), qty: q, usd: u });
    save(); picked = null; screen = null; f.remove(); render(); sync();
  } else if (f.classList.contains("setpaid")) { e.preventDefault(); cfg.paid[f.dataset.key] = +f.v.value; save(); setting = null; f.remove(); sync(); }
});
document.addEventListener("input", (e) => { if (e.target.closest?.("#padd") && e.target.name === "coin") { picked = null; $("#cfound").innerHTML = ""; } });
document.addEventListener("click", async (e) => {
  if (!active || e.target.closest("a")) return;
  const el = (a) => e.target.closest(`[data-${a}]`)?.dataset[a];
  const slice = el("slice"), open = el("open"), ringTo = el("ring"), act = el("p"), set = el("set"), del = el("del"), rm = el("rm"), pick = el("pick"), keep = el("keep");
  const redraw = () => { $(".setpaid")?.remove(); setting = null; render(); };
  if (keep) { cfg.keep.push(keep); save(); sync(); }
  else if (slice) { chosen = chosen === slice ? null : slice; redraw(); }
  else if (set) { $(".setpaid")?.remove(); setting = null; render(); setting = set; const s = summary(), html = [...s.held, ...s.closed].find((p) => p.events.some((x) => x.key === set)); if (html) { const b = document.querySelector(`[data-set="${CSS.escape(set)}"]`)?.closest("ul"); if (b) b.innerHTML = events(html); $(".setpaid input")?.focus(); } }
  else if (e.target.closest("[data-unset]")) { delete cfg.paid[setting]; save(); $(".setpaid").remove(); setting = null; sync(); }
  else if (del && confirm("Remove this typed-in purchase?")) { cfg.manual = cfg.manual.filter((m) => m.id !== del); save(); if (!cfg.manual.length && !cfg.addrs.length) data = null; render(); sync(); }
  else if (open) { opened.has(open) ? opened.delete(open) : opened.add(open); chosen = opened.has(open) ? open : null; redraw(); }
  else if (ringTo) { ringBy = ringTo; redraw(); }
  else if (rm != null) { draft.addrs.splice(+rm, 1); redraft(); }
  else if (pick) { picked = JSON.parse(pick); $("#padd").coin.value = `${picked.n} (${picked.s})`; $("#cfound").innerHTML = ""; say(""); }
  else if (act === "refresh") { redraw(); sync(); }
  else if (act === "edit") { screen = "setup"; draft = { addrs: [...cfg.addrs], key: cfg.key }; $("#portfolio").innerHTML = ""; render(); }
  else if (act === "add") { await catalog().catch(() => {}); picked = null; screen = "add"; $("#portfolio").innerHTML = ""; render(); }
  else if (act === "cancel") { screen = null; $("#portfolio").innerHTML = ""; render(); }
  else if (act === "dayprice") {
    const f = $("#padd");
    try {
      say("Looking up the price…"); picked ??= await findCoin(f.coin.value);
      if (!picked) return say("Pick the coin first.");
      if (!(+f.qty.value > 0)) return say("Enter how many coins first.");
      const now = (await fetchPrices([picked.id]))[picked.id], p = (cat?.byId[picked.id] && (await pastPrice(picked.id, when(f), now))) || (await dayPrice(picked.id, when(f)));
      if (!p) return say("No price found for that day. Type in what you paid.");
      f.usd.value = (p * f.qty.value).toFixed(2); say("");
    } catch { say("No price found for that day. Type in what you paid."); }
  }
  else if (act === "forget" && confirm("Remove your addresses, key and typed-in purchases from this browser? Your coins aren't affected.")) {
    for (const a of cfg.addrs) store.del(`addr:${a.net}:${a.address}:${cfg.since}`);
    store.del("wallet:" + cfg.addrs.filter((a) => a.net === "solana").map((a) => a.address).join(","));
    cfg = { addrs: [], key: "", since: 0, manual: [], paid: {}, keep: [] }; localStorage.removeItem(CFG); data = null; screen = null; $("#portfolio").innerHTML = ""; render();
  }
});
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset?.slice) { e.preventDefault(); chosen = chosen === e.target.dataset.slice ? null : e.target.dataset.slice; render(); } });
// while the tab is open: live prices every minute, new transactions every 5 minutes
setInterval(() => { if (active && data && document.visibilityState === "visible" && !screen && !setting) Math.floor(Date.now() / 60_000) % 5 ? refreshPrices().catch(() => {}) : sync(); }, 60_000);
