#!/usr/bin/env node
// Runs on GitHub after the memecoin scan. Writes two files for the site:
//   market.json  exit indicators and which alert step the market is on
//   track.json   public record: every signal, its price that day, and how it did vs Bitcoin
// History lives in the folder given by RECORD_DIR (the repo's `record` branch), so every
// change to the record is a dated commit that can't be quietly rewritten.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runScreen } from "../js/pipeline.js";
import { isExcluded } from "../js/data.js";
import { fetchBtcHistory, btcIndicators, hotCount, step, INDICATORS, BREAK_DAYS, WARN_AT, NEAR_HIGH } from "./exit.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const REC = process.env.RECORD_DIR || join(DIR, "record");
mkdirSync(REC, { recursive: true });
const DAY = 864e5, RELOG_DAYS = 90, MARKS = [30, 90, 180, 365];
const today = new Date().toISOString().slice(0, 10);
const read = (f, d) => (existsSync(join(REC, f)) ? JSON.parse(readFileSync(join(REC, f), "utf8")) : d);
async function getJSON(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { if (i === 2) throw e; await new Promise((s) => setTimeout(s, 3000 * (i + 1))); }
  }
}

const [screen, history, fng] = await Promise.all([
  runScreen(50),
  fetchBtcHistory(getJSON),
  getJSON("https://api.alternative.me/fng/?limit=1").then((j) => +j.data[0].value).catch(() => null),
]);
const { results } = screen;
if (results.length < 25) throw new Error(`only ${results.length} coins could be checked; not updating`);
const btc = results.find((r) => r.coin.symbol.toLowerCase() === "btc");
if (!btc) throw new Error("no Bitcoin data; not updating");

// ---------------- exit signal ----------------
const rows = btcIndicators(history), now = rows.at(-1);
if (Date.now() - Date.parse(now.d) > 5 * DAY) throw new Error(`Bitcoin history stops at ${now.d}; not updating`);
const trend = results.filter((r) => r.aboveSma200 !== null);
now.breadth = (100 * trend.filter((r) => r.aboveSma200).length) / trend.length;
const back = (bars) => (bars.length > 90 ? bars.at(-1).c / bars.at(-91).c : null);
const alts = results.filter((r) => r !== btc && back(r.bars));
now.alt = (100 * alts.filter((r) => back(r.bars) > back(btc.bars)).length) / alts.length;
now.fng = fng;
const under = rows.slice(-BREAK_DAYS).every((r) => r.mayer < 1);
const state = step(read("exit-state.json", {}), now, under);
const stage = state.warnedOn ? "warning" : state.brokeOn && !state.armedOn ? "broken" : "calm";
const market = {
  ranAt: new Date().toISOString(), dataDay: now.d, stage, ...state,
  hot: hotCount(now), warnAt: WARN_AT, nearHighPct: NEAR_HIGH * 100, belowHighPct: +(100 * (1 - now.p / now.high)).toFixed(1),
  indicators: INDICATORS.map((k) => ({ ...k, value: now[k.key] == null ? null : +now[k.key].toFixed(2), hot: now[k.key] != null && now[k.key] >= k.at })),
};

// ---------------- coin catalog (Portfolio tab) ----------------
// The app's top 100 coins with their address on each network, so purchases can be recognised
const CG = "https://api.coingecko.com/api/v3";
const catalog = await (async () => {
  const top = await getJSON(`${CG}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=200&page=1`), all = await getJSON(`${CG}/coins/list?include_platform=true`);
  const where = new Map(all.map((c) => [c.id, c.platforms || {}]));
  // digital dollars count as money; wrapped coins count as the real thing
  const usd = ["tether", "usd-coin", "dai", "usds", "usdt0", "bridged-usdc-arbitrum", "bridged-usdc-polygon-pos-bridge", "first-digital-usd", "paypal-usd", "usd1-wlfi"].map((id) => ({ id, usd: 1, p: where.get(id) || {} }));
  const wrapped = { weth: "ethereum", "wrapped-bitcoin": "bitcoin", "coinbase-wrapped-btc": "bitcoin", wbnb: "binancecoin", "wrapped-hype": "hyperliquid", "wrapped-avax": "avalanche-2", "wrapped-solana": "solana", "ethereum-wormhole": "ethereum", "wrapped-btc-wormhole": "bitcoin", "l2-standard-bridged-weth-base": "ethereum", "l2-standard-bridged-weth-optimism": "ethereum", "arbitrum-bridged-weth-arbitrum-one": "ethereum", "binance-bitcoin": "bitcoin", "binance-peg-weth": "ethereum" };
  const extra = [...usd, ...Object.entries(wrapped).map(([id, as]) => ({ id, as, p: where.get(id) || {} }))].filter((c) => Object.keys(c.p).length);
  return extra.concat(top.filter((c) => !isExcluded(c)).slice(0, 110).map((c) => ({ id: c.id, s: c.symbol.toUpperCase(), n: c.name, img: c.image, p: Object.fromEntries(Object.entries(where.get(c.id) || {}).filter(([k, v]) => k && v)) })));
})().catch((e) => { console.log(`coin catalog unchanged: ${e.message}`); return null; });
if (catalog) writeFileSync(join(DIR, "coins.json"), JSON.stringify(catalog));

