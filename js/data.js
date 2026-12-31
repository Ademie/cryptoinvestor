// Market data, downloaded as little as possible. No API keys needed.
//  - Coin list + live prices: CoinGecko, one request, refreshed every 10 minutes.
//  - Daily candles: Gate.io (Binance as backup). A daily candle only closes once a
//    day, so history is kept in the browser's database and only the missing days
//    are downloaded: once per coin per day, a few candles each.
//  - Project links: CoinGecko + GitHub, every 3 days per coin, only when shown.
//
// CoinGecko's free tier allows only a few requests a minute per network, and its
// "too many requests" reply is unreadable to browsers ("Failed to fetch"). So all
// CoinGecko calls are queued and spaced out, a refusal pauses CoinGecko for a
// minute, and saved data is used meanwhile instead of failing.

import * as store from "./store.js";

const CG = "https://api.coingecko.com/api/v3";
const MIN = 60_000, DAY = 86_400_000;
const TTL = { prices: 10 * MIN, global: 30 * MIN, info: 3 * DAY, unlisted: 7 * DAY, source: DAY, recheck: 10 * MIN };

// What this page load actually downloaded (shown under "Advanced").
export const stats = { requests: 0, candlesFromCache: 0, candlesUpdated: 0, candlesFull: 0, pricesAt: null, pricesStale: false, candlesThrough: null };
export function resetStats() {
  Object.assign(stats, { requests: 0, candlesFromCache: 0, candlesUpdated: 0, candlesFull: 0 });
}

// One-time cleanup: older versions cached everything in localStorage.
try {
  Object.keys(globalThis.localStorage ?? {}).filter((k) => k.startsWith("cx:")).forEach((k) => localStorage.removeItem(k));
} catch { /* not available */ }

// Value from the store if younger than ttl, else load and save it. If loading
// fails and something was saved before, return that (marked stale) instead.
async function cached(key, ttl, load) {
  const rec = await store.get(key);
  if (rec && Date.now() - rec.t < ttl) return rec;
  try {
    const v = await load();
    const fresh = { t: Date.now(), v };
    await store.set(key, fresh);
    return fresh;
  } catch (e) {
    if (rec) return { ...rec, stale: true };
    throw e;
  }
}

// ---- CoinGecko request queue ----
const CG_GAP = 3000;          // at least 3 s between CoinGecko requests
const CG_PAUSE = 70_000;      // after a refusal, leave CoinGecko alone for 70 s
let cgQueue = Promise.resolve();
let cgLast = 0;
const pausedUntil = () => {
  try { return +(localStorage.getItem("cg-paused-until") || 0); } catch { return 0; }
};
export const coingeckoPausedFor = () => Math.max(0, pausedUntil() - Date.now());

export class RateLimited extends Error {
  constructor(waitMs) {
    super("CoinGecko is busy (free-tier rate limit)");
    this.waitMs = waitMs;
  }
}

function cgGet(path) {
  const run = async () => {
    if (coingeckoPausedFor() > 0) throw new RateLimited(coingeckoPausedFor());
    const wait = cgLast + CG_GAP - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    cgLast = Date.now();
    try {
      return await getJSON(`${CG}${path}`);
    } catch (e) {
      // 429, or a network-level failure (how browsers see CoinGecko's 429)
      if (!e.status || e.status === 429) {
        try { localStorage.setItem("cg-paused-until", String(Date.now() + CG_PAUSE)); } catch { /* ignore */ }
        throw new RateLimited(CG_PAUSE);
      }
      throw e;
    }
  };
  const p = cgQueue.then(run, run);
  cgQueue = p.catch(() => {});
  return p;
}

// Forget prices so the next load fetches them again (candle history is kept:
// it only ever grows by new days).
export async function refreshPrices() {
  for (const k of ["global", "universe:25", "universe:50", "universe:100"]) await store.del(k);
}
export const clearCache = refreshPrices;

// Stablecoins, wrapped, staked and bridged tokens: they track another asset, so
// ranking them as "investments" is meaningless.
const EXCLUDE_SYMBOLS = new Set([
  "usdt", "usdc", "dai", "fdusd", "tusd", "usde", "usds", "pyusd", "usdd", "busd", "usd1", "usdx",
  "frax", "lusd", "gusd", "usdp", "eurc", "eurs", "susde", "usd0", "rlusd", "usdtb", "bsc-usd", "usdf",
  "buidl", "usyc", "usdy", "bfusd", "usdai", "syrupusdt", "usdtb", "ylds", "usdo", "ustb", "ousg", "syrupusdc", "gho", "crvusd", "usdg", "usdl", "susds", "dola",
  "wbtc", "weth", "steth", "wsteth", "weeth", "cbbtc", "wbeth", "reth", "cbeth", "meth", "ezeth",
  "rseth", "lbtc", "solvbtc", "tbtc", "jitosol", "msol", "bnsol", "jupsol", "stsol", "wbnb", "btcb",
  "paxg", "xaut", "kgst", "clbtc", "ebtc", "fbtc", "pumpbtc", "unibtc", "oseth", "sweth", "lseth",
]);
const EXCLUDE_ID_PATTERN = /(wrapped|bridged|staked|liquid-staking|-usd$|usd-coin|stablecoin|tether-gold)/i;

