#!/usr/bin/env node
// Read-only test scan of Solana memecoins against the agreed rules in
// "Solana memecoin system: rules and notes". Nothing is bought, nothing is sent.
//
//   node scan.mjs     run the scan, write results.json (then: node report.mjs)
//
// Data (all free, no keys): CoinGecko (established list, all-time highs),
// GeckoTerminal (new pools, traders, daily candles), RugCheck (holders, safety,
// insiders, liquidity), DexScreener (pair age, paid boosts, X links).
//
// Two phases: first collect every coin's data, then judge. Judging last lets the
// scanner spot exchange wallets across all coins before applying holder rules.

import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;

// ---------------- agreed settings (from the rules doc) ----------------
const RULES = {
  list1: {
    minAgeDays: 365,
    minLiquidity: 1_000_000,
    maxTop10: 25,
    discountMin: 50, // % below all-time high
    discountMax: 97, // widened from 90 after the first test scan (21 Dec 2026)
  },
  list2: {
    minAgeDays: 7,
    maxAgeDays: 60,
    minMcap: 1_000_000,
    maxMcap: 50_000_000,
    minLiquidity: 150_000,
    maxTop10: 30,
    minLpLockedPct: 90,
    maxCreatorPct: 2, // "creator's wallet holds little or nothing"
    minUniqueTraders24h: 300, // "many different traders"
  },
  maxSingleHolder: 10, // automatic reject: one wallet over ~10%
  maxInsiderPct: 10, // automatic reject: insider networks hold over 10% of supply
  exchangeMinCoins: 4, // a wallet in the top holders of this many coins = an exchange
};
const LIST1_UNIVERSE = 60;