// ---------------- track record ----------------
const rec = read("record.json", { started: today, entries: [] });
const memes = existsSync(join(DIR, "memecoins.json")) ? JSON.parse(readFileSync(join(DIR, "memecoins.json"), "utf8")).coins.filter((c) => c.label === "PASS") : null;
const price = new Map(results.map((r) => [r.coin.id, r.price]));
const btcNow = btc.price;

const mints = [...new Set([...(memes || []).map((c) => c.mint), ...rec.entries.filter((e) => e.kind === "meme").map((e) => e.id)])];
const best = new Map();
for (let i = 0; i < mints.length; i += 30) {
  const ps = await getJSON(`https://api.dexscreener.com/tokens/v1/solana/${mints.slice(i, i + 30).join(",")}`).catch(() => []);
  for (const p of ps) {
    const m = p.baseToken?.address, liq = p.liquidity?.usd || 0;
    if (m && +p.priceUsd > 0 && liq > (best.get(m) ?? -1)) { best.set(m, liq); price.set(m, +p.priceUsd); }
  }
}
// big coins that dropped out of the top 50 are still followed
for (const id of new Set(rec.entries.filter((e) => e.kind === "coin" && !price.has(e.id)).map((e) => e.id))) {
  const e = rec.entries.find((x) => x.id === id);
  const t = await getJSON(`https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${e.symbol}_USDT`).catch(() => null);
  if (+t?.[0]?.last > 0) price.set(id, +t[0].last);
}

const log = (kind, id, symbol, name) => {
  if (!price.get(id)) return;
  const prev = rec.entries.filter((e) => e.id === id).at(-1);
  if (prev && Date.parse(today) - Date.parse(prev.on) < RELOG_DAYS * DAY) return;
  rec.entries.push({ kind, id, symbol, name, on: today, price: price.get(id), btc: btcNow, marks: {} });
};
// Bitcoin itself is the yardstick, so it isn't logged as a pick
for (const r of results) if (r.acc.signal === "buy" && r !== btc) log("coin", r.coin.id, r.coin.symbol.toUpperCase(), r.coin.name);
for (const c of memes || []) log("meme", c.mint, c.symbol, c.name);

for (const e of rec.entries) {
  const p = price.get(e.id);
  if (p) { e.now = p; e.btcNow = btcNow; e.nowOn = today; } // else keep the last known price and its date
  const age = Math.round((Date.parse(today) - Date.parse(e.on)) / DAY);
  if (p) for (const m of MARKS) if (age >= m && age < m + 7 && !e.marks[m]) e.marks[m] = { ret: +(100 * (p / e.price - 1)).toFixed(1), btc: +(100 * (btcNow / e.btc - 1)).toFixed(1) };
}
writeFileSync(join(REC, "record.json"), JSON.stringify(rec, null, 1));
writeFileSync(join(REC, "exit-state.json"), JSON.stringify(state, null, 1));

const sum = (L) => {
  const r = L.map((e) => 100 * (e.now / e.price - 1)), b = L.map((e) => 100 * (e.btcNow / e.btc - 1)), avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return L.length ? { n: L.length, avg: +avg(r).toFixed(1), btc: +avg(b).toFixed(1), beat: r.filter((x, i) => x > b[i]).length } : { n: 0 };
};
const kept = rec.entries.filter((e) => e.now);
writeFileSync(join(DIR, "market.json"), JSON.stringify(market));
writeFileSync(join(DIR, "track.json"), JSON.stringify({ ranAt: market.ranAt, started: rec.started, coin: sum(kept.filter((e) => e.kind === "coin")), meme: sum(kept.filter((e) => e.kind === "meme")), entries: kept }));
console.log(`exit: ${market.hot}/11 hot, stage ${stage}; record: ${rec.entries.length} signals since ${rec.started}`);
process.exit(0);
