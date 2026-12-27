// Bull-run exit signal and track record, both worked out on GitHub every 6 hours
// (scanner/market.mjs) and published as market.json and track.json.

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (x) => `${x > 0 ? "+" : ""}${Math.abs(x) >= 10 ? Math.round(x) : x.toFixed(1)}%`;
const day = (d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
let market = null, track = null, done = false, open = false;

export async function loadTrack(onChange) {
  const get = (f) => fetch(f, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  [market, track] = await Promise.all([get("market.json"), get("track.json")]);
  done = true;
  onChange();
}

export function exitRow() {
  if (!market) return done ? `<div class="exit"><span class="exit-dot off"></span><span><b>Bull-run exit signal: unavailable</b><span class="muted">It updates every 6 hours; check back later.</span></span></div>` : "";
  const m = market, stale = Date.now() - Date.parse(m.ranAt) > 48 * 3.6e6;
  const title = { calm: "not yet", warning: "early warning", broken: "uptrend broken" }[m.stage];
  const text = {
    calm: `Warns when ${m.warnAt} are hot and Bitcoin is near its record high (it's ${Math.round(m.belowHighPct)}% below).`,
    warning: "Step 1 of 2: the market is running hot. The exit signal comes when the uptrend breaks.",
    broken: `The last bull run's uptrend broke on ${m.brokeOn ? day(m.brokeOn) : "an earlier date"}. No new bull run has run hot since.`,
  }[m.stage];
  const row = (k) => {
    const w = k.value == null ? 0 : Math.max(0, Math.min(100, (100 * k.value) / k.at));
    return `<li class="${k.hot ? "hot" : ""}"><span>${esc(k.name)}</span><span class="xbar"><i style="width:${w}%"></i></span><span class="xv">${k.value == null ? "—" : k.unit === "%" ? Math.round(k.value) : k.value}${k.value == null ? "" : k.unit} / ${k.at}${k.unit}</span></li>`;
  };
  return `<details class="exit-box" ${open ? "open" : ""}><summary class="exit ${m.stage === "warning" ? "hot" : ""}">
      <span class="exit-dot ${stale ? "off" : ""}"></span>
      <span><b>Bull-run exit signal: ${title}</b><span class="muted">${m.hot} of ${m.indicators.length} market-top indicators are hot. ${text}${stale ? ` <b>Out of date: last updated ${day(m.ranAt)}.</b>` : ""}</span><span class="xmore">See all ${m.indicators.length}</span></span>
    </summary>
    <ul class="xlist">${m.indicators.map(row).join("")}</ul>
    <p class="fine">Each bar fills as the indicator nears the level that marked past tops. No signal catches every top. <a href="https://www.coinglass.com/bull-market-peak-signals" target="_blank" rel="noopener">Compare with CoinGlass's 30 indicators</a>.</p>
  </details>`;
}

export function renderTrack() {
  const box = document.querySelector("#track");
  if (!box) return;
  const line = (name, s) => (s?.n ? `<li><b>${name}:</b> ${s.n} signals, average ${pct(s.avg)}. Bitcoin over the same days: ${pct(s.btc)}. ${s.beat} of ${s.n} beat Bitcoin.</li>` : "");
  const early = track && Date.now() - Date.parse(track.started) < 7 * 864e5;
  const rows = track ? [...track.entries].sort((a, b) => 100 * (b.now / b.price) - 100 * (a.now / a.price)) : [];
  box.innerHTML = `
    <h3>Tested on 2020–2026</h3>
    <p>$100 a month, using only what was known at the time:</p>
    <table class="ttable"><tr><th>Rules</th><th>Buy zone coins</th><th>Bitcoin instead</th></tr>
      <tr><td>Buy every month, never sell</td><td>1.05x</td><td>1.74x</td></tr>
      <tr><td>Buy only in bear markets (used now)</td><td>1.54x</td><td>2.69x</td></tr>
      <tr><td>…and sell when the uptrend breaks</td><td>2.66x</td><td>2.53x</td></tr></table>
    <p><b>What this means:</b> when you buy and sell mattered more than which coins you pick. Buy zone coins did not reliably beat simply holding Bitcoin.</p>
    <p class="fine">Covers only two market cycles, and the timing rules were chosen after seeing this history, so expect worse in future. 16% of coin-months had no usable price data. Memecoins weren't tested.</p>
    <h3>Live record</h3>
    ${track && rows.length ? `<p>Every signal since ${day(track.started)}, logged with its price that day.</p>
      ${early ? `<p class="muted">${track.coin.n || 0} buy zone and ${track.meme.n || 0} memecoin signals so far. It only just started, so it's too early to judge.</p>` : `<ul>${line("Buy zone", track.coin)}${line("Memecoins", track.meme)}</ul>`}
      <details class="tl"><summary>See all ${rows.length} signals</summary><table class="ttable"><tr><th>Coin</th><th>Signal</th><th>Since then</th><th>Bitcoin</th></tr>
      ${rows.map((e) => `<tr><td>${esc(e.symbol)}</td><td>${day(e.on)}</td><td class="${e.now >= e.price ? "up" : "down"}">${pct(100 * (e.now / e.price - 1))}</td><td>${pct(100 * (e.btcNow / e.btc - 1))}</td></tr>`).join("")}</table></details>
      <p class="fine">Nothing is removed, including losers. <a href="https://github.com/Ademie/cryptoinvestor/commits/record" target="_blank" rel="noopener">See every dated change</a>.</p>`
    : `<p class="muted">The live record isn't available right now.</p>`}`;
}

// remember whether the indicator list is open, since the market card is redrawn on refresh
document.addEventListener("toggle", (e) => { if (e.target.classList?.contains("exit-box")) open = e.target.open; }, true);

document.addEventListener("click", (e) => {
  if (!e.target.closest("#track-link")) return;
  const box = document.querySelector("#track-box");
  box.open = true;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
});
