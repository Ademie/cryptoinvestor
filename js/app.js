import { fetchCoinInfo, fetchKind, refreshPrices, sourceName, stats, resetStats, RateLimited, coingeckoPausedFor } from "./data.js";
import { runScreen } from "./pipeline.js";
import { loadMemes, renderMemes, closeMemeDetail } from "./memecoins.js";
import { ACC_PILLARS, SIGNALS, SIGNAL_RULES, GATE_KEYS } from "./accumulation.js";
import { loadTrack, exitRow, renderTrack } from "./track.js";
import { showPortfolio, setSignals } from "./portfolio.js";
import { composite, marketRegime, PILLARS, ratingFor } from "./scoring.js";
import { priceChart, fmtPrice } from "./chart.js";
import { byHighest, multiple, xText, entryFor, setEntry } from "./multiple.js";
import { compareSizes, fullValue, isNewer, wantsCompare, kindsOf } from "./compare.js";
import { loadPlaces, walletMark, walletLine } from "./walletguide.js";
import { loadKinds, kindsReady, groupsOf, inGroup, groupCounts, peersFor } from "./kinds.js";
import { checkBuyZone, notifyEntered, alertsOn, alertsSupported, enableAlerts, disableAlerts, alertLog, recentEntries } from "./alerts.js";