// Exchange wallets known for certain. More are detected automatically each run.
const KNOWN_EXCHANGES = {
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM": "Binance",
  "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9": "Binance",
  "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS": "Coinbase",
  "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm": "Coinbase",
  "5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD": "OKX",
  "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2": "Bybit",
  "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5": "Kraken",
};
const NOT_MEMES = new Set([
  "So11111111111111111111111111111111111111112", // SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

// ---------------- polite HTTP ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gaps = { gt: 2200, rc: 1300, ds: 250, cg: 3000 };
const last = { gt: 0, rc: 0, ds: 0, cg: 0 };
let requests = 0;
async function get(kind, url, { retries = 3, timeout = 45000 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const wait = last[kind] + gaps[kind] - Date.now();
    if (wait > 0) await sleep(wait);
    last[kind] = Date.now();
    requests++;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { accept: "application/json" } });
      if (res.status === 429 || res.status >= 500) {
        await sleep(kind === "cg" ? 65000 : 8000 * (attempt + 1));
        continue;
      }
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (e) {
      if (attempt === retries) return { error: e.message };
      await sleep(3000);
    } finally {
      clearTimeout(t);
    }
  }
  return { error: "rate limited" };
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------------- helpers ----------------
const num = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
const pct = (x) => (x === null || x === undefined ? "—" : `${x.toFixed(1)}%`);
const usd = (x) => (x === null || x === undefined ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}k` : `$${x.toFixed(0)}`);
const daysAgo = (t) => (t ? (Date.now() - t) / DAY : null);
const check = (pass, rule, value, kind = "rule") => ({ pass, rule, value, kind });

// Keep only what the rules need from a RugCheck report (full reports can be MBs).
function slim(rc) {
  if (!rc || rc.error) return rc;
  const ka = rc.knownAccounts || {};
  const holders = (rc.topHolders || []).map((h) => ({ pct: h.pct, owner: h.owner, address: h.address, insider: !!h.insider, known: ka[h.owner] || ka[h.address] || null }));
  const markets = (rc.markets || []).filter((m) => m.lp);
  const best = markets.sort((a, b) => ((b.lp.quoteUSD || 0) + (b.lp.baseUSD || 0)) - ((a.lp.quoteUSD || 0) + (a.lp.baseUSD || 0)))[0];
  const dec = rc.token?.decimals || 0;
  const supplyRaw = Number(rc.token?.supply || 0);
  const insiderRaw = (rc.insiderNetworks || []).reduce((s, n) => s + Number(n.currentHolding ?? n.tokenAmount ?? 0), 0);
  return {
    holders,
    mintOn: !!(rc.mintAuthority || rc.token?.mintAuthority),
    freezeOn: !!(rc.freezeAuthority || rc.token?.freezeAuthority),
    dangers: (rc.risks || []).filter((r) => r.level === "danger").map((r) => r.name),
    rugged: !!rc.rugged,
    score: rc.score_normalised,
    liquidity: rc.totalMarketLiquidity ?? null,
    totalHolders: rc.totalHolders ?? null,
    creatorPct: supplyRaw ? (Number(rc.creatorBalance || 0) / supplyRaw) * 100 : null,
    insiderWallets: rc.graphInsidersDetected || 0,
    insiderNetworks: (rc.insiderNetworks || []).length,
    insiderPct: supplyRaw ? (insiderRaw / supplyRaw) * 100 : null,
    lpLockedPct: best?.lp?.lpLockedPct ?? null,
    lockers: Object.keys(rc.lockers || {}).length,
    launchpad: rc.launchpad?.name || (rc.deployPlatform && rc.deployPlatform !== "unknown" ? rc.deployPlatform : null),
    detectedAt: rc.detectedAt ? Date.parse(rc.detectedAt) : null,
    symbol: rc.tokenMeta?.symbol,
    name: rc.tokenMeta?.name,
    _decimalsCheck: dec,
  };
}

// Wallets in the top holders of many different coins are exchanges: real whales
// rarely hold big shares of many unrelated memecoins at once.
function detectExchanges(raws, learned) {
  const seen = new Map();
  for (const r of raws) {
    if (!r.rc || r.rc.error) continue;
    for (const owner of new Set(r.rc.holders.filter((h) => !h.known).map((h) => h.owner))) {
      seen.set(owner, (seen.get(owner) || 0) + 1);
    }
  }
  const found = { ...learned };
  for (const [owner, n] of seen) if (n >= RULES.exchangeMinCoins) found[owner] ??= `exchange (in top holders of ${n} coins)`;
  return found;
}

function holderAnalysis(rc, exchanges) {
  const rows = rc.holders.map((h) => {
    const ex = KNOWN_EXCHANGES[h.owner] || KNOWN_EXCHANGES[h.address] || exchanges[h.owner];
    const label = ex ? { type: "EXCHANGE", name: KNOWN_EXCHANGES[h.owner] || KNOWN_EXCHANGES[h.address] || "Exchange (detected)" } : h.known;
    return { pct: h.pct, owner: h.owner, insider: h.insider, label };
  });
  const counted = rows.filter((h) => !h.label || h.label.type === "CREATOR");
  return { rows, top10: counted.slice(0, 10).reduce((s, h) => s + h.pct, 0), biggest: counted[0]?.pct ?? 0 };
}

function safetyChecks(rc, h, rules, isNew) {
  const out = [];
  out.push(check(!rc.mintOn && !rc.freezeOn, "Mint and freeze turned off", `${rc.mintOn ? "MINT ON" : "mint off"}, ${rc.freezeOn ? "FREEZE ON" : "freeze off"}`));
  out.push(check(h.top10 < rules.maxTop10, `Top 10 holders under ${rules.maxTop10}% (excl. pools, lockers, exchanges)`, pct(h.top10)));
  out.push(check(!rc.dangers.length && !rc.rugged, "Not rated 'danger' or rugged on RugCheck", rc.rugged ? "RUGGED" : rc.dangers.length ? rc.dangers.join("; ") : `risk score ${rc.score ?? "?"}/100, no danger flags`, "reject"));
  out.push(check(h.biggest <= RULES.maxSingleHolder, `No single wallet over ${RULES.maxSingleHolder}%`, `largest ${pct(h.biggest)}`, "reject"));
  // Networks can overlap, so their sum can double-count: use the sum capped at the
  // largest share any set of wallets could hold (100%), and say when it was capped.
  const ip = rc.insiderPct === null ? null : Math.min(rc.insiderPct, 100);
  const insText = rc.insiderNetworks
    ? `insider networks hold ${pct(ip)}${rc.insiderPct > 100 ? " (overlapping networks, capped)" : ""} (${rc.insiderWallets.toLocaleString()} wallets, ${rc.insiderNetworks} networks)`
    : "none detected";
  if (isNew) out.push(check(ip === null || ip <= RULES.maxInsiderPct, `Insider/bundled wallets hold ${RULES.maxInsiderPct}% or less`, insText, "reject"));
  // established coins: airdrops and old distributions show up as "insider networks", so it's a note only
  else out.push(check(null, "Insider/bundled wallet networks (note only for established coins)", insText, "info"));
  return out;
}

function candlesCheck(ohlcv) {
  const rows = (ohlcv || []).map((r) => ({ t: r[0] * 1000, h: +r[2], l: +r[3], c: +r[4] })).sort((a, b) => a.t - b.t);
  if (rows.length < 10) return { ok: null, text: `only ${rows.length} days of candles` };
  let peak = 0, peakI = 0;
  rows.forEach((r, i) => { if (r.h > peak) { peak = r.h; peakI = i; } });
  const afterPeakLow = Math.min(...rows.slice(peakI).map((r) => r.l));
  const dump = (1 - afterPeakLow / peak) * 100;
  const last7 = rows.slice(-7), prev7 = rows.slice(-14, -7);
  const higherLows = prev7.length ? Math.min(...last7.map((r) => r.l)) > Math.min(...prev7.map((r) => r.l)) : null;
  const lastClose = rows[rows.length - 1].c;
  const peakX = lastClose > 0 ? peak / lastClose : null;
  return { peakX, peakDate: new Date(rows[peakI].t).toISOString().slice(0, 10), ok: dump >= 30 && higherLows === true, text: `fell ${dump.toFixed(0)}% from its peak; ${higherLows === null ? "not enough data for lows" : higherLows ? "this week's low is above last week's (higher lows)" : "still making lower lows"}` };
}

function verdict(checks) {
  const failed = checks.filter((c) => !["info", "warning", "bonus"].includes(c.kind) && c.pass === false);
  const rejects = failed.filter((c) => c.kind === "reject");
  if (!failed.length) return { label: "PASS", failed };
  if (!rejects.length && failed.length === 1) return { label: "NEAR", failed };
  return { label: "FAIL", failed };
}

const socials = (pairs) => pairs.flatMap((p) => p.info?.socials || []).find((s) => s.type === "twitter")?.url || null;
const image = (pairs) => pairs.find((p) => p.info?.imageUrl)?.info.imageUrl || null;

// ---------------- phase 1: collect ----------------
async function collectList1() {
  log("List 1: Solana memecoin category from CoinGecko");
  const markets = await get("cg", `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=solana-meme-coins&order=market_cap_desc&per_page=${LIST1_UNIVERSE}&page=1`);
  if (markets.error) throw new Error(`CoinGecko markets: ${markets.error}`);
  const all = await get("cg", "https://api.coingecko.com/api/v3/coins/list?include_platform=true", { timeout: 90000 });
  if (all.error) throw new Error(`CoinGecko list: ${all.error}`);
  const mintOf = new Map(all.map((c) => [c.id, c.platforms?.solana]));
  // top-100 coins of any kind that live on Solana
  const top = await get("cg", "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1");
  if (Array.isArray(top)) state.big = [...new Set([...(state.big || []), ...top.map((c) => mintOf.get(c.id)).filter((m) => m && m !== "So11111111111111111111111111111111111111112")])];
  const out = [];
  for (const [i, c] of markets.entries()) {
    const mint = mintOf.get(c.id);
    if (!mint) continue;
    log(`List 1 ${i + 1}/${markets.length}: ${c.symbol.toUpperCase()}`);
    const rc = slim(await get("rc", `https://api.rugcheck.xyz/v1/tokens/${mint}/report`, { timeout: 90000 }));
    const ds = await get("ds", `https://api.dexscreener.com/latest/dex/tokens/${mint}`);
    out.push({ list: 1, mint, cg: c, rc, pairs: ds.pairs || [] });
  }
  return out;
}

