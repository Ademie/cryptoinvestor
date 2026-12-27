// Portfolio tab: watches your own wallets and shows what you bought, when, and how it's doing.
// Wallet addresses and the data key stay in this browser. The app never asks for a seed phrase.

import * as store from "./store.js";
import { useKey, useRpc, BadKey, TooBig, checkKey, isAddress, syncWallets, buildPositions, realBalances, tokenInfo, tokenPriceAt, solPriceAt, STABLE } from "./wallet.js";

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
let cfg = JSON.parse(localStorage.getItem(CFG) || "null") || { wallets: [], key: "", since: 0, others: false };
const save = () => localStorage.setItem(CFG, JSON.stringify(cfg));
// coins from the Bear-market tab that exist on Solana as a wrapped version
const WRAPPED = { "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "Bitcoin", cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: "Bitcoin", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "Ethereum" };

let known = null, data = null, busy = false, note = "", error = "", editing = false, chosen = null, opened = new Set(), active = false, ringBy = "value";

async function appTokens() {
  if (known) return known;
  const get = (f) => fetch(f, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [m, t] = await Promise.all([get("memecoins.json"), get("track.json")]);
  if (!m) return new Set(Object.keys(WRAPPED));
  known = new Set([...Object.keys(WRAPPED), ...(m.known || []), ...m.coins.map((c) => c.mint), ...(t?.entries || []).filter((e) => e.kind === "meme").map((e) => e.id)]);
  return known;
}

async function sync() {
  if (busy || !cfg.wallets.length || !cfg.key) return;
  busy = true; error = ""; note = "Connecting…"; render();
  try {
    /^https:\/\//.test(cfg.key) ? useRpc(cfg.key, 8) : useKey(cfg.key);
    const wallets = cfg.wallets.map((w) => w.address), id = "wallet:" + wallets.join(",");
    const list = await appTokens();
    let shown = 0;
    const cache = await syncWallets(wallets, await store.get(id), cfg.since, (k, n, all) => {
      if (k === "save") return store.set(id, n);
      note = k === "history" ? `Finding transactions… ${n}` : `Reading transactions… ${n} of ${all}`;
      if (Date.now() - shown > 250) { shown = Date.now(); render(); }
    });
    await store.set(id, cache);
    note = "Working out what you paid…"; render();
    const mints = [...new Set(Object.values(cache.txs).flatMap((x) => wallets.flatMap((w) => [...Object.keys(x.d[w]?.tok || {}), ...Object.values(x.d[w]?.acc || {}).map((a) => a[0])])))].filter((m) => !STABLE.has(m));
    const info = await tokenInfo(mints);
    // past prices never change, so keep them
    const px = (cache.px ??= {});
    const keep = (name, f) => async (...a) => { const k = name + a.join("@"); return px[k] ?? ((v) => { if (v != null) px[k] = v; return v; })(await f(...a)); };
    const usual = keep("t", tokenPriceAt);
    // only look up past prices for tokens that matter; spam airdrops would take forever
    const { pos, gaps } = await buildPositions(cache, wallets, info, (m, t) => (list.has(m) ? usual(m, t) : null), keep("s", solPriceAt));
    await store.set(id, cache);
    const { bal, sol } = await realBalances(cache, wallets);
    let off = 0;
    for (const p of Object.values(pos)) {
      const real = bal[p.mint] ?? 0, diff = real - p.qty;
      if (Math.abs(diff) <= 1e-6 * Math.max(1, real)) continue;
      off++; // trust the chain's balance; anything extra starts at today's price
      if (diff > 0) p.cost += diff * (info[p.mint]?.price ?? 0); else p.cost *= p.qty ? real / p.qty : 0;
      p.qty = real;
    }
    data = { pos, info, sol, stable: [...STABLE].reduce((s, m) => s + (bal[m] || 0), 0), solPrice: await solPriceAt(Date.now() / 1000).catch(() => null), gaps: gaps + off, at: Date.now(), list, txs: Object.keys(cache.txs).length };
  } catch (e) {
    error = e instanceof BadKey ? "That Helius key was refused. Check it and save again." : `Couldn't finish reading the wallet (${e.message}). Nothing is lost: press Refresh to carry on.`;
    if (e instanceof TooBig) error = "This wallet has over 10,000 transactions in that period. Edit the wallet and choose a shorter time under \"Track purchases from\".";
    if (e instanceof BadKey || e instanceof TooBig) editing = true;
  }
  busy = false; note = ""; render();
}

async function refreshPrices() {
  if (busy || !data) return;
  const held = Object.values(data.pos).filter((p) => p.qty > 0).map((p) => p.mint);
  const i = await tokenInfo(held);
  for (const m in i) if (i[m].price > 0) data.info[m] = i[m];
  data.solPrice = await solPriceAt(Date.now() / 1000).catch(() => data.solPrice);
  data.at = Date.now(); render();
}

// ---------------------------------------------------------------- numbers

function summary() {
  const all = Object.values(data.pos).filter((p) => p.events.some((e) => e.type !== "sent"));
  const row = (p) => {
    const i = data.info[p.mint] || {}, value = i.price > 0 ? p.qty * i.price : null;
    const buys = p.events.filter((e) => e.type === "buy"), sells = p.events.filter((e) => e.type === "sell");
    return { ...p, ...i, name: WRAPPED[p.mint] || i.name || p.mint.slice(0, 6), symbol: WRAPPED[p.mint] || (i.symbol || "?").trim().replace(/^\$/, ""), value, gain: value == null ? null : value - p.cost, buys, sells, bought: buys.reduce((s, e) => s + e.usd, 0), first: p.events[0]?.t };
  };
  const mine = all.filter((p) => data.list.has(p.mint)).map(row);
  // tokens you never bought and that aren't in the app are almost always spam
  const other = all.filter((p) => !data.list.has(p.mint) && p.events.some((e) => e.type === "buy")).map(row);
  const use = cfg.others ? [...mine, ...other] : mine;
  const held = use.filter((p) => p.qty > 0 && (p.value ?? 1) >= 0.01).sort((a, b) => (b.value || 0) - (a.value || 0));
  const closed = use.filter((p) => !held.includes(p) && p.sells.length).sort((a, b) => b.realised - a.realised);
  const sum = (L, f) => L.reduce((s, x) => s + (f(x) || 0), 0);
  const priced = held.filter((p) => p.value != null);
  return { held, closed, other: other.length, value: sum(priced, (p) => p.value), cost: sum(priced, (p) => p.cost), realised: sum(use, (p) => p.realised), noPrice: held.length - priced.length };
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
  return [...p.events].reverse().map((e) => {
    const each = e.qty ? e.usd / e.qty : 0, since = ["buy", "received", "held"].includes(e.type) && p.price > 0 && each > 0 ? 100 * (p.price / each - 1) : null;
    const right = e.type === "sell" ? (e.gain == null ? "" : `<span class="${cls(e.gain)}">${usd(e.gain, true)} profit</span>`.replace(e.gain < 0 ? "profit" : "\0", "loss")) : since == null ? "" : `<span class="${cls(since)}">${pct(since)} since</span>`;
    return `<li><span class="edot ${e.type}"></span><span><b>${LABEL[e.type]} ${qty(e.qty)}</b><small>${date(e.t)}${e.type === "sent" ? "" : ` at ${price(each)} each`}${e.est ? " (estimated)" : ""}${e.sig ? ` · <a href="https://solscan.io/tx/${e.sig}" target="_blank" rel="noopener">proof</a>` : ""}</small></span><span class="er">${e.type === "sent" ? "" : `<b>${usd(e.usd)}</b>`}${right}</span></li>`;
  }).join("");
}

function row(p) {
  const open = opened.has(p.mint), g = p.gain, gp = p.cost > 0.005 && g != null ? (100 * g) / p.cost : null, avg = p.qty ? p.cost / p.qty : 0;
  return `<div class="prow ${chosen === p.mint ? "on" : ""}"><button class="phead" data-open="${p.mint}" aria-expanded="${open}">
      <span class="pdot" style="background:${p.colour ? `var(--c${p.colour})` : "var(--text-secondary)"}"></span>
      ${p.icon ? `<img src="${esc(p.icon)}" alt="" width="36" height="36" onerror="this.style.visibility='hidden'">` : `<span class="noimg">${esc(p.symbol[0])}</span>`}
      <span class="pname"><b>${esc(p.symbol)}</b><small>${p.buys.length ? `${p.buys.length} buy${p.buys.length > 1 ? "s" : ""} · cost ${usd(p.cost)}` : `Received · from ${usd(p.cost)}`}</small></span>
      <span class="pval"><b>${p.value == null ? "No price" : usd(p.value)}</b>${g == null ? "" : `<small class="${cls(g)}">${usd(g, true)}${gp == null ? "" : ` (${pct(gp)})`}</small>`}</span>
    </button>${open ? `<div class="pbody"><dl><div><dt>You hold</dt><dd>${qty(p.qty)}</dd></div><div><dt>Average price paid</dt><dd>${price(avg)}</dd></div><div><dt>Price now</dt><dd>${price(p.price)}</dd></div>${p.sells.length ? `<div><dt>Made from sales</dt><dd class="${cls(p.realised)}">${usd(p.realised, true)}</dd></div>` : ""}</dl><ul class="evs">${events(p)}</ul></div>` : ""}</div>`;
}

function form() {
  const w = cfg.wallets;
  return `<form id="pform" class="card pform" autocomplete="off">
    <h2>${w.length ? "Your wallets" : "Watch my wallet"}</h2>
    <p class="muted">Add your Solana wallet's public address. The app finds every coin you buy and tracks your profit or loss.</p>
    <label>Wallet address<input name="a0" value="${esc(w[0]?.address)}" placeholder="Paste your Solana address" spellcheck="false" autocapitalize="off" required></label>
    <label>Savings wallet <small class="muted">(optional; moving coins between the two isn't counted as a sale)</small><input name="a1" value="${esc(w[1]?.address)}" placeholder="Second Solana address" spellcheck="false" autocapitalize="off"></label>
    <label>Free Helius key<input name="key" type="password" value="${esc(cfg.key)}" placeholder="Paste your key" spellcheck="false" required></label>
    <details class="how"><summary>How do I get a free key?</summary><ol><li>Open <a href="https://dashboard.helius.dev/signup" target="_blank" rel="noopener">helius.dev</a> and sign up for the Free plan.</li><li>Copy your API key from the dashboard.</li><li>Paste it above. You only do this once.</li></ol><p class="muted">It's needed because free services without a key only keep about 10 days of history, so older purchases would be missing.</p></details>
    <label>Track purchases from<select name="since"><option value="0">The very beginning</option><option value="365">The last year</option><option value="90">The last 90 days</option><option value="1">Today onwards</option>${cfg.since ? `<option value="keep" selected>${date(cfg.since)} (current)</option>` : ""}</select></label>
    <p class="perr" id="perr" role="alert">${esc(error)}</p>
    <div class="pbtns"><button class="btn primary" type="submit">Start watching</button>${w.length ? `<button class="btn" type="button" data-p="cancel">Cancel</button><button class="btn" type="button" data-p="forget">Remove wallets</button>` : ""}</div>
    <p class="fine">🔒 Saved only in this browser. <b>Never type your seed phrase or private key here or anywhere else.</b> A public address can only be looked at, never spent from.</p>
  </form>`;
}

function render() {
  const box = $("#portfolio");
  if (!box || !active) return;
  if (!cfg.wallets.length || editing) {
    if (!$("#pform")) box.innerHTML = form(); // don't wipe what's being typed
    return;
  }
  const bar = busy ? `<p class="pstat"><span class="spinner"></span>${esc(note)}</p>` : "";
  if (!data) {
    box.innerHTML = `<div class="card">${bar || `<p>${esc(error || "Ready.")}</p>`}${busy ? "" : `<div class="pbtns"><button class="btn primary" data-p="refresh">Refresh</button><button class="btn" data-p="edit">Edit wallet</button></div>`}</div>`;
    return;
  }
  const s = summary(), gain = s.value - s.cost, gp = s.cost > 0 ? (100 * gain) / s.cost : 0, r = ring(s);
  const cash = (data.solPrice || 0) * data.sol + data.stable;
  const toggle = s.other ? `<label class="ptog"><input type="checkbox" data-p="others" ${cfg.others ? "checked" : ""}> Include ${s.other} coin${s.other > 1 ? "s" : ""} not on the app's lists</label>` : "";
  box.innerHTML = `${s.held.length ? `<section class="card phero">
      <div class="ptop"><span class="muted">Your portfolio is worth</span><b class="ptotal">${usd(s.value)}</b><span class="pgain ${cls(gain)}">${gain >= 0 ? "▲" : "▼"} ${usd(gain, true)} (${pct(gp)})</span></div>
      <div class="pfacts"><div><span>You put in</span><b>${usd(s.cost)}</b></div><div><span>Made from sales</span><b class="${cls(s.realised)}">${usd(s.realised, true)}</b></div><div><span>All-time ${gain + s.realised >= 0 ? "profit" : "loss"}</span><b class="${cls(gain + s.realised)}">${usd(gain + s.realised, true)}</b></div></div>
      ${r}</section>
    <h2 class="ph2">Your coins</h2><div class="plist">${s.held.map(row).join("")}</div>`
    : `<section class="card"><h2>No coins from the app yet</h2><p class="muted">I read ${data.txs} transactions. When this wallet buys a coin on the app's lists, it'll show up here.</p></section>`}
    ${toggle}
    ${s.closed.length ? `<details class="pclosed"><summary>Sold completely (${s.closed.length})</summary><div class="plist">${s.closed.map((p) => `<div class="prow"><button class="phead" data-open="${p.mint}" aria-expanded="${opened.has(p.mint)}"><span class="pname"><b>${esc(p.symbol)}</b><small>Put in ${usd(p.bought)}</small></span><span class="pval"><b class="${cls(p.realised)}">${usd(p.realised, true)}</b></span></button>${opened.has(p.mint) ? `<div class="pbody"><ul class="evs">${events(p)}</ul></div>` : ""}</div>`).join("")}</div></details>` : ""}
    ${data.gaps || s.noPrice ? `<p class="pwarn">⚠ ${[data.gaps ? `${data.gaps} balance change${data.gaps > 1 ? "s" : ""} couldn't be matched to a transaction, so some costs are estimates` : "", s.noPrice ? `${s.noPrice} coin${s.noPrice > 1 ? "s have" : " has"} no market price and ${s.noPrice > 1 ? "aren't" : "isn't"} in the totals` : ""].filter(Boolean).join(". ")}.</p>` : ""}
    ${error ? `<p class="perr">${esc(error)}</p>` : ""}${bar}
    <p class="fine">Cash in your wallet, not counted above: ${data.sol.toFixed(3)} SOL and ${usd(data.stable)} in digital dollars${cash ? ` (about ${usd(cash)})` : ""}. Costs include fees. Repeat buys are averaged; coins you received start at that day's price. Not for tax use.</p>
    <div class="pbtns"><button class="btn" data-p="refresh" ${busy ? "disabled" : ""}>Refresh</button><button class="btn" data-p="edit">Edit wallets</button><span class="muted small">Updated ${new Date(data.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span></div>`;
}

export function showPortfolio(on) {
  const was = active;
  active = on;
  $("#portfolio").hidden = !on;
  if (!on || was) return;
  render();
  if (!data || Date.now() - data.at > 5 * 60_000) sync();
}

// ---------------------------------------------------------------- actions

document.addEventListener("submit", async (e) => {
  if (e.target.id !== "pform") return;
  e.preventDefault();
  const f = new FormData(e.target), say = (t) => { $("#perr").textContent = t; };
  const list = [f.get("a0"), f.get("a1")].map((x) => x.trim()).filter(Boolean), key = f.get("key").trim();
  if ([...list, key].some((x) => x.split(/\s+/).length > 5)) { e.target.reset(); return say("Stop: that looks like a seed phrase. Never paste it anywhere. I've cleared it, and it wasn't saved or sent."); }
  if (list.some((x) => /^0x|^bc1/i.test(x))) return say("Only Solana wallets work for now. A Solana address has 32 to 44 letters and numbers and doesn't start with 0x or bc1.");
  if (list.some((x) => !isAddress(x))) return say("That doesn't look like a Solana address. Copy it again from your wallet app's Receive screen.");
  if (new Set(list).size < list.length) return say("Both addresses are the same.");
  say("Checking your key…");
  try { /^https:\/\//.test(key) ? useRpc(key, 8) : useKey(key); await checkKey(); }
  catch (x) { return say(x instanceof BadKey ? "Helius refused that key. Copy it again from your dashboard." : "Couldn't reach Helius. Check your connection and try again."); }
  const d = f.get("since"), since = d === "keep" ? cfg.since : d === "0" ? 0 : d === "1" ? Math.floor(new Date().setHours(0, 0, 0, 0) / 1000) : Math.floor(Date.now() / 1000) - d * 86400;
  cfg = { ...cfg, wallets: list.map((address) => ({ address })), key, since };
  save(); editing = false; data = null; error = ""; $("#pform").remove(); sync();
});
document.addEventListener("click", (e) => {
  if (!active || e.target.closest("a")) return;
  const el = (a) => e.target.closest(`[data-${a}]`)?.dataset[a];
  const slice = el("slice"), open = el("open"), ringTo = el("ring"), act = el("p");
  if (slice) { chosen = chosen === slice ? null : slice; render(); }
  else if (open) { opened.has(open) ? opened.delete(open) : opened.add(open); chosen = opened.has(open) ? open : null; const closed = $(".pclosed")?.open; render(); if (closed) $(".pclosed").open = true; }
  else if (ringTo) { ringBy = ringTo; render(); }
  else if (act === "refresh") sync();
  else if (act === "edit") { editing = true; error = ""; render(); }
  else if (act === "cancel") { editing = false; $("#pform").remove(); render(); }
  else if (act === "forget" && confirm("Remove your wallets and key from this browser? Your coins aren't affected.")) {
    store.del("wallet:" + cfg.wallets.map((w) => w.address).join(","));
    cfg = { wallets: [], key: "", since: 0, others: false }; localStorage.removeItem(CFG); data = null; editing = false; $("#pform").remove(); render();
  }
});
document.addEventListener("change", (e) => { if (e.target.dataset?.p === "others") { cfg.others = e.target.checked; save(); render(); } });
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset?.slice) { e.preventDefault(); chosen = chosen === e.target.dataset.slice ? null : e.target.dataset.slice; render(); } });
// while the tab is open: live prices every minute, new transactions every 5 minutes
setInterval(() => { if (active && data && document.visibilityState === "visible" && !editing) Math.floor(Date.now() / 60_000) % 5 ? refreshPrices().catch(() => {}) : sync(); }, 60_000);
