// Market data: CoinGecko for the coin universe (market cap ranking), Binance public
// market-data endpoints for daily OHLCV candles. No API keys needed.
// Responses are cached in localStorage so reloads don't hit rate limits.

const CG = "https://api.coingecko.com/api/v3";
const CACHE_MINUTES = 60;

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

function cacheGet(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (Date.now() - t > CACHE_MINUTES * 60_000) return null;
    return v;
  } catch {
    return null;
  }
}
function cacheSet(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), v }));
  } catch {
    // storage full: drop old entries and carry on without caching
    Object.keys(localStorage).filter((k) => k.startsWith("cx:")).forEach((k) => localStorage.removeItem(k));
  }
}
export function clearCache() {
  Object.keys(localStorage).filter((k) => k.startsWith("cx:")).forEach((k) => localStorage.removeItem(k));
}

async function getJSON(url) {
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

// Top coins by market cap (asks for extra so we still have enough after exclusions)
export async function fetchUniverse(count) {
  const key = `cx:universe:${count}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const per = Math.min(250, count + 40);
  const rows = await getJSON(
    `${CG}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${per}&page=1&sparkline=false&price_change_percentage=24h,7d,30d,1y`
  );
  const coins = rows.filter((c) => !isExcluded(c)).slice(0, count);
  cacheSet(key, coins);
  return coins;
}

export async function fetchGlobal() {
  const key = "cx:global";
  const cached = cacheGet(key);
  if (cached) return cached;
  const g = (await getJSON(`${CG}/global`)).data;
  cacheSet(key, g);
  return g;
}

// Candle sources, tried in order. The first one that answers for BTC is used for
// every coin (Binance is geo-blocked in some countries, so Gate.io comes first).
const SOURCES = [
  {
    name: "Gate.io",
    url: (s) => `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${s}_USDT&interval=1d&limit=1000`,
    // [t(sec), quote vol, close, high, low, open, base vol, window_closed]
    parse: (rows) => rows.filter((r) => r[7] === "true" || r[7] === true).map((r) => ({ t: +r[0] * 1000, o: +r[5], h: +r[3], l: +r[4], c: +r[2], v: +r[1] })),
  },
  {
    name: "Binance",
    url: (s) => `https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=1d&limit=1000`,
    parse: (rows) => rows.filter((r) => r[6] < Date.now()).map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[7] })),
  },
  {
    name: "Binance",
    url: (s) => `https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=1d&limit=1000`,
    parse: (rows) => rows.filter((r) => r[6] < Date.now()).map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[7] })),
  },
];
let activeSource = null;
export const sourceName = () => activeSource?.name ?? "—";

async function getJSONTimeout(url, ms = 12000) {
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
async function pickSource() {
  if (activeSource) return activeSource;
  for (const src of SOURCES) {
    try {
      const rows = await getJSONTimeout(src.url("BTC"), 15000);
      if (Array.isArray(rows) && rows.length) return (activeSource = src);
    } catch (e) {
      console.debug(`price source ${src.name} unavailable: ${e.message}`);
    }
  }
  throw new Error("no candle data source is reachable (Gate.io and Binance both failed)");
}

// Daily candles (up to 1000 days ≈ 2.7 years). Returns [{t,o,h,l,c,v}] or null if
// the exchange doesn't list the coin.
export async function fetchDaily(symbol) {
  const src = await pickSource();
  const sym = symbol.toUpperCase();
  const key = `cx:k:${src.name}:${sym}`;
  const cached = cacheGet(key);
  if (cached !== null) return cached.bars;
  try {
    const bars = src.parse(await getJSONTimeout(src.url(sym)));
    cacheSet(key, { bars });
    return bars;
  } catch (e) {
    if (e.status === 400 || e.status === 404) {
      cacheSet(key, { bars: null });
      return null;
    }
    throw e;
  }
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

// Project profile: description, socials and GitHub activity (CoinGecko /coins/{id}).
// Fetched only when needed and cached for 24 hours: the free API is rate-limited.
const INFO_MINUTES = 24 * 60;
export async function fetchCoinInfo(id) {
  const key = `cx:info:${id}`;
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    if (raw && Date.now() - raw.t < INFO_MINUTES * 60_000) return raw.v;
  } catch { /* ignore */ }
  const d = await getJSON(
    `${CG}/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=true&sparkline=false`
  );
  const L = d.links || {};
  const first = (a) => (Array.isArray(a) ? a.find((x) => x && x.trim()) : a) || null;
  const desc = (d.description?.en || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const info = {
    about: desc ? desc.split(/(?<=\.)\s/).slice(0, 2).join(" ") : null,
    categories: (d.categories || []).filter(Boolean).slice(0, 3),
    twitter: L.twitter_screen_name || null,
    website: first(L.homepage),
    telegram: L.telegram_channel_identifier || null,
    reddit: L.subreddit_url && L.subreddit_url !== "https://www.reddit.com" ? L.subreddit_url : null,
    github: first(L.repos_url?.github),
    lastPush: null,
    stars: null,
  };
  if (info.github) Object.assign(info, await fetchGithubActivity(info.github).catch(() => ({})));
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: info })); } catch { /* full */ }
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
