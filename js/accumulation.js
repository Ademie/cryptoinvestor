// Bear-market accumulation rules: "buy established coins while they're cheap and
// sellers are running out, hold for the next bull run."
//
// Each check returns a plain-English reason (✓) or risk (✕), so the UI can show
// exactly why a coin did or didn't get a Buy zone signal.

import * as I from "./indicators.js";

const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
const lerp = (x, x0, x1, y0 = 0, y1 = 100) =>
  clamp(y0 + ((x - x0) / (x1 - x0)) * (y1 - y0), Math.min(y0, y1), Math.max(y0, y1));
const money = (p) =>
  p >= 1000 ? `$${Math.round(p).toLocaleString()}` : p >= 1 ? `$${p.toFixed(2)}` : `$${p.toPrecision(3)}`;
const monthYear = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", year: "numeric" });

export const ACC_PILLARS = [
  { key: "discount", label: "Discount", weight: 20, help: "How far below its all-time high it trades" },
  { key: "survival", label: "Track record", weight: 30, help: "Size, history, and whether it recovered from past crashes" },
  { key: "cheap", label: "Cheap vs its own history", weight: 20, help: "Below its long-term averages, sellers exhausted" },
  { key: "bottoming", label: "Signs of a bottom", weight: 20, help: "Buyers returning, momentum turning up" },
  { key: "calm", label: "Not in free fall", weight: 10, help: "Isn't crashing right now" },
];

export const SIGNALS = {
  buy: { label: "Buy zone", cls: "good", icon: "▲" },
  watch: { label: "Watch", cls: "warn", icon: "◆" },
  avoid: { label: "Avoid", cls: "bad", icon: "▼" },
};

// The rules, as shown to the user
export const SIGNAL_RULES = [
  "Accumulation score is 65 or higher",
  "In the top 100 by market cap",
  "At least 2 years of trading history",
  "Has survived a crash before: fell 50%+ and later climbed back near or above its old high",
  "Not down more than 95% (those rarely come back)",
  "Not in free fall right now",
  "Bitcoin is at least 40% below its record high (a real bear market)",
];
export const GATE_KEYS = ["score", "rank", "history", "recovery", "notDead", "notKnife", "bear"];
export const BEAR_DROP = 40; // see backtest/README.md: buying outside bear markets did much worse