async function getJSON(url) {
  stats.requests++;
  const res = await fetch(url);
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export function isExcluded(coin) {
  return (
    EXCLUDE_SYMBOLS.has(coin.symbol.toLowerCase()) ||
    EXCLUDE_ID_PATTERN.test(coin.id) ||
    (/usd|eur/i.test(coin.symbol) && Math.abs((coin.current_price ?? 0) - 1) < 0.05)
  );
}

// Top coins by market cap, with live prices (asks for extra to cover exclusions)
export async function fetchUniverse(count) {
  const rec = await cached(`universe:${count}`, TTL.prices, async () => {
    const per = Math.min(250, count + 40);
    const rows = await cgGet(
      `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${per}&page=1&sparkline=false&price_change_percentage=24h,7d,30d,1y`
    );
    return rows.filter((c) => !isExcluded(c)).slice(0, count);
  });
  stats.pricesAt = rec.t;
  stats.pricesStale = !!rec.stale;
  return rec.v;
}

export async function fetchGlobal() {
  return (await cached("global", TTL.global, async () => (await cgGet("/global")).data)).v;
}

// Candle sources, tried in order. The first one that answers for BTC is used for
// every coin (Binance is geo-blocked in some countries, so Gate.io comes first).
const SOURCES = [
  {
    id: "gate", name: "Gate.io",
    url: (s, n = 1000) => `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${s}_USDT&interval=1d&limit=${n}`,
    // [t(sec), quote vol, close, high, low, open, base vol, window_closed]
    parse: (rows) => rows.filter((r) => r[7] === "true" || r[7] === true).map((r) => ({ t: +r[0] * 1000, o: +r[5], h: +r[3], l: +r[4], c: +r[2], v: +r[1] })),
  },
  {
    id: "binance-vision", name: "Binance",
    url: (s, n = 1000) => `https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=1d&limit=${n}`,
    parse: (rows) => rows.filter((r) => r[6] < Date.now()).map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[7] })),
  },
  {
    id: "binance", name: "Binance",
    url: (s, n = 1000) => `https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=1d&limit=${n}`,
    parse: (rows) => rows.filter((r) => r[6] < Date.now()).map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[7] })),
  },
];
let activeSource = null;
export const sourceName = () => activeSource?.name ?? "—";

async function getJSONTimeout(url, ms = 12000) {
  stats.requests++;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Use the first source that answers, tried one at a time. Gate.io goes first: it
// works where Binance is blocked, and stalled Binance requests can hold up others.
// The working source is remembered for a day, so normal loads skip this check.
async function pickSource() {
  if (activeSource) return activeSource;
  const saved = await store.get("source");
  if (saved && Date.now() - saved.t < TTL.source) {
    const src = SOURCES.find((x) => x.id === saved.v);
    if (src) return (activeSource = src);
  }
  for (const src of SOURCES) {
    try {
      const rows = await getJSONTimeout(src.url("BTC", 2), 15000);
      if (Array.isArray(rows) && rows.length) {
        await store.set("source", { t: Date.now(), v: src.id });
        return (activeSource = src);
      }
    } catch (e) {
      console.debug(`price source ${src.name} unavailable: ${e.message}`);
    }
  }
  throw new Error("no candle data source is reachable (Gate.io and Binance both failed)");
}

// Open time (UTC midnight) of the most recent daily candle that has closed.
const lastClosedOpen = () => Math.floor(Date.now() / DAY) * DAY - DAY;

// Daily candles (up to 1000 days ≈ 2.7 years). Returns [{t,o,h,l,c,v}] or null if
// the exchange doesn't list the coin. Downloads only the days not stored yet.
export async function fetchDaily(symbol) {
  const src = await pickSource();
  const sym = symbol.toUpperCase();
  const key = `candles:${src.id}:${sym}`;
  const rec = await store.get(key); // { bars, checked }
  const want = lastClosedOpen();

  if (rec && rec.bars === null && Date.now() - rec.checked < (rec.retryIn ?? TTL.unlisted)) return null;
  const have = rec?.bars?.length ? rec.bars[rec.bars.length - 1].t : null;
  const upToDate = have !== null && (have >= want || Date.now() - rec.checked < TTL.recheck);
  if (upToDate) {
    stats.candlesFromCache++;
    noteThrough(have);
    return rec.bars;
  }

  try {
    let bars;
    if (have !== null && (want - have) / DAY < 900) {
      // only the missing days, plus a little overlap
      const fresh = src.parse(await getJSONTimeout(src.url(sym, Math.round((want - have) / DAY) + 3)));
      const byTime = new Map(rec.bars.map((b) => [b.t, b]));
      for (const b of fresh) byTime.set(b.t, b);
      bars = [...byTime.values()].sort((x, y) => x.t - y.t).slice(-1000);
      stats.candlesUpdated++;
    } else {
      bars = src.parse(await getJSONTimeout(src.url(sym)));
      stats.candlesFull++;
    }
    await store.set(key, { bars, checked: Date.now() });
    if (bars.length) noteThrough(bars[bars.length - 1].t);
    return bars;
  } catch (e) {
    if (e.status === 400 || e.status === 404) {
      await store.set(key, { bars: null, checked: Date.now() });
      return null;
    }
    if (sym === "BTC") { await store.del("source"); throw e; } // re-check sources next time
    if (rec?.bars?.length) return rec.bars; // offline or rate-limited: use what we have
    // The source works (BTC loaded), so a coin that fails with no history is almost
    // always not listed there (Gate.io's "not found" reply is unreadable to browsers).
    // Try it again tomorrow rather than on every load.
    await store.set(key, { bars: null, checked: Date.now(), retryIn: DAY });
    return null;
  }
}
function noteThrough(t) {
  if (!stats.candlesThrough || t > stats.candlesThrough) stats.candlesThrough = t;
}

// Run async tasks with a concurrency cap
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch (e) {
        out[idx] = { error: e };
      }
    }
  });
  await Promise.all(workers);
  return out;
}