async function collectList2(skip) {
  log("List 2: collecting Solana pools from GeckoTerminal (wide search)");
  const pools = [];
  const pages = [
    ...Array.from({ length: 10 }, (_, i) => `pools?page=${i + 1}&sort=h24_volume_usd_desc`),
    ...Array.from({ length: 10 }, (_, i) => `pools?page=${i + 1}&sort=h24_tx_count_desc`),
    ...[1, 2, 3].flatMap((p) => [`trending_pools?page=${p}&duration=24h`, `trending_pools?page=${p}&duration=6h`]),
  ];
  for (const path of pages) {
    const r = await get("gt", `https://api.geckoterminal.com/api/v2/networks/solana/${path}`);
    if (r.data) pools.push(...r.data);
  }
  // DexScreener's latest token profiles: projects that set up a page, often newer coins
  const profiles = await get("ds", "https://api.dexscreener.com/token-profiles/latest/v1");
  const profileMints = Array.isArray(profiles) ? profiles.filter((p) => p.chainId === "solana").map((p) => p.tokenAddress) : [];
  for (let i = 0; i < profileMints.length; i += 30) {
    const batch = await get("ds", `https://api.dexscreener.com/tokens/v1/solana/${profileMints.slice(i, i + 30).join(",")}`);
    for (const p of Array.isArray(batch) ? batch : []) {
      pools.push({ fromDex: true, attributes: { address: p.pairAddress, name: `${p.baseToken?.symbol} / ${p.quoteToken?.symbol}`, pool_created_at: p.pairCreatedAt ? new Date(p.pairCreatedAt).toISOString() : null, market_cap_usd: p.marketCap, fdv_usd: p.fdv, reserve_in_usd: p.liquidity?.usd, transactions: null }, relationships: { base_token: { data: { id: `solana_${p.baseToken?.address}` } } } });
    }
  }
  const byMint = new Map();
  for (const p of pools) {
    const a = p.attributes;
    const mint = p.relationships?.base_token?.data?.id?.replace(/^solana_/, "");
    if (!mint || NOT_MEMES.has(mint) || skip.has(mint)) continue;
    const liq = num(a.reserve_in_usd) ?? 0;
    const prev = byMint.get(mint);
    if (!prev || liq > prev.liq) byMint.set(mint, { mint, pool: a.address, name: a.name, created: Date.parse(a.pool_created_at), mcap: num(a.market_cap_usd) ?? num(a.fdv_usd), liq, tx: a.transactions?.h24 || prev?.tx || null, fromDex: !!p.fromDex });
  }
  const all = [...byMint.values()];
  const pre = all.filter((p) => {
    const age = daysAgo(p.created);
    return age !== null && age >= RULES.list2.minAgeDays - 3 && age <= RULES.list2.maxAgeDays + 30 && p.mcap >= RULES.list2.minMcap * 0.5 && p.mcap <= RULES.list2.maxMcap * 1.5 && p.liq >= RULES.list2.minLiquidity * 0.5;
  });
  log(`List 2: ${pools.length} pools, ${all.length} tokens, ${pre.length} roughly in range`);
  const out = [];
  for (const [i, p] of pre.entries()) {
    const rc = slim(await get("rc", `https://api.rugcheck.xyz/v1/tokens/${p.mint}/report`, { timeout: 90000 }));
    log(`List 2 ${i + 1}/${pre.length}: ${rc?.symbol || p.name}`);
    // pool stats (unique traders) when the pool came from DexScreener
    if (!p.tx) {
      const gp = await get("gt", `https://api.geckoterminal.com/api/v2/networks/solana/pools/${p.pool}`);
      p.tx = gp.data?.attributes?.transactions?.h24 || {};
    }
    const ohlcv = await get("gt", `https://api.geckoterminal.com/api/v2/networks/solana/pools/${p.pool}/ohlcv/day?limit=60`);
    const ds = await get("ds", `https://api.dexscreener.com/latest/dex/tokens/${p.mint}`);
    out.push({ list: 2, mint: p.mint, pool: p, rc, ohlcv: ohlcv?.data?.attributes?.ohlcv_list, pairs: ds.pairs || [] });
  }
  return { raws: out, poolsSeen: pools.length, tokensSeen: all.length, inRange: pre.length };
}