// btcDrop: how far Bitcoin is below its record high, in % (null = unknown, rule not applied)
export function analyseAccumulation(coin, bars, btcDrop = null) {
  const close = bars.map((b) => b.c), high = bars.map((b) => b.h), low = bars.map((b) => b.l), vol = bars.map((b) => b.v);
  const price = close[close.length - 1];
  const days = bars.length;
  const weekly = I.toWeekly(bars);
  const wc = weekly.map((b) => b.c);
  const reasons = [], risks = [];
  const pro = (text, tag) => reasons.push({ text, tag });
  const con = (text, tag) => risks.push({ text, tag });
  const P = {};

  // ---- 1. Discount from all-time high ----
  const ath = Math.max(coin.ath ?? 0, ...high);
  const dd = (price / ath - 1) * 100;
  P.discount =
    dd > -30 ? lerp(dd, 0, -30, 10, 50) :
    dd > -60 ? lerp(dd, -30, -60, 50, 100) :
    dd > -85 ? 100 :
    dd > -95 ? lerp(dd, -85, -95, 100, 30) : 5;
  const athWhen = coin.ath_date ? ` (${monthYear(coin.ath_date)})` : "";
  if (dd <= -50 && dd > -95) pro(`Down ${Math.abs(dd).toFixed(0)}% from its all-time high of ${money(ath)}${athWhen}: a deep discount.`, "ATH drawdown");
  else if (dd <= -30) pro(`${Math.abs(dd).toFixed(0)}% below its all-time high${athWhen}.`, "ATH drawdown");
  else if (dd > -30) con(`Only ${Math.abs(dd).toFixed(0)}% below its all-time high, so it isn't on sale yet.`, "ATH drawdown");
  if (dd <= -95) con(`Down ${Math.abs(dd).toFixed(0)}% from its high. Coins this far down rarely recover.`, "ATH drawdown");

  // ---- 2. Track record ----
  const rank = coin.market_cap_rank ?? 999;
  const rankS = lerp(Math.log(rank), Math.log(3), Math.log(100), 100, 20);
  const histS = lerp(days, 365, 900, 20, 100);
  const firstBar = bars[0].t;
  const athInWindow = coin.ath_date ? new Date(coin.ath_date).getTime() >= firstBar : true;
  const windowHigh = Math.max(...high);
  const recoveryRatio = windowHigh / ath; // 1 = made its ATH during the data window (the 2024–25 run)
  // Proven recovery: inside the data, a fall of 50%+ from a peak that was later
  // followed by a climb back to within 20% of that peak.
  let peak = close[0], ddFromPeak = 0, provenRecovery = false;
  for (const c of close) {
    if (c > peak) peak = c;
    ddFromPeak = Math.min(ddFromPeak, c / peak - 1);
    if (ddFromPeak <= -0.5 && c >= peak * 0.8) { provenRecovery = true; break; }
    if (c >= peak) ddFromPeak = 0;
  }
  // ATH from before the data window: did the last bull run take it back near that high?
  if (!athInWindow && recoveryRatio >= 0.5) provenRecovery = true;
  // New high in the last bull run, and its all-time low is from before the data starts:
  // it lived through an earlier bear market and still went on to new highs.
  const atlBeforeWindow = coin.atl_date ? new Date(coin.atl_date).getTime() < firstBar : false;
  if (athInWindow && atlBeforeWindow) provenRecovery = true;
  const recovS = provenRecovery ? 100 : athInWindow ? 45 : lerp(recoveryRatio, 0.2, 0.5, 0, 60);
  // biggest rally from a prior low inside the window
  let minSoFar = Infinity, rally = 1;
  for (const c of close) { minSoFar = Math.min(minSoFar, c); rally = Math.max(rally, c / minSoFar); }
  const rallyS = lerp(Math.log(rally), Math.log(1.5), Math.log(5), 20, 100);
  P.survival = 0.3 * rankS + 0.15 * histS + 0.35 * recovS + 0.2 * rallyS;

  if (rank <= 10) pro(`A top-10 coin by market cap (#${rank}): among the most established.`, "Market cap");
  else if (rank <= 30) pro(`Large and established: #${rank} by market cap.`, "Market cap");
  else if (rank > 60) con(`Smaller coin (#${rank} by market cap): bigger swings, higher chance of failing.`, "Market cap");
  if (provenRecovery && athInWindow) pro(`Has crashed 50%+ before and come back to new highs${athWhen ? `, peaking ${athWhen.replace(/[()]/g, "").trim()}` : ""}.`, "Cycle history");
  else if (provenRecovery) pro(`Got back within ${Math.round((1 - recoveryRatio) * 100)}% of its old high in the last bull run.`, "Cycle history");
  else if (athInWindow) con("Hasn't yet shown it can recover from a big crash: its whole history is one rise and fall.", "Cycle history");
  else con(`Never got back near its ${athWhen.replace(/[()]/g, "").trim()} high in the last bull run (peaked ${Math.round((1 - recoveryRatio) * 100)}% below it).`, "Cycle history");
  if (rally >= 3) pro(`Rose ${rally.toFixed(1)}× from a low within the last ${(days / 365).toFixed(1)} years.`, "Past rallies");
  if (days < 730) con(`Only ${Math.round(days / 30)} months of trading history.`, "History");

  // ---- 3. Cheap vs its own history ----
  const s200 = I.last(I.sma(close, 200));
  const mayer = s200 ? price / s200 : null;
  const wRsi = I.last(I.rsi(wc, 14));
  const logs = close.slice(-365).map(Math.log);
  const mu = logs.reduce((a, b) => a + b, 0) / logs.length;
  const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mu) ** 2, 0) / (logs.length - 1));
  const z = sd ? (Math.log(price) - mu) / sd : 0;
  const cheapParts = [];
  if (mayer !== null) {
    cheapParts.push(lerp(mayer, 1.2, 0.6, 15, 100));
    if (mayer < 0.85) pro(`Trading ${Math.round((1 - mayer) * 100)}% below its 200-day average. Historically this has been cheap territory.`, `Mayer multiple ${mayer.toFixed(2)}`);
    else if (mayer > 1.3) con(`${Math.round((mayer - 1) * 100)}% above its 200-day average, so it's already had a run.`, `Mayer multiple ${mayer.toFixed(2)}`);
  }
  if (wRsi !== null) {
    cheapParts.push(lerp(wRsi, 60, 28, 15, 100));
    if (wRsi < 35) pro(`Weekly RSI is ${wRsi.toFixed(0)}: oversold, sellers look exhausted.`, "Weekly RSI");
    else if (wRsi > 65) con(`Weekly RSI is ${wRsi.toFixed(0)}: overbought.`, "Weekly RSI");
  }
  cheapParts.push(lerp(z, 1, -1.5, 15, 100));
  if (z < -1) pro(`Price is near the bottom of its 1-year range (${z.toFixed(1)} standard deviations below average).`, "Z-score");
  P.cheap = cheapParts.reduce((a, b) => a + b, 0) / cheapParts.length;

  // ---- 4. Signs of a bottom ----
  const bot = [];
  const ob = I.obv(close, vol);
  const obSlope = I.normalisedSlope(ob, 60);
  const priceChg60 = days > 60 ? (price / close[close.length - 61] - 1) * 100 : 0;
  if (obSlope !== null) {
    const divergence = obSlope > 0.2 && priceChg60 < 5;
    bot.push(divergence ? 100 : lerp(obSlope, -0.6, 0.6, 0, 80));
    if (divergence) pro("Buyers are quietly accumulating: volume flow (OBV) is rising while price is flat or down.", "OBV divergence");
    else if (obSlope < -0.4) con("Volume flow (OBV) is still falling: sellers in control.", "OBV");
  }
  const cm = I.last(I.cmf(weekly.map((b) => b.h), weekly.map((b) => b.l), wc, weekly.map((b) => b.v), 20));
  if (cm !== null) {
    bot.push(lerp(cm, -0.2, 0.2));
    if (cm > 0.05) pro("More money flowing in than out on the weekly chart.", `Chaikin Money Flow ${cm.toFixed(2)}`);
  }
  const mh = I.macd(wc).hist;
  const h0 = I.last(mh), h1 = I.at(mh, 1);
  if (h0 !== null && h1 !== null) {
    const turning = h0 > h1;
    bot.push(turning ? (h0 > 0 ? 100 : 75) : 20);
    if (turning) pro("Weekly momentum is turning up.", "Weekly MACD histogram rising");
  }
  const s50 = I.last(I.sma(close, 50));
  if (s50) {
    bot.push(price > s50 ? 100 : lerp(price / s50, 0.8, 1, 0, 50));
    if (price > s50) pro("Back above its 50-day average: an early sign the slide has stopped.", "50-day SMA");
  }
  const bw = I.bollinger(wc, 20, 2).bandwidth.filter((x) => x !== null);
  if (bw.length > 30) {
    const now = bw[bw.length - 1];
    const pctile = bw.filter((x) => x < now).length / bw.length;
    bot.push(lerp(pctile, 0.6, 0.1, 30, 100));
    if (pctile < 0.2) pro("Price is coiling in a tight range: the calm that often comes before a big move.", "Bollinger squeeze");
  }
  P.bottoming = bot.length ? bot.reduce((a, b) => a + b, 0) / bot.length : 50;

  // ---- 5. Not in free fall ----
  const dmi = I.adx(high, low, close, 14);
  const ax = I.last(dmi.adx), pdi = I.last(dmi.pdi), mdi = I.last(dmi.mdi);
  const low90 = Math.min(...low.slice(-90));
  const nearLow = price / low90 < 1.05;
  const knife = ax !== null && ax > 30 && mdi > pdi && nearLow;
  const roc30 = I.last(I.roc(close, 30)) ?? 0;
  P.calm = knife ? 0 : lerp(roc30, -35, 0, 20, 100);
  if (knife) con(`Still in free fall: near its 90-day low with a strong downtrend (ADX ${ax.toFixed(0)}). Rules say wait for it to stabilise.`, "ADX / DMI");
  else if (roc30 < -25) con(`Fell ${Math.abs(roc30).toFixed(0)}% in the last 30 days.`, "30-day ROC");

  // ---- Score & signal ----
  let score = 0, w = 0;
  for (const p of ACC_PILLARS) { score += P[p.key] * p.weight; w += p.weight; }
  score /= w;

  if (btcDrop !== null && btcDrop < BEAR_DROP) con(`Bitcoin is only ${Math.max(0, btcDrop).toFixed(0)}% below its record high, so this isn't a bear market. Buying then did much worse in past tests.`, "Market timing");
  const failedRecovery = !provenRecovery;
  const gates = {
    score: score >= 65,
    rank: rank <= 100,
    history: days >= 730,
    recovery: !failedRecovery,
    notDead: dd > -95,
    notKnife: !knife,
    bear: btcDrop === null || btcDrop >= BEAR_DROP,
  };
  // a short history or no proven recovery caps a coin at Watch; the rest are hard fails
  const hardFail = !gates.rank || !gates.notDead || (!athInWindow && recoveryRatio < 0.3) || days < 365;
  const signal = Object.values(gates).every(Boolean) ? "buy" : !hardFail && score >= 50 ? "watch" : "avoid";

  return { score, signal, pillars: P, reasons, risks, gates, dd, mayer, wRsi, rank, days };
}
