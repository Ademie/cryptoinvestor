// Reads a Solana wallet's public history and works out what was bought, when, for how
// much, and how it's doing. Read-only: it only ever sees the public address.
//
// Method (the same as Phantom's): average cost across all buys, fees included. Tokens that
// arrive without being bought start at their market price that day. Moving tokens between
// your own tracked wallets changes nothing.

// Full history needs a personal (free) Helius key: the free anonymous services silently
// return only the last few days, which would hide purchases.
let rpcUrl = null, gap = 125, slot = 0;
export function useKey(key) { rpcUrl = `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`; }
export function useRpc(url, perSecond) { rpcUrl = url; gap = 1000 / perSecond; } // for tests
export class BadKey extends Error {}
export const MAX_TX = 10000;
export class TooBig extends Error { constructor(n) { super(`${n} transactions`); this.n = n; } }
const WSOL = "So11111111111111111111111111111111111111112";
export const STABLE = new Set(["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB"]);
const DAY = 86400;
export const isAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params) {
  for (let i = 0; ; i++) {
    // stay under the free plan's 10 requests a second
    const at = Math.max(Date.now(), slot);
    slot = at + gap;
    await sleep(Math.max(0, at - Date.now()));
    try {
      const r = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(20000), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (r.status === 401 || r.status === 403) throw new BadKey("key refused");
      if (r.status === 429) { slot = Date.now() + 1500; throw new Error("too many requests"); }
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || "refused");
      if (method === "getTransaction" && !j.result) throw new Error("transaction not found");
      return j.result;
    } catch (e) {
      if (e instanceof BadKey || i === 6) throw e;
      await sleep(800 * (i + 1));
    }
  }
}
export const checkKey = () => rpc("getSlot", []);
async function pool(items, n, fn) {
  let i = 0;
  const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

// ---------------- history ----------------
async function newSignatures(address, until, since, onCount) {
  const out = [];
  let before;
  for (;;) {
    const page = await rpc("getSignaturesForAddress", [address, { limit: 1000, ...(before && { before }), ...(until && { until }) }]);
    for (const s of page) if (!s.err && s.blockTime >= since) out.push({ sig: s.signature, t: s.blockTime, slot: s.slot, n: out.length });
    onCount?.(out.length);
    if (out.length > MAX_TX) throw new TooBig(out.length);
    if (page.length < 1000 || page.at(-1).blockTime < since) return { out, newest: before ? null : page[0]?.signature };
    before = page.at(-1).signature;
  }
}

// What one transaction changed for each of the given owners. SOL is counted across the
// wallet and its token accounts, so refundable account deposits aren't mistaken for cost.
export function readTx(tx, owners) {
  const m = tx.meta, keys = tx.transaction.message.accountKeys.map((k) => k.pubkey ?? k);
  const d = {};
  const of = (o) => (d[o] ??= { sol: 0, tok: {}, acc: {} });
  const mine = new Map();
  keys.forEach((k, i) => owners.has(k) && mine.set(i, k));
  for (const [list, sign] of [[m.preTokenBalances, -1], [m.postTokenBalances, 1]]) for (const b of list || []) {
    if (!owners.has(b.owner)) continue;
    mine.set(b.accountIndex, b.owner);
    // [token, balance before, balance after]: lets us notice missing transactions
    const a = (of(b.owner).acc[keys[b.accountIndex]] ??= [b.mint, 0, 0]);
    a[sign < 0 ? 1 : 2] = Number(b.uiTokenAmount.amount) / 10 ** b.uiTokenAmount.decimals;
    if (b.mint === WSOL) continue;
    const t = of(b.owner).tok;
    t[b.mint] = (t[b.mint] || 0) + sign * Number(b.uiTokenAmount.amount) / 10 ** b.uiTokenAmount.decimals;
  }
  for (const [i, o] of mine) of(o).sol += (m.postBalances[i] - m.preBalances[i]) / 1e9;
  if (owners.has(keys[0])) of(keys[0]).fee = m.fee / 1e9;
  for (const o in d) for (const k in d[o].tok) if (Math.abs(d[o].tok[k]) < 1e-12) delete d[o].tok[k];
  return d;
}

// cache: { txs: {sig: {t, slot, d}}, seen: {address: newestSignature}, since }
export async function syncWallets(wallets, cache, since, onProgress = () => {}) {
  const c = cache && cache.v === 1 && cache.since === since ? cache : { v: 1, txs: {}, seen: {}, since };
  const owners = new Set(wallets), done = new Set();
  let queue = [...wallets];
  while (queue.length) {
    const found = new Map(), newest = {};
    await pool(queue, 4, async (a) => {
      const r = await newSignatures(a, c.seen[a], since, (n) => onProgress("history", n));
      for (const s of r.out) found.set(s.sig, s);
      newest[a] = r.newest ?? r.out[0]?.sig;
    });
    const todo = [...found.values()].filter((s) => !c.txs[s.sig]); // anything stored earlier is skipped, so an interrupted read resumes
    if (todo.length > MAX_TX) throw new TooBig(todo.length);
    let k = 0;
    await pool(todo, 8, async (s) => {
      const tx = await rpc("getTransaction", [s.sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
      const d = readTx(tx, owners);
      c.txs[s.sig] = { t: s.t, slot: s.slot, n: s.n, d };
      if (k % 200 === 199) onProgress("save", c);
      onProgress("reading", ++k, todo.length);
    });
    // only mark as read once every transaction above has been stored
    for (const a of queue) { if (newest[a]) c.seen[a] = newest[a]; done.add(a); }
    // tokens sent to you may only mention your token account, so check those too
    const accs = new Set();
    for (const s in c.txs) for (const w of wallets) for (const [acc, [mint]] of Object.entries(c.txs[s].d[w]?.acc || {})) if (mint !== WSOL && !STABLE.has(mint)) accs.add(acc);
    queue = [...accs].filter((a) => !done.has(a));
  }
  return c;
}

// ---------------- prices ----------------
const candles = new Map();
const STEPS = [["1m", 60, 6.5], ["5m", 300, 34], ["15m", 900, 103], ["30m", 1800, 207], ["1h", 3600, 415], ["4h", 14400, 1660], ["1d", DAY, 9000]];
export async function solPriceAt(t) {
  const age = (Date.now() / 1000 - t) / DAY, [name, step] = STEPS.find((s) => age < s[2]);
  const from = Math.floor(t / (step * 500)) * step * 500, key = name + from;
  if (!candles.has(key)) candles.set(key, (async () => {
    const now = Math.floor(Date.now() / 1000), oldest = now - 9990 * step;
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=SOL_USDT&interval=${name}&from=${Math.max(from, oldest)}&to=${Math.min(from + step * 500, now)}`, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`SOL price: HTTP ${r.status}`);
        return (await r.json()).map((x) => [+x[0], +x[5], +x[2]]);
      } catch (e) { if (i === 2) { candles.delete(key); throw e; } await sleep(1500); }
    }
  })());
  const rows = await candles.get(key);
  let best = rows[0];
  for (const r of rows) if (r[0] <= t) best = r;
  if (!best) throw new Error("no SOL price for that time");
  // between the candle's open and close, by how far into it the trade was
  const f = Math.min(1, Math.max(0, (t - best[0]) / step));
  return best[1] + (best[2] - best[1]) * f;
}

// Name, logo and live price for tokens (Jupiter, then DexScreener for anything missing)
export async function tokenInfo(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 90) {
    const j = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${mints.slice(i, i + 90).join(",")}`, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    for (const x of j) out[x.id] = { symbol: x.symbol, name: x.name, icon: x.icon, price: x.usdPrice ?? null };
  }
  const miss = mints.filter((m) => !(out[m]?.price > 0));
  for (let i = 0; i < miss.length; i += 30) {
    const j = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${miss.slice(i, i + 30).join(",")}`, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    const liq = {};
    for (const p of j) {
      const m = p.baseToken?.address, l = p.liquidity?.usd || 0;
      if (!m || !(+p.priceUsd > 0) || l < (liq[m] ?? 0)) continue;
      liq[m] = l;
      out[m] = { symbol: p.baseToken.symbol, name: p.baseToken.name, icon: p.info?.imageUrl, ...out[m], price: +p.priceUsd };
    }
  }
  return out;
}

const pools = new Map();
let gt = Promise.resolve();
// Market price of a token at a past moment; null when no price history is available
export async function tokenPriceAt(mint, t) {
  const get = (u) => { const p = gt.then(async () => { await sleep(2100); const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }); gt = p.catch(() => {}); return p; };
  try {
    if (!pools.has(mint)) pools.set(mint, fetch(`https://api.dexscreener.com/tokens/v1/solana/${mint}`).then((r) => r.json()).then((j) => j.filter((p) => p.baseToken?.address === mint).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0]?.pairAddress));
    const pool = await pools.get(mint);
    if (!pool) return null;
    for (const [tf, agg, step] of [["minute", 5, 300], ["hour", 1, 3600], ["day", 1, DAY]]) {
      const j = await get(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/${tf}?aggregate=${agg}&before_timestamp=${Math.floor(t) + step}&limit=2&token=${mint}`).catch(() => null);
      const r = j?.data?.attributes?.ohlcv_list?.[0];
      if (r && t - r[0] < step * 12) return +r[4];
    }
  } catch { /* fall through */ }
  return null;
}

// ---------------- purchases, sales and profit ----------------
export async function buildPositions(cache, wallets, info, priceAt = tokenPriceAt, solAt = solPriceAt) {
  const pos = {};
  const of = (m) => (pos[m] ??= { mint: m, qty: 0, cost: 0, realised: 0, events: [] });
  const txs = Object.entries(cache.txs).sort((a, b) => a[1].slot - b[1].slot || b[1].n - a[1].n);
  const lastBal = {};
  let gaps = 0;
  for (const [sig, x] of txs) {
    let sol = 0, fee = 0, usd = 0;
    const tok = {};
    for (const w of wallets) {
      const d = x.d[w];
      if (!d) continue;
      sol += d.sol; fee += d.fee || 0;
      for (const m in d.tok) STABLE.has(m) ? (usd += d.tok[m]) : (tok[m] = (tok[m] || 0) + d.tok[m]);
    }
    // Does each balance follow on from the last one we saw? If not, something happened that isn't
    // in this history: tokens already held when tracking started, or a missing transaction.
    for (const w of wallets) for (const [acc, [m, pre, post]] of Object.entries(x.d[w]?.acc || {})) {
      const was = lastBal[acc], diff = pre - (was ?? 0);
      lastBal[acc] = post;
      if (m === WSOL || STABLE.has(m) || Math.abs(diff) <= 1e-9 + 1e-9 * Math.abs(pre)) continue;
      if (was !== undefined) gaps++;
      const e = { t: x.t, sig: null };
      if (diff > 0) {
        const p = await priceAt(m, x.t), usd = diff * (p ?? info[m]?.price ?? 0), q = of(m);
        q.qty += diff; q.cost += usd;
        q.events.push({ ...e, type: was === undefined ? "held" : "received", qty: diff, usd, est: p == null });
      } else {
        const q = of(m), had = Math.min(-diff, q.qty);
        if (q.qty > 0) q.cost -= q.cost * (had / q.qty);
        q.qty -= had;
        q.events.push({ ...e, type: "sent", qty: -diff, usd: 0 });
      }
    }
    const ins = Object.entries(tok).filter(([, q]) => q > 1e-9), outs = Object.entries(tok).filter(([, q]) => q < -1e-9);
    if (!ins.length && !outs.length) continue;
    const solUsd = await solAt(x.t);
    // money that moved, leaving the network fee aside to decide what kind of transaction it was
    const net = (sol + fee) * solUsd + usd, spent = -(sol * solUsd + usd), got = sol * solUsd + usd;
    const base = { sig, t: x.t };
    const now = (m) => info[m]?.price ?? null;
    // market value on that day; if there's no history for it, today's price, marked as an estimate
    const market = async ([m, q]) => { const p = await priceAt(m, x.t); return { usd: Math.abs(q) * (p ?? now(m) ?? 0), est: p == null }; };
    const add = (m, q, cost, type, est) => { const p = of(m); p.qty += q; p.cost += cost; p.events.push({ ...base, type, qty: q, usd: cost, est }); };
    const remove = (m, q, value, type, est) => {
      const p = of(m), had = Math.min(q, p.qty), part = p.qty > 0 ? p.cost * (had / p.qty) : 0;
      // tokens held before tracking began have no known cost: count only the part that does
      const known = q > 0 ? value * (had / q) : 0;
      if (type === "sell") p.realised += known - part;
      p.qty -= had; p.cost -= part;
      if (p.qty < 1e-9) { p.qty = 0; p.cost = 0; }
      p.events.push({ ...base, type, qty: q, usd: value, gain: type === "sell" && had ? known - part : null, est, unknown: had < q * 0.999 });
    };
    const tiny = 0.01;
    if (ins.length && outs.length) {
      // one token swapped for another: valued at the market price of what was given
      const vals = await Promise.all(outs.map(market)), total = vals.reduce((s, v) => s + v.usd, 0), est = vals.some((v) => v.est);
      outs.forEach(([m, q], i) => remove(m, -q, vals[i].usd, "sell", vals[i].est));
      const cost = Math.max(0, total + spent);
      const w = ins.length > 1 ? await Promise.all(ins.map(market)) : [{ usd: 1 }], sum = w.reduce((s, v) => s + v.usd, 0) || 1;
      ins.forEach(([m, q], i) => add(m, q, (cost * w[i].usd) / sum, "buy", est || ins.length > 1));
    } else if (ins.length && net < -tiny) {
      const w = ins.length > 1 ? await Promise.all(ins.map(market)) : [{ usd: 1 }], sum = w.reduce((s, v) => s + v.usd, 0) || 1;
      ins.forEach(([m, q], i) => add(m, q, (spent * w[i].usd) / sum, "buy", ins.length > 1));
    } else if (outs.length && net > tiny) {
      const w = outs.length > 1 ? await Promise.all(outs.map(market)) : [{ usd: 1 }], sum = w.reduce((s, v) => s + v.usd, 0) || 1;
      outs.forEach(([m, q], i) => remove(m, -q, (got * w[i].usd) / sum, "sell", outs.length > 1));
    } else {
      for (const e of ins) { const v = await market(e); add(e[0], e[1], v.usd, "received", v.est); }
      for (const [m, q] of outs) remove(m, -q, 0, "sent", false);
    }
  }
  return { pos, gaps };
}

// Exact balances straight from the chain, to catch anything the history missed
export async function realBalances(cache, wallets) {
  const accs = {};
  for (const s in cache.txs) for (const w of wallets) for (const [a, [m]] of Object.entries(cache.txs[s].d[w]?.acc || {})) accs[a] = m;
  const list = Object.keys(accs).filter((a) => accs[a] !== WSOL), bal = {};
  for (let i = 0; i < list.length; i += 100) {
    const r = await rpc("getMultipleAccounts", [list.slice(i, i + 100), { encoding: "jsonParsed" }]);
    r.value.forEach((v, k) => {
      const m = accs[list[i + k]], p = v?.data?.parsed?.info;
      bal[m] = (bal[m] || 0) + (p && wallets.includes(p.owner) ? Number(p.tokenAmount.amount) / 10 ** p.tokenAmount.decimals : 0);
    });
  }
  let sol = 0;
  const w = await rpc("getMultipleAccounts", [wallets, { encoding: "base64" }]);
  for (const v of w.value) sol += (v?.lamports || 0) / 1e9;
  return { bal, sol };
}