// ---------------- phase 2: judge ----------------
function judgeList1(r, exchanges) {
  const c = r.cg, rc = r.rc, pairs = r.pairs;
  const firstPair = pairs.length ? Math.min(...pairs.map((p) => p.pairCreatedAt || Infinity)) : null;
  const age = daysAgo(Number.isFinite(firstPair) ? firstPair : null);
  const base = { list: 1, symbol: c.symbol.toUpperCase(), name: c.name, mint: r.mint, price: c.current_price, mcap: c.market_cap, age, twitter: socials(pairs), image: c.image || image(pairs), athDiscount: -c.ath_change_percentage,
    peakX: c.ath && c.current_price ? c.ath / c.current_price : null, peakDate: c.ath_date?.slice(0, 10) || null };
  if (!rc || rc.error) {
    const checks = [check(false, "RugCheck report available", rc?.error || "missing")];
    return { ...base, checks, ...verdict(checks) };
  }
  const h = holderAnalysis(rc, exchanges);
  const discount = -c.ath_change_percentage;
  const checks = [
    check(age !== null && age >= RULES.list1.minAgeDays, "At least 1 year old", age === null ? "unknown" : `${Math.round(age)} days`),
    check(rc.liquidity !== null && rc.liquidity >= RULES.list1.minLiquidity, "Liquidity $1M+", usd(rc.liquidity)),
    check(discount >= RULES.list1.discountMin && discount <= RULES.list1.discountMax, `${RULES.list1.discountMin}–${RULES.list1.discountMax}% below all-time high`, `${discount.toFixed(0)}% below (ATH ${c.ath_date?.slice(0, 10)})`),
    ...safetyChecks(rc, h, RULES.list1, false),
    check(null, "Holder count growing", `${(rc.totalHolders ?? 0).toLocaleString()} holders now; trend needs repeat scans`, "info"),
  ];
  if (pairs.some((p) => (p.boosts?.active || 0) > 0)) checks.push(check(false, "Paid DexScreener boost", "active boost: paid promotion", "warning"));
  return { ...base, liq: rc.liquidity, holders: h.rows.slice(0, 10), checks, ...verdict(checks) };
}