// Funds and wrapped tokens hold other assets, so their size isn't comparable
export const isPeer = (c) => !isExcluded(c) && !/fund|treasury|liquidity provider/i.test(c.name);

// The biggest coins of one kind (see js/compare.js), kept for a day
export async function fetchKind(category) {
  return (await cached(`kind:${category}`, DAY, async () => {
    const rows = await cgGet(`/coins/markets?vs_currency=usd&category=${encodeURIComponent(category)}&order=market_cap_desc&per_page=40&page=1`);
    return rows.filter(isPeer).map(({ id, name, market_cap }) => ({ id, name, market_cap }));
  })).v;
}

// Project profile: description, socials and GitHub activity (CoinGecko /coins/{id}).
// Fetched only when shown, and kept for 24 hours.
export async function fetchCoinInfo(id) {
  return (await cached(`info2:${id}`, TTL.info, () => loadCoinInfo(id))).v;
}
async function loadCoinInfo(id) {
  const d = await cgGet(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=true&sparkline=false`
  );
  const L = d.links || {};
  const first = (a) => (Array.isArray(a) ? a.find((x) => x && x.trim()) : a) || null;
  const desc = (d.description?.en || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const info = {
    about: desc ? desc.split(/(?<=\.)\s/).slice(0, 2).join(" ") : null,
    categories: (d.categories || []).filter(Boolean).slice(0, 3),
    allCategories: (d.categories || []).filter(Boolean),
    twitter: L.twitter_screen_name || null,
    website: first(L.homepage),
    telegram: L.telegram_channel_identifier || null,
    reddit: L.subreddit_url && L.subreddit_url !== "https://www.reddit.com" ? L.subreddit_url : null,
    github: first(L.repos_url?.github),
    lastPush: null,
    stars: null,
  };
  if (info.github) Object.assign(info, await fetchGithubActivity(info.github).catch(() => ({})));
  return info;
}

// When did the project last push code? GitHub's public API (60 requests/hour, no key).
// Works with a repo link (github.com/org/repo) or an org link (github.com/org).
async function fetchGithubActivity(url) {
  const m = url.match(/github\.com\/([^/?#]+)(?:\/([^/?#]+))?/i);
  if (!m) return {};
  const [, owner, repo] = m;
  if (repo) {
    const r = await getJSON(`https://api.github.com/repos/${owner}/${repo.replace(/\.git$/, "")}`);
    return { lastPush: r.pushed_at, stars: r.stargazers_count };
  }
  const repos = await getJSON(`https://api.github.com/users/${owner}/repos?sort=pushed&per_page=20`);
  if (!repos.length) return {};
  return {
    lastPush: repos.map((r) => r.pushed_at).sort().pop(),
    stars: repos.reduce((a, r) => a + (r.stargazers_count || 0), 0),
  };
}

// Live dollar prices for any CoinGecko coins (Portfolio tab). Missing ones are simply absent.
export async function fetchPrices(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 200) {
    const j = await cgGet(`/simple/price?ids=${ids.slice(i, i + 200).map(encodeURIComponent).join(",")}&vs_currencies=usd`).catch(() => ({}));
    for (const k in j) if (j[k]?.usd > 0) out[k] = j[k].usd;
  }
  return out;
}
export const searchCoins = async (q) => (await cgGet(`/search?query=${encodeURIComponent(q)}`)).coins.slice(0, 8).map((c) => ({ id: c.id, s: c.symbol.toUpperCase(), n: c.name, img: c.large || c.thumb }));
export const dayPrice = async (id, t) => {
  const j = await cgGet(`/coins/${encodeURIComponent(id)}/market_chart/range?vs_currency=usd&from=${Math.floor(t) - 43200}&to=${Math.floor(t) + 43200}`);
  return j.prices?.length ? j.prices.reduce((a, b) => (Math.abs(b[0] / 1000 - t) < Math.abs(a[0] / 1000 - t) ? b : a))[1] : null;
};