const $ = (s) => document.querySelector(s);
const defaultWeights = () => Object.fromEntries(PILLARS.map((p) => [p.key, p.weight]));
const state = {
  size: +(localStorage.getItem("cx-size") || 50),
  weights: JSON.parse(localStorage.getItem("cx-weights") || "null") || defaultWeights(),
  results: [],
  skipped: [],
  regime: null,
  selected: null,
  filter: "",
  showAll: false,
  mode: localStorage.getItem("cx-mode") || "accumulate",
  info: {},
  types: { all: "all", new: "all" }, // chosen type filter in each list
  sort: localStorage.getItem("cx-sort") || "score", // order of every coin list
  wide: null, // the top 100, for the New coins tab
  sizes: {}, // bigger coins of the same kind, by coin id
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------------------------------------------------------------- plain-English text

// What each check means in everyday words, when it's strong and when it's weak.
const PHRASES = {
  trend: {
    good: "it's in a steady uptrend",
    bad: "it's still in a downtrend",
  },
  momentum: {
    good: (r) => (r.relStrength > 5 ? "it's been beating Bitcoin lately" : "it's gaining strength"),
    bad: (r) => (r.relStrength < -10 ? "it's been lagging Bitcoin" : "it's losing steam"),
  },
  value: {
    good: "the price isn't overheated yet",
    bad: "the price has already run up a lot",
  },
  flow: {
    good: "buyers are stepping in on rising volume",
    bad: "buying volume is fading",
  },
  quality: {
    good: "its gains have been steadier than most coins'",
    bad: "it's very volatile, with big past drops",
  },
};
const phrase = (key, kind, r) => {
  const p = PHRASES[key][kind];
  return typeof p === "function" ? p(r) : p;
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function reasonFor(r) {
  const ranked = PILLARS.map((p) => ({ key: p.key, v: r.pillars[p.key] })).sort((a, b) => b.v - a.v);
  const strengths = ranked.filter((p) => p.v >= 60).slice(0, 2).map((p) => phrase(p.key, "good", r));
  const weakest = ranked[ranked.length - 1];
  const caution = weakest.v < 45 ? phrase(weakest.key, "bad", r) : null;
  let text = strengths.length
    ? `${cap(strengths.join(", and "))}.`
    : "Nothing stands out strongly either way.";
  if (caution) text += ` Watch out: ${caution}.`;
  return text;
}

function marketVerdict(g) {
  const btcUp = g.btcAbove;
  const b = g.breadth ?? 0;
  if (btcUp && g.btcGolden && b >= 50 && b <= 80)
    return { tone: "good", title: "The market looks healthy", body: `Bitcoin is above its long-term average and ${b.toFixed(0)}% of the coins checked are in uptrends. This is what the early-to-middle part of a bull run usually looks like.` };
  if (btcUp && b > 80)
    return { tone: "warn", title: "The market is running hot", body: `${b.toFixed(0)}% of coins are in uptrends. That's a lot. Rallies this broad have often been near a peak, so chasing big moves now carries more risk.` };
  if (btcUp)
    return { tone: "ok", title: "Bitcoin is leading, but most coins aren't following yet", body: `Bitcoin is above its long-term average, but only ${b.toFixed(0)}% of other coins are. Bull runs usually start with Bitcoin, then spread to other coins.` };
  if (b < 20)
    return { tone: "bad", title: "The market is in a deep slump", body: `Bitcoin is below its long-term average and only ${b.toFixed(0)}% of coins are in uptrends. Prices are low, but there's no sign yet that a bull run has started.` };
  return { tone: "bad", title: "The market is in a downtrend", body: `Bitcoin is below its long-term average and ${b.toFixed(0)}% of coins are in uptrends. The trend signals haven't confirmed a new bull run yet.` };
}

// ---------------------------------------------------------------- data

function setStatus(msg, isError = false) {
  const s = $("#status");
  s.innerHTML = msg;
  s.className = isError ? "status error" : "status";
  s.hidden = !msg;
}

let loading = false;
async function load({ quiet = false } = {}) {
  if (loading) return;
  loading = true;
  resetStats();
  if (!quiet || !state.results.length) setStatus(`<span class="spinner"></span>Checking the top ${state.size} coins…`);
  try {
    const { universe, global, results, skipped } = await runScreen(state.size, (done, total) => {
      if (!quiet || !state.results.length) setStatus(`<span class="spinner"></span>Checking coins… ${done} of ${total}`);
    });
    state.results = results;
    state.skipped = skipped;
    setSignals(results, skipped);
    const btc = state.results.find((r) => r.coin.symbol.toLowerCase() === "btc");
    state.regime = { ...marketRegime(state.results, btc, global, universe), btcAbove: btc?.aboveSma200 };
    setStatus("");
    renderFreshness();
    // CoinGecko was busy and saved prices were used: try again once it's free
    if (stats.pricesStale) scheduleRetry(coingeckoPausedFor() + 3000);
    state.changes = checkBuyZone(state.results, state.size);
    render();
    renderAlerts();
    notifyEntered(state.changes.entered, (id) => { state.mode = "accumulate"; select(id, false); });
    if (state.mode === "new") loadWide();
    else if (state.mode !== "memes" && state.mode !== "portfolio") loadProfiles();
  } catch (e) {
    console.error(e);
    if (e instanceof RateLimited || e.message === "Failed to fetch") {
      // first visit (nothing saved yet) while CoinGecko is busy: wait and retry by itself
      const wait = (e.waitMs ?? 60_000) + 3000;
      scheduleRetry(wait);
      if (!state.results.length) countdown(wait);
      return;
    }
    if (quiet && state.results.length) return; // keep showing the last good data
    setStatus(`Couldn't load prices (${esc(e.message)}). <button class="btn" onclick="location.reload()">Try again</button>`, true);
  } finally {
    loading = false;
  }
}

let retryTimer = null;
function scheduleRetry(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => load({ quiet: true }), ms);
}
let countdownTimer = null;
function countdown(ms) {
  clearInterval(countdownTimer);
  const end = Date.now() + ms;
  const tick = () => {
    const sec = Math.max(0, Math.round((end - Date.now()) / 1000));
    if (state.results.length || sec === 0) { clearInterval(countdownTimer); return; }
    setStatus(`<span class="spinner"></span>CoinGecko's free price service is busy (it only allows a few requests a minute). Trying again automatically in ${sec} s…`);
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// "Prices updated 3 min ago · signals use daily candles through Dec 20 · this load: 1 request"
function renderFreshness() {
  const ago = (t) => {
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
  };
  const through = stats.candlesThrough
    ? new Date(stats.candlesThrough).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
    : "—";
  const parts = [
    stats.candlesFromCache && `${stats.candlesFromCache} ${stats.candlesFromCache === 1 ? "coin's" : "coins'"} history from this browser`,
    stats.candlesUpdated && `${stats.candlesUpdated} updated with the latest days`,
    stats.candlesFull && `${stats.candlesFull} downloaded in full`,
  ].filter(Boolean);
  const f = $("#fresh");
  f.hidden = false;
  f.innerHTML = stats.pricesStale
    ? `<span class="dot stale"></span>Prices from ${ago(stats.pricesAt)}: CoinGecko is busy, updating automatically in a minute · signals use daily closes through ${through}`
    : `<span class="dot"></span>Live prices, updated ${ago(stats.pricesAt)} · signals use daily closes through ${through}`;
  $("#updated").textContent =
    `Prices updated ${ago(stats.pricesAt)} (CoinGecko, refreshed every 10 minutes). ` +
    `Signals use daily closes through ${through} (${sourceName()}, new candle once a day). ` +
    `This check: ${stats.requests} network request${stats.requests === 1 ? "" : "s"}; ${parts.join(", ")}.`;
}

const SIG_ORDER = { buy: 0, watch: 1, avoid: 2 };
const byAcc = () => state.mode === "accumulate" || state.mode === "new"; // buy-zone score, not trend score
const findCoin = (id) => state.results.find((r) => r.coin.id === id) ?? state.wide?.results.find((r) => r.coin.id === id);
const rank = (results) => {
  const acc = byAcc();
  return results
    .map((r) => ({ ...r, score: acc ? r.acc.score : composite(r.pillars, state.weights) }))
    .sort((a, b) => (acc ? SIG_ORDER[a.acc.signal] - SIG_ORDER[b.acc.signal] : 0) || b.score - a.score);
};
const scored = () => rank(state.results);

// Socials and code activity for the coins on the shortlist, one request every 8 s
// (CoinGecko's free tier is rate-limited). Clicking a coin fetches its own right away.
let profileRun = 0;
async function loadProfiles() {
  const run = ++profileRun;
  const ids = shortlist().map((r) => r.coin.id).filter((id) => !state.info[id]);
  for (const id of ids) {
    if (run !== profileRun) return;
    try {
      state.info[id] = await fetchCoinInfo(id);
      renderPicks();
      if (state.selected === id) renderProfile();
    } catch {
      return; // CoinGecko busy: stop here, the rest load on the next check
    }
    // slow on purpose: CoinGecko's free tier allows only a few requests a minute,
    // and prices must always get through first
    await new Promise((res) => setTimeout(res, 8000));
  }
}
async function ensureProfile(id) {
  if (state.info[id]) { renderProfile(); return ensureSizes(id); }
  $("#profile") && ($("#profile").innerHTML = `<span class="muted"><span class="spinner"></span>Loading project links…</span>`);
  try { state.info[id] = await fetchCoinInfo(id); }
  catch { state.info[id] = { error: true }; }
  renderProfile();
  ensureSizes(id);
}

// ---------------------------------------------------------------- render

function renderMarket() {
  const g = state.regime;
  const v = marketVerdict(g);
  const box = $("#market");
  box.hidden = false;
  box.className = `card market ${v.tone}`;
  box.innerHTML = `
    <div class="eyebrow">Is it a good time?</div>
    <h2>${v.title}</h2>
    <p>${v.body}</p>
    <div class="facts">
      <span>Bitcoin ${g.btcAbove ? "<b class=up>above</b>" : "<b class=down>below</b>"} its 200-day average</span>
      <span><b>${g.above} of ${g.total}</b> coins in uptrends</span>
      ${g.btcDom ? `<span>Bitcoin is <b>${g.btcDom.toFixed(0)}%</b> of the market</span>` : ""}
    </div>
    ${exitRow()}`;
}

const scoreBadge = (s) => {
  const rt = ratingFor(s);
  return `<span class="score ${rt.cls}"><b>${s.toFixed(0)}</b><small>${rt.label}</small></span>`;
};
const signalBadge = (r) => {
  const sg = SIGNALS[r.acc.signal];
  return `<span class="score ${sg.cls}"><b>${r.acc.score.toFixed(0)}</b><small>${sg.label}</small></span>`;
};
const badge = (r) => (byAcc() ? signalBadge(r) : scoreBadge(r.score));

function shortlist() {
  const all = scored();
  if (state.mode !== "accumulate") return all.slice(0, 5);
  const buys = all.filter((r) => r.acc.signal === "buy");
  return buys.length ? buys : all.filter((r) => r.acc.signal === "watch").slice(0, 5);
}

function socialChips(id) {
  const i = state.info[id];
  if (!i || i.error) return "";
  const chips = [];
  if (i.twitter) chips.push(`<a class="chip x" href="https://x.com/${encodeURIComponent(i.twitter)}" target="_blank" rel="noopener">𝕏 @${esc(i.twitter)}</a>`);
  if (i.lastPush) chips.push(buildChip(i.lastPush));
  return chips.length ? `<span class="chips">${chips.join("")}</span>` : "";
}
const buildChip = (iso) => {
  const d = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
  const ago = d === 0 ? "today" : d === 1 ? "yesterday" : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
  return d <= 14 ? `<span class="chip good">🛠 Building · code updated ${ago}</span>` :
    d <= 90 ? `<span class="chip">🛠 Code updated ${ago}</span>` :
    `<span class="chip muted">⚠ No code updates since ${ago}</span>`;
};

// ---- potential multiplier (js/multiple.js) ----
const multOf = (r) => multiple(r.coin, r.price, entryFor(r.coin.id));
const peakWhen = (m) => (m.date ? new Date(m.date).toLocaleDateString(undefined, { month: "short", year: "numeric" }) : "");
const oddsText = (m) => (!m.past ? "" : m.past.reached ? `${m.past.reached}% got there` : "none got there");
const multPill = (r) => {
  const m = multOf(r);
  return m ? `<span class="xpill ${m.own ? "own" : ""}" title="If it returned to its record high, from ${m.own ? "your entry" : "today's price"} of ${fmtPrice(m.from)}">${xText(m.x)}</span> ` : "";
};
const multLine = (r) => {
  const m = multOf(r);
  if (!m) return "";
  return `<span class="pick-x"><b>${xText(m.x)}</b> from ${m.own ? "your entry" : "today"} if it returns to its ${peakWhen(m)} high of ${fmtPrice(m.peak)} (CoinGecko).${m.past ? ` Of past coins this far down, ${oddsText(m)} within 2 years.` : ""}</span>`;
};
function multResult(r) {
  const m = multOf(r);
  if (!m) return `<p class="muted">No record high available for this coin.</p>`;
  const h = m.past;
  return `
    <div class="xbig"><b>${xText(m.x)}</b><span>if it returns to its record high of ${fmtPrice(m.peak)}${m.date ? ` (${peakWhen(m)})` : ""}. $100 would become ${fmtUsd(100 * m.x)}, before fees and tax.</span></div>
    ${h ? `<p class="xodds"><b>How often that happened:</b> ${h.reached ? `${h.reached}% of the time` : "never"} within 2 years, in ${h.n} past checks of top-50 coins ${h.to === Infinity ? `${h.from}× or more` : `${h.from}–${h.to}×`} below their high. The typical coin's best point was ${h.typical.toFixed(1)}×, and only if you sold at the very top.</p>`
      : `<p class="xodds">Your entry is above the record high, so even a full recovery would be a loss.</p>`}
    <p class="muted small">Check it: ${fmtPrice(m.peak)} ÷ ${fmtPrice(m.from)} = ${xText(m.x)} · <a href="https://www.coingecko.com/en/coins/${encodeURIComponent(r.coin.id)}" target="_blank" rel="noopener">record high on CoinGecko</a> · <a href="https://github.com/Ademie/cryptoinvestor/blob/main/backtest/README.md" target="_blank" rel="noopener">how the past odds were measured</a></p>`;
}
// ---- size comparison for newer coins (js/compare.js) ----
const newer = (r) => isNewer(r.coin, r.acc.days);
const rowNote = (r) => {
  const m = multOf(r);
  return newer(r) ? "New coin" : m?.past ? oddsText(m) : "";
};
const typeLabel = (id) => groupsOf(id).slice(0, 1).map((g) => `<span class="row-type"> · ${g.label}</span>`).join("");
const typeTags = (id) => groupsOf(id).map((g) => `<span class="mtag">${g.label}</span>`).join("");
// ---- order of the lists ----
const sizeX = (r) => { const s = sizesOf(r); return s?.peers ? compareSizes(r.coin, entryFor(r.coin.id) ?? r.price, s.peers).at(-1)?.x : null; };
const sorted = (list) =>
  state.sort === "x" ? byHighest(list, (r) => multOf(r)?.x) :
  state.sort === "size" && state.mode === "new" ? byHighest(list, sizeX) : list;
const sortMenu = () => {
  const opts = [["score", "Best score"], ["x", "Highest multiplier"], ...(state.mode === "new" && kindsReady() ? [["size", "Biggest size comparison"]] : [])];
  return `<label class="sort">Sort by <select data-sort>${opts.map(([k, t]) => `<option value="${k}" ${state.sort === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
};
const sortNote = () => (state.sort === "x" ? `<p class="muted small sort-note">The highest multipliers are the coins furthest below their record high. In past checks, those got back the least often.</p>` : "");

// the row of type buttons above a list; hidden until the types are published
function typeBar(where, ids) {
  if (!kindsReady()) return "";
  const btn = (key, label, n) => `<button type="button" data-type="${key}" data-where="${where}" aria-pressed="${state.types[where] === key}">${label} <small>${n}</small></button>`;
  return btn("all", "All", ids.length) + groupCounts(ids).map((g) => btn(g.key, g.label, g.n)).join("");
}
const fmtBig = (v) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${Math.round(v / 1e6)}M`);

// Bigger coins of the same type: from the published list, or straight from CoinGecko without it
const sizesOf = (r) => peersFor(r.coin.id, (peers) => compareSizes(r.coin, r.price, peers).length) ?? state.sizes[r.coin.id];
async function ensureSizes(id) {
  const r = findCoin(id), info = state.info[id];
  if (kindsReady() || !r || !info || info.error || !wantsCompare(r.coin, r.acc.days, r.price)) return;
  if (!state.sizes[id] || state.sizes[id].error) {
    state.sizes[id] = { loading: true };
    try {
      let found = { kind: null, peers: [] };
      for (const [kind, category] of kindsOf(info.allCategories ?? [])) {
        const peers = await fetchKind(category);
        found = { kind, peers };
        if (compareSizes(r.coin, r.price, peers).length) break;
      }
      state.sizes[id] = found;
    } catch {
      state.sizes[id] = { error: true };
      setTimeout(() => { if (state.selected === id) ensureSizes(id); }, coingeckoPausedFor() + 3000);
    }
  }
  if (state.selected === id && $("#sizes")) $("#sizes").innerHTML = sizeResult(r);
}

function sizeResult(r) {
  const s = sizesOf(r), full = fullValue(r.coin);
  const head = `<h3>If it grew to the size of a bigger coin <small class="tag">what if, not tested</small></h3>`;
  if (!full) return `${head}<p class="muted small">Its total supply isn't published, so sizes can't be compared fairly.</p>`;
  if (!s || s.loading) return `${head}<p class="muted small"><span class="spinner"></span>Finding similar coins…</p>`;
  if (s.error) return `${head}<p class="muted small">This will appear in a minute: CoinGecko's free service is busy.</p>`;
  if (!s.kind) return `${head}<p class="muted small">CoinGecko doesn't list it in a category this app can compare.</p>`;
  const from = entryFor(r.coin.id) ?? r.price, list = compareSizes(r.coin, from, s.peers);
  const out = r.coin.market_cap > 0 ? Math.round((100 * r.coin.market_cap) / full) : null;
  const page = (id, name) => `<a href="https://www.coingecko.com/en/coins/${encodeURIComponent(id)}" target="_blank" rel="noopener">${esc(name)}</a>`;
  const mine = full * (from / r.coin.current_price);
  return `${head}
    ${list.length
      ? `<ul class="sizes">${list.map((p) => `<li><b>${xText(p.x)}</b><span>at the size of ${page(p.id, p.name)} (${fmtBig(p.value)}). Its price would be ${fmtPrice(p.price)}.<small>${fmtBig(p.value)} ÷ ${fmtBig(mine)} = ${xText(p.x)}</small></span></li>`).join("")}</ul>`
      : `<p>No coin of its kind is clearly bigger, so there's nothing to compare it with. It's already one of the largest.</p>`}
    <p class="muted small">Kind: ${esc(s.kind)}. Counts all of ${esc(r.coin.name)}'s tokens, worth ${fmtBig(mine)} at ${entryFor(r.coin.id) ? "your entry" : "today's price"}.${out !== null && out < 90 ? ` Only ${out}% are in circulation: the rest can still be released and push the price down.` : ""} Being smaller doesn't mean it will catch up.</p>`;
}

const fmtUsd = (v) => "$" + Math.round(v).toLocaleString("en-US");

function renderPicks() {
  const acc = state.mode === "accumulate";
  const top = shortlist();
  const anyBuy = acc && top.some((r) => r.acc.signal === "buy");
  $("#best").hidden = false;
  $("#best-title").textContent = !acc ? "Strongest trends right now" : anyBuy ? `Buy zone right now (${top.length})` : "Nothing in the buy zone right now";
  $("#best-sub").textContent = !acc
    ? "Ranked on trend, momentum, price stretch, buying volume and stability. Tap one to see why."
    : anyBuy
      ? "These coins pass every bear-market buying rule. Tap one to see the reasons and risks."
      : "No coin passes every rule today. These are the closest. Tap one to see which rules they're missing.";
  $("#track-note").hidden = !acc;
  $("#spread").innerHTML = acc && anyBuy
    ? "Spreading out: the app doesn't decide amounts. A common approach is splitting evenly across several buy-zone coins and buying in small amounts over weeks or months (dollar-cost averaging), instead of all at once."
    : "";
  const LIMIT = 6;
  $("#best-sort").innerHTML = sortMenu() + sortNote();
  const ordered = sorted(top), visible = state.showAll ? ordered : ordered.slice(0, LIMIT);
  const more = $("#show-all");
  more.hidden = top.length <= LIMIT;
  more.textContent = state.showAll ? "Show fewer" : `Show all ${top.length}`;
  $("#picks").innerHTML = visible
    .map((r, i) => {
      const why = acc ? r.acc.reasons.slice(0, 2).map((x) => x.text).join(" ") : reasonFor(r);
      const isNew = acc && r.acc.signal === "buy" && recentEntries(7).has(r.coin.id);
      const warn = acc && r.acc.risks.length ? `<span class="pick-risk">✕ ${esc(r.acc.risks[0].text)}</span>` : "";
      return `
      <div class="pick ${state.selected === r.coin.id ? "sel" : ""}" data-id="${r.coin.id}" role="button" tabindex="0">
        <span class="rank">${i + 1}</span>
        <img src="${esc(r.coin.image)}" alt="">
        <span class="pick-name">${multPill(r)}${esc(r.coin.name)}${walletMark(r.coin.id)}${isNew ? ' <span class="new">NEW</span>' : ""}<span class="pick-sub muted">${esc(r.coin.symbol.toUpperCase())} · ${fmtPrice(r.price)}${typeLabel(r.coin.id)}</span></span>
        ${badge(r)}
        <span class="pick-body">
          <span class="pick-why">${acc ? "✓ " : ""}${esc(why)}</span>
          ${multLine(r)}
          ${warn}
          ${socialChips(r.coin.id)}
        </span>
      </div>`;
    })
    .join("");
}
$("#show-all").onclick = () => {
  state.showAll = !state.showAll;
  renderPicks();
  if (!state.showAll) $("#best").scrollIntoView({ block: "start" });
};

function renderList() {
  const f = state.filter.toLowerCase(), all = scored();
  if (!all.some((r) => inGroup(r.coin.id, state.types.all))) state.types.all = "all";
  $("#types").innerHTML = typeBar("all", all.map((r) => r.coin.id));
  $("#list-sort").innerHTML = sortMenu() + sortNote();
  // searching looks through every type
  const list = sorted(all).filter((r) => (f || inGroup(r.coin.id, state.types.all)) && (!f || r.coin.name.toLowerCase().includes(f) || r.coin.symbol.toLowerCase().includes(f)));
  $("#all").hidden = false;
  $("#list").innerHTML =
    list
      .map((r) => {
        const rt = ratingFor(r.score);
        return `<button class="row ${state.selected === r.coin.id ? "sel" : ""}" data-id="${r.coin.id}">
          <img src="${esc(r.coin.image)}" alt="">
          <span class="row-name"><span class="row-title">${multPill(r)}${esc(r.coin.name)} <span class="muted">${esc(r.coin.symbol.toUpperCase())}</span>${walletMark(r.coin.id)}</span><span class="row-sig ${byAcc() ? SIGNALS[r.acc.signal].cls : rt.cls}">${byAcc() ? SIGNALS[r.acc.signal].label : rt.label}${typeLabel(r.coin.id)}${rowNote(r) ? `<span class="row-odds"> · ${rowNote(r)}</span>` : ""}</span></span>
          <span class="row-price">${fmtPrice(r.price)}</span>
          <span class="meter"><span class="${byAcc() ? SIGNALS[r.acc.signal].cls : rt.cls}" style="width:${Math.max(3, r.score)}%"></span></span>
          ${badge(r)}
        </button>`;
      })
      .join("") +
    (state.skipped.length && !f && state.types.all === "all"
      ? `<p class="fine">Not scored: ${state.skipped.map((s) => `${esc(s.skip.name)}${walletMark(s.skip.id)} (${esc(s.why)})`).join(", ")}.</p>`
      : "");
}

function renderDetail() {
  const box = $("#detail");
  const found = (state.mode === "new" ? newCoins().map((r) => r.coin.id).includes(state.selected) : state.results.some((r) => r.coin.id === state.selected)) && findCoin(state.selected);
  if (!found) { box.hidden = true; return; }
  const [r] = rank([found]);
  box.hidden = false;
  const acc = byAcc();
  const a = r.acc;
  const s200 = r.sma200[r.sma200.length - 1];
  const vs200 = s200 ? (r.price / s200 - 1) * 100 : null;
  const sg = SIGNALS[a.signal];
  const gateKeys = GATE_KEYS;
  const list = (items, cls, mark) => items.map((x) => `<li class="${cls}"><span class="mark">${mark}</span><span>${esc(x.text)} <small class="tag">${esc(x.tag)}</small></span></li>`).join("");
  const pillars = acc ? ACC_PILLARS : PILLARS;
  const pv = acc ? a.pillars : r.pillars;

  box.innerHTML = `
    <div class="detail-head">
      <img src="${esc(r.coin.image)}" alt="">
      <h2 class="grow">${esc(r.coin.name)} <span class="muted">${esc(r.coin.symbol.toUpperCase())}</span></h2>
      ${badge(r)}
      <button class="close" aria-label="Close">×</button>
      <div class="detail-sub muted">${fmtPrice(r.price)} · #${r.coin.market_cap_rank} by market cap${vs200 !== null ? ` · ${Math.abs(vs200).toFixed(0)}% ${vs200 >= 0 ? "above" : "below"} its 200-day average` : ""}</div>
    </div>
    ${kindsReady() ? `<div class="mtags types-line">${newer(r) ? `<span class="mtag t-new">New coin</span>` : ""}${typeTags(r.coin.id)}</div>` : ""}
    ${walletLine(r.coin.id)}
    <div class="xbox">
      <h3>Potential multiplier</h3>
      <label>Your entry price, $ <input id="entry" type="number" inputmode="decimal" min="0" step="any" placeholder="${r.price}" value="${entryFor(r.coin.id) ?? ""}"></label>
      <span class="muted small">Leave empty to use today's price. Saved in this browser only.</span>
      <div id="xresult">${multResult(r)}</div>
      ${wantsCompare(r.coin, r.acc.days, r.price) ? `<div id="sizes">${sizeResult(r)}</div>` : ""}
    </div>
    ${acc ? `
      <div class="signal-banner ${sg.cls}"><b>${sg.icon} ${sg.label}</b>
        <span>${a.signal === "buy" ? "Passes every bear-market buying rule." : a.signal === "watch" ? `Passes the safety rules but not every buying rule yet (${gateKeys.filter((k) => !a.gates[k]).length} missing).` : "Fails at least one safety rule, or scores under 50."}</span></div>
      <div class="cols">
        <div><h3>Reasons to buy (${a.reasons.length})</h3><ul class="rlist">${list(a.reasons, "pro", "✓") || '<li class="muted">None right now.</li>'}</ul></div>
        <div><h3>Risks (${a.risks.length})</h3><ul class="rlist">${list(a.risks, "con", "✕") || '<li class="muted">No major red flags from the indicators.</li>'}</ul></div>
      </div>
      <h3>Buy-zone rules</h3>
      <ul class="gates">${SIGNAL_RULES.map((t, i) => `<li class="${a.gates[gateKeys[i]] ? "pro" : "con"}"><span class="mark">${a.gates[gateKeys[i]] ? "✓" : "✕"}</span>${esc(t)}${i === 0 ? ` <small class="tag">score ${a.score.toFixed(0)}</small>` : ""}</li>`).join("")}</ul>
    ` : `<p class="why">${esc(reasonFor(r))}</p>`}
    <h3>The project</h3>
    <div id="profile" class="profile"></div>
    <h3>Price, last 2 years</h3>
    <div id="chart"></div>
    <div class="checks">
      ${pillars.map((p) => {
        const v = pv[p.key];
        const txt = acc ? p.help : (v >= 60 ? cap(phrase(p.key, "good", r)) : v < 45 ? cap(phrase(p.key, "bad", r)) : "Neither strong nor weak");
        return `<div class="check">
          <div class="check-top"><span>${p.label}</span><b>${v.toFixed(0)}</b></div>
          <span class="meter"><span class="${ratingFor(v).cls}" style="width:${Math.max(3, v)}%"></span></span>
          <div class="check-txt">${txt}</div>
        </div>`;
      }).join("")}
    </div>
    <details class="ind">
      <summary>Show all ${r.sig.length} indicator readings</summary>
      <table class="${acc ? "no-score" : ""}">
        <thead><tr><th>Indicator</th><th>Reading</th><th class="num sc">Trend score</th><th>What it means</th></tr></thead>
        <tbody>${r.sig.map((s) => `<tr><td class="ind-name">${esc(s.name)}</td><td data-label="Reading">${esc(s.value)}</td><td class="num sc" data-label="Trend score">${s.score.toFixed(0)}</td><td class="muted ind-rule">${esc(s.rule)} <i>Unreliable in: ${esc(s.lies.toLowerCase())}</i></td></tr>`).join("")}</tbody>
      </table>
    </details>`;
  $("#entry").oninput = (e) => { setEntry(r.coin.id, e.target.value); $("#xresult").innerHTML = multResult(r); if ($("#sizes")) $("#sizes").innerHTML = sizeResult(r); renderLists(); };
  priceChart($("#chart"), r);
  box.querySelector(".close").onclick = (e) => { e.stopPropagation(); select(state.selected); };
  ensureProfile(r.coin.id);
}

function renderProfile() {
  const el = $("#profile");
  if (!el || !state.selected) return;
  const i = state.info[state.selected];
  if (!i) return;
  if (i.error) {
    el.innerHTML = `<span class="muted">Project links will appear in a minute: CoinGecko's free service is busy.</span>`;
    delete state.info[state.selected]; // allow a retry
    const id = state.selected;
    setTimeout(() => { if (state.selected === id) ensureProfile(id); }, coingeckoPausedFor() + 3000);
    return;
  }
  const link = (href, label, cls = "") => (href ? `<a class="chip ${cls}" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : "");
  const buildTxt = !i.lastPush
    ? `<span class="muted small">No public code on GitHub to track. Not unusual for exchange tokens and memecoins.</span>`
    : buildChip(i.lastPush) + (i.stars ? ` <span class="muted small">· ${i.stars.toLocaleString()} GitHub stars</span>` : "");
  el.innerHTML = `
    ${i.about ? `<p class="about">${esc(i.about)}</p>` : ""}
    ${i.categories.length ? `<p class="muted small">${i.categories.map(esc).join(" · ")}</p>` : ""}
    <div class="chips">
      ${link(i.twitter && `https://x.com/${encodeURIComponent(i.twitter)}`, `𝕏 Follow @${esc(i.twitter || "")}`, "x")}
      ${link(i.website, "Website")}
      ${link(i.telegram && `https://t.me/${encodeURIComponent(i.telegram)}`, "Telegram")}
      ${link(i.reddit, "Reddit")}
      ${link(i.github, "GitHub")}
    </div>
    <div class="build">${buildTxt}</div>`;
}

function renderAdvanced() {
  $("#advanced").hidden = false;
  const g = state.regime;
  const br = g.btcRegime;
  const tile = (label, value, note) => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div><div class="tile-note">${note}</div></div>`;
  $("#tiles").innerHTML = [
    tile("Coins above 200-day average", g.breadth === null ? "—" : `${g.breadth.toFixed(0)}%`, "Under 20% = washout, over 80% = stretched"),
    tile("Bitcoin Mayer multiple", g.btcMayer ? g.btcMayer.toFixed(2) : "—", "Price ÷ 200-day average. Over 2.4 has marked past tops"),
    tile("Bitcoin 50/200-day cross", g.btcGolden === null ? "—" : g.btcGolden ? "Golden" : "Death", "Golden = 50-day above 200-day"),
    tile("Up vs down this week", `${g.adv} / ${g.dec}`, "Coins that rose vs fell over 7 days"),
    tile("Bitcoin weekly choppiness", br?.chop ? br.chop.toFixed(0) : "—", "Over 61.8 = sideways, under 38.2 = trending"),
  ].join("");
}

function renderWeights() {
  $("#weights").innerHTML =
    PILLARS.map((p) => `<label><span>${p.label}</span><input type="range" min="0" max="50" step="5" value="${state.weights[p.key]}" data-k="${p.key}"><output>${state.weights[p.key]}</output></label>`).join("") +
    `<button id="resetW" class="btn small">Reset</button>`;
  $("#weights").querySelectorAll("input").forEach((inp) => {
    inp.oninput = () => {
      state.weights[inp.dataset.k] = +inp.value;
      inp.nextElementSibling.textContent = inp.value;
      localStorage.setItem("cx-weights", JSON.stringify(state.weights));
      renderPicks(); renderList(); renderDetail();
    };
  });
  $("#resetW").onclick = () => {
    state.weights = defaultWeights();
    localStorage.removeItem("cx-weights");
    renderWeights(); renderPicks(); renderList(); renderDetail();
  };
}

const timeAgo = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

function renderAlerts() {
  const box = $("#alerts");
  const c = state.changes;
  // show changes from the last 3 days that haven't been dismissed (latest event per coin)
  const dismissedAt = +(localStorage.getItem("cx-alerts-dismissed") || 0);
  const cutoff = Math.max(dismissedAt, Date.now() - 3 * 86_400_000);
  const latest = new Map();
  for (const e of alertLog()) if (e.t > cutoff && !latest.has(e.id)) latest.set(e.id, e);
  const evs = [...latest.values()];
  const entered = evs.filter((e) => e.type === "enter"), left = evs.filter((e) => e.type === "leave");
  const chip = (e) => `<button class="chip" data-id="${esc(e.id)}"><img src="${esc(e.image || "")}" alt="">${esc(e.name)} <span class="muted small">${timeAgo(e.t)}</span></button>`;

  if (entered.length || left.length) {
    box.hidden = false;
    box.className = "card alerts" + (entered.length ? " good" : "");
    box.innerHTML = `<div class="alerts-head"><b>🔔 Buy-zone changes</b><button class="close sm" data-dismiss aria-label="Dismiss">×</button></div>
      ${entered.length ? `<div class="alert-row"><span class="ev-up">▲ Entered the buy zone</span><span class="chips">${entered.map(chip).join("")}</span></div>` : ""}
      ${left.length ? `<div class="alert-row"><span class="ev-down">▼ Left the buy zone</span><span class="chips">${left.map(chip).join("")}</span></div>` : ""}`;
  } else if (c?.first && !dismissedAt) {
    box.hidden = false;
    box.className = "card alerts";
    box.innerHTML = `<div class="alerts-head"><b>🔔 Buy-zone tracking has started</b><button class="close sm" data-dismiss aria-label="Dismiss">×</button></div>
      <p class="muted">From now on, this box shows coins that enter or leave the buy zone. Turn on alerts at the top to also get a desktop notification.</p>`;
  } else box.hidden = true;
  const dis = box.querySelector("[data-dismiss]");
  if (dis) dis.onclick = (e) => { e.stopPropagation(); localStorage.setItem("cx-alerts-dismissed", String(Date.now())); box.hidden = true; };

  const log = alertLog();
  $("#alert-log").innerHTML = log.length
    ? log.map((e) => `<li><span class="${e.type === "enter" ? "ev-up" : "ev-down"}">${e.type === "enter" ? "▲ Entered" : "▼ Left"}</span> <a href="#" data-id="${esc(e.id)}">${esc(e.name)}</a> at ${fmtPrice(e.price)} <span class="muted small">· ${new Date(e.t).toLocaleString()}</span></li>`).join("")
    : `<li class="muted">No changes yet. The first change will show up after the next check.</li>`;
}

function renderBell() {
  const b = $("#alert-btn");
  if (!alertsSupported()) { b.hidden = true; return; }
  const denied = Notification.permission === "denied";
  b.textContent = alertsOn() ? "🔔 Alerts on" : denied ? "🔕 Alerts blocked in browser settings" : "🔔 Turn on buy-zone alerts";
  b.className = "bell" + (alertsOn() ? " on" : "");
  b.disabled = denied;
}
$("#alert-btn").onclick = async () => {
  if (alertsOn()) disableAlerts();
  else {
    const res = await enableAlerts();
    if (res === "granted") new Notification("Buy-zone alerts are on", { body: "You'll be notified when a coin enters the buy zone, as long as this page is open." });
  }
  renderBell();
};

// ---------------------------------------------------------------- New coins tab

const newCoins = () => (state.wide ? rank(state.wide.results.filter(newer)) : []);
let wideRun = null;
// The tab covers the top 100 whatever size the main list uses
function loadWide() {
  if (state.size >= 100 && state.results.length) { state.wide = { results: state.results, skipped: state.skipped }; return renderNew(); }
  if (wideRun) return;
  let shown = 0;
  wideRun = runScreen(100, (done, total) => {
    if (!state.wide && state.mode === "new" && (done - shown >= 5 || done === total)) { shown = done; renderNew(`Checking the top 100 coins… ${done} of ${total}`); }
  })
    .then(({ results, skipped }) => { state.wide = { results, skipped }; if (state.mode === "new") render(); })
    .catch((e) => {
      console.error(e);
      if (state.wide) return; // keep showing the last good list
      const wait = Math.max(coingeckoPausedFor(), 20_000) + 3000;
      renderNew("CoinGecko's free price service is busy. Trying again automatically in about a minute…");
      setTimeout(() => { if (state.mode === "new" && !state.wide) loadWide(); }, wait);
    })
    .finally(() => { wideRun = null; });
}

const pricesFor = (days) => (days < 60 ? `${days} days` : `${Math.floor(days / 30.4)} months`) + " of prices";
function newCard(r, i) {
  const full = fullValue(r.coin), out = full && r.coin.market_cap > 0 ? Math.round((100 * r.coin.market_cap) / full) : null;
  const s = sizesOf(r), list = s?.peers ? compareSizes(r.coin, entryFor(r.coin.id) ?? r.price, s.peers) : [];
  const m = multOf(r);
  return `<div class="pick ${state.selected === r.coin.id ? "sel" : ""}" data-id="${esc(r.coin.id)}" role="button" tabindex="0">
    <span class="rank">${i + 1}</span>
    <img src="${esc(r.coin.image)}" alt="">
    <span class="pick-name">${esc(r.coin.name)}${walletMark(r.coin.id)}<span class="pick-sub muted">${esc(r.coin.symbol.toUpperCase())} · ${fmtPrice(r.price)}</span></span>
    ${badge(r)}
    <span class="pick-body">
      <span class="mtags">${typeTags(r.coin.id)}<span class="mtag">${pricesFor(r.acc.days)}</span>${out !== null && out < 90 ? `<span class="mtag t-warn">${100 - out}% of tokens not released yet</span>` : ""}</span>
      <span class="newx">${m ? `<span><b>${xText(m.x)}</b> back to its record high</span>` : ""}${list.map((p) => `<span><b>${xText(p.x)}</b> at the size of ${esc(p.name)}</span>`).join("")}</span>
      ${s?.kind && !list.length ? `<span class="pick-why">Already one of the biggest of its type.</span>` : ""}
    </span>
  </div>`;
}

function renderNew(busy = "") {
  const box = $("#newcoins");
  if (!state.wide) {
    box.innerHTML = `<h2>New coins</h2><p class="sub"><span class="spinner"></span>${esc(busy || "Checking the top 100 coins…")}</p>`;
    return;
  }
  const all = newCoins(), ids = all.map((r) => r.coin.id);
  if (!ids.some((id) => inGroup(id, state.types.new))) state.types.new = "all";
  const list = sorted(all.filter((r) => inGroup(r.coin.id, state.types.new)));
  const young = state.wide.skipped.filter((s) => s.why === "too new").map((s) => s.skip);
  box.innerHTML = `
    <h2>${all.length ? `${all.length} new coin${all.length > 1 ? "s" : ""} in the top 100` : "No new coins in the top 100 right now"}</h2>
    <p class="sub">Coins with under 2 years of prices. They can't reach the buy zone yet: the app waits for 2 years of prices and a recovery from a crash. Tap one for the details.</p>
    <div class="types">${typeBar("new", ids)}</div>
    ${sortMenu()}${sortNote()}
    <div class="picks">${list.map(newCard).join("")}</div>
    ${young.length ? `<h3>Too new to score</h3>
      <p class="muted small">In the top 100, but with under 4 months of prices, so there's nothing reliable to measure.</p>
      <ul class="young">${young.map((c) => `<li><img src="${esc(c.image)}" alt=""><a href="https://www.coingecko.com/en/coins/${encodeURIComponent(c.id)}" target="_blank" rel="noopener">${esc(c.name)}</a>${walletMark(c.id)} <span class="muted">${esc(c.symbol.toUpperCase())} · ${fmtPrice(c.current_price)}${typeLabel(c.id)}</span></li>`).join("")}</ul>` : ""}
    <p class="fine">The × figures are what-if sums, not predictions. Releasing more tokens can push a price down.</p>`;
}

const MODE_HELP = {
  new: "The youngest coins among the 100 biggest: what type they are, how much of their supply is still to come, and how they compare with bigger coins of the same type.",
  portfolio: "",
  memes: "Solana memecoins that pass every rule in your plan: established community coins that crashed but are still alive, and new coins that survived their launch.",
  accumulate: "Finds established coins that are cheap after a crash and showing signs of a bottom: for buying during a bear market and holding into the next bull run.",
  trend: "Finds coins that are already rising strongly: for once a bull run is under way, to see which coins are leading. In a bear market few coins score well here, which is expected.",
};
function renderMode() {
  document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-selected", b.dataset.mode === state.mode));
  $("#mode-help").textContent = MODE_HELP[state.mode];
  $("#weights-wrap").hidden = state.mode !== "trend";
  // memecoins have their own view; the coin list sections belong to the other two tabs
  document.body.dataset.mode = state.mode; // the Portfolio tab hides everything else (see styles.css)
  showPortfolio(state.mode === "portfolio");
  const memes = state.mode === "memes", fresh = state.mode === "new";
  $("#memes").hidden = !memes;
  $("#newcoins").hidden = !fresh;
  // the coin details open under the list they belong to
  const spot = $(fresh ? "#newcoins" : "#best");
  if (spot.nextElementSibling !== $("#detail")) spot.after($("#detail"));
  if (memes || fresh) for (const id of ["#best", "#all"]) $(id).hidden = true;
  if (memes) {
    $("#detail").hidden = true;
    renderMemes();
  } else {
    closeMemeDetail();
    $("#meme-detail").hidden = true;
  }
}

function renderLists() {
  if (state.mode === "new") return renderNew();
  renderPicks();
  renderList();
}

function render() {
  renderMarket();
  if (state.mode !== "memes") {
    renderDetail();
    renderLists();
  }
  renderAdvanced();
  renderMode();
}

const isPhone = () => matchMedia("(max-width: 560px)").matches;
let scrollBeforeSheet = 0;
function select(id, toggle = true) {
  const wasOpen = !!state.selected;
  state.selected = toggle && state.selected === id ? null : id;
  // phones: details open as a full-screen panel; closing returns to the same spot
  if (isPhone() && state.selected && !wasOpen) scrollBeforeSheet = window.scrollY;
  render();
  document.body.classList.toggle("sheet-open", isPhone() && !!state.selected);
  if (!state.selected) {
    if (isPhone() && wasOpen) window.scrollTo(0, scrollBeforeSheet);
    return;
  }
  if (isPhone()) $("#detail").scrollTop = 0;
  else $("#detail").scrollIntoView({ behavior: "smooth", block: "start" });
}

document.addEventListener("click", (e) => {
  if (e.target.closest("a")) return; // social links open in a new tab
  const m = e.target.closest("button[data-mode]");
  if (m) {
    state.mode = m.dataset.mode;
    localStorage.setItem("cx-mode", state.mode);
    if (state.results.length) { render(); if (["accumulate", "trend"].includes(state.mode)) loadProfiles(); } else renderMode();
    if (state.mode === "new") { renderNew(); loadWide(); }
    return;
  }
  const t = e.target.closest("button[data-type]");
  if (t) {
    state.types[t.dataset.where] = t.dataset.type;
    if (t.dataset.where === "new") renderNew(); else renderList();
    document.querySelector(`button[data-where="${t.dataset.where}"][data-type="${t.dataset.type}"]`)?.focus();
    return;
  }
  const item = e.target.closest("[data-id]");
  if (item) {
    e.preventDefault();
    if (state.mode !== "accumulate" && e.target.closest("#alerts, #alert-log")) { state.mode = "accumulate"; localStorage.setItem("cx-mode", state.mode); }
    select(item.dataset.id);
  }
});
document.addEventListener("change", (e) => {
  if (!e.target.matches?.("[data-sort]")) return;
  const box = e.target.closest("section").id;
  state.sort = e.target.value;
  localStorage.setItem("cx-sort", state.sort);
  if (state.mode === "memes") renderMemes(); else renderLists();
  document.querySelector(`#${box} [data-sort]`)?.focus();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("[data-id]")) select(e.target.dataset.id);
});
$("#acc-pillars").innerHTML = ACC_PILLARS.map((p) => `<li><b>${p.label}</b> (${p.weight}%): ${p.help.toLowerCase()}.</li>`).join("");
$("#acc-rules").innerHTML = SIGNAL_RULES.map((t) => `<li>${esc(t)}</li>`).join("");
$("#size").value = state.size;
$("#size").onchange = (e) => { state.size = +e.target.value; localStorage.setItem("cx-size", state.size); load(); };
$("#search").oninput = (e) => { state.filter = e.target.value; renderList(); };
$("#refresh").onclick = async () => { await refreshPrices(); load(); };

// TradingView's free "Advanced Chart" embed: live price, no account or key needed
function mountLiveChart() {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const script = document.createElement("script");
  script.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
  script.async = true;
  script.textContent = JSON.stringify({
    autosize: true,
    symbol: "COINBASE:BTCUSD",
    interval: "D",
    timezone: "Etc/UTC",
    theme: dark ? "dark" : "light",
    style: "1",
    locale: "en",
    allow_symbol_change: true,
    hide_side_toolbar: true,
    studies: [{ id: "MASimple@tv-basicstudies", inputs: { length: 200 } }],
    support_host: "https://www.tradingview.com",
  });
  $("#tv-chart").appendChild(script);
}

mountLiveChart();
loadKinds(() => { if (state.results.length) render(); });
loadPlaces(() => { if (state.results.length) render(); });
loadMemes(() => { if (state.mode === "memes") renderMemes(); });
loadTrack(() => { renderTrack(); if (state.regime) renderMarket(); });
renderBell();
// re-check every 10 minutes while the page is open: one small price request,
// plus a few candles per coin once a day when the new daily candle closes
setInterval(() => load({ quiet: true }), 10 * 60 * 1000);
// when you come back to a tab that's been in the background, catch up
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && stats.pricesAt && Date.now() - stats.pricesAt > 10 * 60 * 1000) load({ quiet: true });
});

// cache the page's own files so it opens instantly (see sw.js)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
renderMode();
renderWeights();
load();