function judgeList2(r, exchanges) {
  const p = r.pool, rc = r.rc, pairs = r.pairs;
  const seen = [rc?.detectedAt, p.created].filter(Boolean);
  const age = daysAgo(Math.min(...seen));
  const symbol = rc?.symbol || p.name.split("/")[0].trim();
  const base = { list: 2, symbol, name: rc?.name || symbol, mint: r.mint, mcap: p.mcap, liq: p.liq, age, twitter: socials(pairs), image: image(pairs) };
  if (!rc || rc.error) {
    const checks = [check(false, "RugCheck report available", rc?.error || "missing")];
    return { ...base, checks, ...verdict(checks) };
  }
  const h = holderAnalysis(rc, exchanges);
  const traders = (p.tx?.buyers || 0) + (p.tx?.sellers || 0);
  const candles = candlesCheck(r.ohlcv);
  const launchpad = rc.launchpad || (r.mint.endsWith("pump") ? "pump.fun" : r.mint.endsWith("BAGS") ? "Bags" : r.mint.endsWith("bonk") ? "Bonk.fun" : "unknown");
  const checks = [
    check(age >= RULES.list2.minAgeDays && age <= RULES.list2.maxAgeDays, "7–60 days old", `${age.toFixed(0)} days`),
    check(p.mcap >= RULES.list2.minMcap && p.mcap <= RULES.list2.maxMcap, "Market value $1M–$50M", usd(p.mcap)),
    check(p.liq >= RULES.list2.minLiquidity, "Liquidity $150k+", usd(p.liq)),
    check(rc.lpLockedPct !== null && rc.lpLockedPct >= RULES.list2.minLpLockedPct, "Liquidity locked or burned", rc.lpLockedPct === null ? "unknown" : `${rc.lpLockedPct.toFixed(0)}% of main pool locked`, "reject"),
    check(candles.ok, "Survived its first dump, making higher lows", candles.text),
    check(rc.creatorPct !== null && rc.creatorPct < RULES.list2.maxCreatorPct, "Creator holds little or nothing", rc.creatorPct === null ? "unknown" : `creator wallet holds ${rc.creatorPct.toFixed(2)}%`),
    check(traders >= RULES.list2.minUniqueTraders24h, "Many different traders", `${(p.tx?.buyers || 0).toLocaleString()} buyers, ${(p.tx?.sellers || 0).toLocaleString()} sellers (24h)`),
    ...safetyChecks(rc, h, RULES.list2, true),
    check(!!base.twitter, "Has an X account", base.twitter || "none listed", "info"),
  ];
  if (pairs.some((x) => (x.boosts?.active || 0) > 0)) checks.push(check(false, "Paid DexScreener boost", "active boost: paid promotion", "warning"));
  if (/bags/i.test(launchpad)) checks.push(check(true, "Bonus: creator earns ongoing fees (Bags)", launchpad, "bonus"));
  if (rc.lockers > 0) checks.push(check(true, "Bonus: tokens locked or vesting", `${rc.lockers} locker(s)`, "bonus"));
  return { ...base, launchpad, peakX: candles.peakX ?? null, peakDate: candles.peakDate ?? null, holders: h.rows.slice(0, 10), checks, ...verdict(checks) };
}

// ---------------- watchlist history ----------------
function loadState() {
  const f = join(DIR, "state.json");
  const s = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  return { coins: s.coins || {}, exchanges: s.exchanges || {}, big: s.big || [] };
}
function saveState(state, coins, exchanges) {
  const today = new Date().toISOString().slice(0, 10);
  for (const c of coins) {
    const s = state.coins[c.mint] || { firstSeen: today };
    if (c.label === "PASS") {
      s.firstPassed ??= today;
      s.lastPassed = today;
      delete s.droppedOn;
    } else if (s.firstPassed) {
      s.droppedOn = today;
      s.firstPassed = null;
    }
    s.lastSeen = today;
    state.coins[c.mint] = s;
    c.daysPassing = s.firstPassed ? Math.round((Date.parse(today) - Date.parse(s.firstPassed)) / DAY) + 1 : 0;
  }
  state.exchanges = exchanges;
  writeFileSync(join(DIR, "state.json"), JSON.stringify(state, null, 2));
}

// ---------------- main ----------------
const t0 = Date.now();
const state = loadState();
const REJUDGE = process.argv.includes("--rejudge");
let raw1, c2;
if (REJUDGE) {
  // re-apply the rules to the last downloaded data (no network); for tuning rules
  ({ raw1, c2 } = JSON.parse(readFileSync(join(DIR, "raw.json"), "utf8")));
  log("re-judging saved data from the last scan (no downloads)");
} else {
  raw1 = await collectList1();
  c2 = await collectList2(new Set(raw1.map((r) => r.mint)));
  writeFileSync(join(DIR, "raw.json"), JSON.stringify({ savedAt: new Date().toISOString(), raw1, c2 }));
}
const exchanges = detectExchanges([...raw1, ...c2.raws], state.exchanges);
const newlyDetected = Object.keys(exchanges).filter((k) => !state.exchanges[k]).length;
log(`exchange wallets: ${Object.keys(exchanges).length} detected (${newlyDetected} new this run)`);
const list1 = raw1.map((r) => judgeList1(r, exchanges));
const list2 = c2.raws.map((r) => judgeList2(r, exchanges));
// copycats: the same ticker twice among new coins, the younger one flagged
const bySym = new Map();
for (const c of list2) bySym.set(c.symbol.toLowerCase(), [...(bySym.get(c.symbol.toLowerCase()) || []), c]);
for (const group of bySym.values()) {
  if (group.length < 2) continue;
  group.sort((a, b) => (b.age || 0) - (a.age || 0)).slice(1).forEach((c) => {
    c.checks.push(check(false, "Not a copycat of another coin's name", "same ticker as an older coin", "reject"));
    Object.assign(c, verdict(c.checks));
  });
}
const coins = [...list1, ...list2];
saveState(state, coins, exchanges);
const summary = {
  ranAt: new Date().toISOString(),
  minutes: +((Date.now() - t0) / 60000).toFixed(1),
  requests,
  rules: RULES,
  exchangesDetected: Object.keys(exchanges).length,
  list1: { checked: list1.length },
  list2: { poolsSeen: c2.poolsSeen, tokensSeen: c2.tokensSeen, inRange: c2.inRange, checked: list2.length },
};
writeFileSync(join(DIR, "results.json"), JSON.stringify({ summary, coins }, null, 2));

// Small file for the website: passing and nearly-passing coins only.
const forSite = (c) => ({
  mint: c.mint, symbol: c.symbol, name: c.name, list: c.list, label: c.label, image: c.image || null,
  mcap: c.mcap ?? null, liq: c.liq ?? null, age: c.age == null ? null : Math.round(c.age), athDiscount: c.athDiscount == null ? null : Math.round(c.athDiscount),
  launchpad: c.launchpad && c.launchpad !== "unknown" ? c.launchpad : null, twitter: c.twitter || null,
  daysPassing: c.daysPassing || 0,
  peakX: c.peakX ? +c.peakX.toFixed(1) : null, peakDate: c.peakDate || null,
  checks: c.checks.map((k) => ({ rule: k.rule, value: k.value, pass: k.pass, kind: k.kind })),
  failed: c.failed.map((f) => f.rule),
  holders: (c.holders || []).slice(0, 5).map((h) => ({ pct: +h.pct.toFixed(2), label: h.label?.name || (h.insider ? "insider" : null) })),
});
const site = {
  ranAt: summary.ranAt,
  everyHours: 6,
  checked: { established: list1.length, new: list2.length, poolsSeen: c2.poolsSeen },
  coins: coins.filter((c) => c.label !== "FAIL").map(forSite),
  // every token ever checked, so the Portfolio tab keeps following a coin after it drops off the list
  known: [...new Set([...Object.keys(state.coins), ...(state.big || [])])],
};
writeFileSync(join(DIR, "memecoins.json"), JSON.stringify(site));
log(`done in ${summary.minutes} min, ${requests} requests`);
for (const l of [1, 2]) {
  const cs = coins.filter((c) => c.list === l);
  log(`List ${l}: ${cs.filter((c) => c.label === "PASS").length} pass, ${cs.filter((c) => c.label === "NEAR").length} near, ${cs.filter((c) => c.label === "FAIL").length} fail`);
}
