// Turns raw indicators into a long-term "setup score" per coin.
// Follows the sheet's advice: "pick your combo — one from each family, never three
// from the same family" and "the quant upgrade — ask the market's state first".
//
// Five pillars, each 0–100:
//   Trend       (sheet family 1 + 2)   is there a durable uptrend?
//   Momentum    (family 3)             is it gaining, and against BTC?
//   Entry value (family 4 + 6)         is it stretched or still reasonable to accumulate?
//   Money flow  (family 5)             is volume backing the move?
//   Quality     (family 7)             risk-adjusted return, volatility, drawdown, size, history

import * as I from "./indicators.js";

const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
const lerp = (x, x0, x1, y0 = 0, y1 = 100) => clamp(y0 + ((x - x0) / (x1 - x0)) * (y1 - y0), Math.min(y0, y1), Math.max(y0, y1));
const fmt = (x, d = 2) => (x === null || !Number.isFinite(x) ? "—" : x.toFixed(d));
const pct = (x, d = 1) => (x === null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(d)}%`);

export const PILLARS = [
  { key: "trend", label: "Trend", weight: 30 },
  { key: "momentum", label: "Momentum", weight: 20 },
  { key: "value", label: "Price stretch", weight: 15 },
  { key: "flow", label: "Buying volume", weight: 15 },
  { key: "quality", label: "Stability", weight: 20 },
];

export const RATINGS = [
  { min: 70, label: "Strong", cls: "good" },
  { min: 55, label: "Good", cls: "ok" },
  { min: 40, label: "Mixed", cls: "warn" },
  { min: 0, label: "Weak", cls: "bad" },
];
export const ratingFor = (s) => RATINGS.find((r) => s >= r.min);

export function analyseCoin(coin, bars, btcBars) {
  const close = bars.map((b) => b.c), high = bars.map((b) => b.h), low = bars.map((b) => b.l), vol = bars.map((b) => b.v);
  const price = close[close.length - 1];
  const days = bars.length;
  const sig = []; // indicator rows
  const add = (pillar, row) => sig.push({ pillar, ...row });

  // ---------- TREND ----------
  const sma50 = I.sma(close, 50), sma200 = I.sma(close, 200);
  const s50 = I.last(sma50), s200 = I.last(sma200);
  if (s200) {
    const r = price / s200;
    add("trend", {
      id: "01", name: "Price vs 200-day SMA", value: `${pct((r - 1) * 100)}`,
      score: r >= 1 ? lerp(r, 1, 1.15, 75, 100) : lerp(r, 0.8, 1, 0, 40),
      rule: "Price above SMA = uptrend.", lies: "Choppy ranges (whipsaws).",
    });
    add("trend", {
      id: "01", name: "50/200 SMA cross", value: s50 > s200 ? "Golden cross (50 > 200)" : "Death cross (50 < 200)",
      score: s50 > s200 ? 100 : 0, rule: "50/200 cross = trend change.", lies: "Choppy ranges; very late.",
    });
    const s200ago = I.at(sma200, 30);
    if (s200ago) {
      const slope = (s200 / s200ago - 1) * 100;
      add("trend", {
        id: "15", name: "200-day SMA slope (30d)", value: pct(slope),
        score: lerp(slope, -6, 6), rule: "Slope positive and rising = uptrend.", lies: "Spikes and gaps.",
      });
    }
  } else {
    add("trend", { id: "01", name: "Price vs 200-day SMA", value: "Not enough history", score: 30, rule: "Needs 200 days of data.", lies: "—" });
  }
  const dmi = I.adx(high, low, close, 14);
  const ax = I.last(dmi.adx), pdi = I.last(dmi.pdi), mdi = I.last(dmi.mdi);
  if (ax !== null) {
    const strength = Math.min(ax, 40) / 40;
    add("trend", {
      id: "10", name: "ADX / DMI (14)", value: `ADX ${fmt(ax, 0)} · DI+ ${fmt(pdi, 0)} / DI− ${fmt(mdi, 0)}`,
      score: pdi > mdi ? 50 + strength * 50 : 50 - strength * 50,
      rule: "ADX > 25 = trending. DI+ > DI− = up.", lies: "Turning points (lags).",
    });
  }
  const ich = I.ichimoku(high, low, close);
  const sa = I.last(ich.spanA), sb = I.last(ich.spanB);
  if (sa !== null && sb !== null) {
    const top = Math.max(sa, sb), bot = Math.min(sa, sb);
    const pos = price > top ? "Above cloud" : price < bot ? "Below cloud" : "Inside cloud";
    const tk = I.last(ich.tenkan) > I.last(ich.kijun);
    add("trend", {
      id: "14", name: "Ichimoku (9, 26, 52)", value: `${pos}${tk ? " · Tenkan > Kijun" : ""}`,
      score: (pos === "Above cloud" ? 75 : pos === "Inside cloud" ? 40 : 0) + (tk ? 25 : 0),
      rule: "Price above cloud and Tenkan > Kijun = bullish.", lies: "Ranges, very short timeframes.",
    });
  }
  const reg = I.regressionTrend(close, 90);
  if (reg !== null) {
    add("trend", {
      id: "15", name: "Regression slope (90d, annualised)", value: pct(reg, 0),
      score: lerp(reg, -80, 150), rule: "Slope > 0 and rising = uptrend.", lies: "Spikes and gaps.",
    });
  }

  // ---------- MOMENTUM ----------
  const weekly = I.toWeekly(bars);
  const wRsi = I.last(I.rsi(weekly.map((b) => b.c), 14));
  if (wRsi !== null) {
    // Sweet spot for accumulation in a bull trend: 50–65. >75 = stretched.
    const s = wRsi < 50 ? lerp(wRsi, 30, 50, 10, 75) : wRsi <= 65 ? 100 : lerp(wRsi, 65, 85, 100, 20);
    add("momentum", {
      id: "17", name: "Weekly RSI (14)", value: fmt(wRsi, 0),
      score: s, rule: "Below 30 oversold, above 70 overbought.", lies: "Strong trends (stays overbought).",
    });
  }
  const m = I.macd(weekly.map((b) => b.c));
  const ml = I.last(m.line), mh = I.last(m.hist);
  if (ml !== null && mh !== null) {
    add("momentum", {
      id: "09", name: "Weekly MACD (12, 26, 9)", value: `${ml > 0 ? "Above" : "Below"} zero · histogram ${mh > 0 ? "rising" : "falling"}`,
      score: (ml > 0 ? 50 : 0) + (mh > 0 ? 50 : 0), rule: "MACD crosses Signal. Zero-line cross confirms.", lies: "Flat ranges (late, choppy).",
    });
  }
  const roc180 = I.last(I.roc(close, 180));
  if (roc180 !== null) {
    add("momentum", {
      id: "22", name: "ROC (180 days)", value: pct(roc180, 0),
      score: lerp(roc180, -60, 120), rule: "Zero-line cross. Rank assets by ROC for momentum.", lies: "Ranges.",
    });
  }
  let relStrength = null;
  if (btcBars && coin.symbol.toLowerCase() !== "btc") {
    const btcRoc = I.last(I.roc(btcBars.map((b) => b.c), 90));
    const own = I.last(I.roc(close, 90));
    if (btcRoc !== null && own !== null) {
      relStrength = ((1 + own / 100) / (1 + btcRoc / 100) - 1) * 100;
      add("momentum", {
        id: "22", name: "Relative strength vs BTC (90d)", value: pct(relStrength, 0),
        score: lerp(relStrength, -50, 50), rule: "Rank assets by ROC — outperforming BTC = leadership.", lies: "Ranges.",
      });
    }
  }

  // ---------- ENTRY VALUE ----------
  if (s200) {
    const mayer = price / s200;
    // 0.8–1.3 historically the best accumulation band; > 2.4 = euphoric.
    const s = mayer < 0.8 ? 60 : mayer <= 1.3 ? 100 : lerp(mayer, 1.3, 2.4, 100, 0);
    add("value", {
      id: "49", name: "Mayer multiple (price / 200d SMA)", value: fmt(mayer, 2),
      score: s, rule: "Z-score style stretch: > 2.4 historically overheated, 0.8–1.3 = accumulation zone.", lies: "Regime shifts.",
    });
  }
  const hi = Math.max(...high), dd = (price / hi - 1) * 100;
  add("value", {
    id: "32", name: `Distance from ${Math.round(days / 365 * 10) / 10}y high (Donchian)`, value: pct(dd, 0),
    score: dd > -15 ? lerp(dd, 0, -15, 55, 80) : dd > -70 ? 90 : lerp(dd, -70, -95, 90, 10),
    rule: "Deep discounts with a turning trend = upside room; -90%+ often means a dead project.", lies: "Ranges (false breakouts).",
  });
  const bb = I.bollinger(weekly.map((b) => b.c), 20, 2);
  const pb = I.last(bb.pctB);
  if (pb !== null) {
    add("value", {
      id: "29", name: "Weekly %B (20, 2)", value: fmt(pb, 2),
      score: pb > 1 ? 20 : pb < 0 ? 60 : lerp(Math.abs(pb - 0.6), 0, 0.6, 100, 40),
      rule: "Above 1 = outside upper band (stretched).", lies: "Trends.",
    });
  }
  const dRsi = I.last(I.rsi(close, 14));
  if (dRsi !== null) {
    add("value", {
      id: "17", name: "Daily RSI (14)", value: fmt(dRsi, 0),
      score: dRsi > 75 ? lerp(dRsi, 75, 90, 40, 0) : dRsi < 30 ? 70 : 85,
      rule: "Above 70 overbought — wait for a pullback before adding.", lies: "Strong trends.",
    });
  }

  // ---------- MONEY FLOW ----------
  const ob = I.obv(close, vol);
  const obSlope = I.normalisedSlope(ob, 90);
  if (obSlope !== null) {
    add("flow", {
      id: "35", name: "OBV trend (90d)", value: obSlope > 0.15 ? "Accumulation" : obSlope < -0.15 ? "Distribution" : "Flat",
      score: lerp(obSlope, -0.8, 0.8), rule: "OBV diverging from price = warning.", lies: "Markets with bad volume data.",
    });
  }
  const cm = I.last(I.cmf(weekly.map((b) => b.h), weekly.map((b) => b.l), weekly.map((b) => b.c), weekly.map((b) => b.v), 20));
  if (cm !== null) {
    add("flow", {
      id: "38", name: "Chaikin Money Flow (weekly, 20)", value: fmt(cm, 2),
      score: lerp(cm, -0.25, 0.25), rule: "Above 0 = buying pressure.", lies: "Thin volume.",
    });
  }
  if (days >= 210) {
    const v30 = vol.slice(-30).reduce((a, b) => a + b, 0) / 30;
    const v180 = vol.slice(-210, -30).reduce((a, b) => a + b, 0) / 180;
    const rv = v30 / v180;
    add("flow", {
      id: "42", name: "Relative volume (30d vs prior 180d)", value: `${fmt(rv, 2)}×`,
      score: lerp(rv, 0.5, 1.6), rule: "Above 2 = something is happening.", lies: "Holiday sessions.",
    });
  }

  // ---------- QUALITY & RISK ----------
  const sh = I.sharpe(close, 365);
  if (sh !== null) {
    add("quality", {
      id: "54", name: "Rolling Sharpe (365d)", value: fmt(sh, 2),
      score: lerp(sh, -1, 2), rule: "Falling Sharpe = edge fading.", lies: "Short windows (noisy).",
    });
  }
  const hv = I.historicalVol(close, 365);
  if (hv !== null) {
    add("quality", {
      id: "33", name: "Historical volatility (annualised)", value: `${fmt(hv, 0)}%`,
      score: lerp(hv, 140, 40), rule: "Scale size so risk stays constant.", lies: "Predicting shocks.",
    });
  }
  const mdd = I.maxDrawdown(close, 365);
  add("quality", {
    id: "—", name: "Max drawdown (1y)", value: pct(mdd, 0),
    score: lerp(mdd, -90, -30), rule: "How much pain holding through the last year cost.", lies: "Past drawdown ≠ future drawdown.",
  });
  const rank = coin.market_cap_rank ?? 200;
  add("quality", {
    id: "—", name: "Market-cap rank", value: `#${rank}`,
    score: lerp(Math.log(rank), Math.log(1), Math.log(150), 100, 10), rule: "Larger, more liquid networks survive cycles more often.", lies: "Size isn't upside.",
  });
  add("quality", {
    id: "—", name: "Price history on exchange", value: `${days} days`,
    score: lerp(days, 365, 900, 20, 100), rule: "Indicators need cycles of data to mean anything.", lies: "—",
  });
  let b = null;
  if (btcBars && coin.symbol.toLowerCase() !== "btc") {
    b = I.beta(bars, btcBars, 180);
    if (b !== null) {
      add("quality", {
        id: "53", name: "Beta to BTC (180d)", value: fmt(b, 2),
        score: lerp(Math.abs(b - 1.2), 0, 1.5, 70, 30), rule: "β > 1 = amplifies BTC moves both ways.", lies: "Unstable correlations.",
        info: true,
      });
    }
  }

  // ---------- REGIME (informational — sheet: "ask the market's state first") ----------
  const h = I.hurst(close, 365);
  const er = I.last(I.efficiencyRatio(weekly.map((b) => b.c), 10));
  const chop = I.last(I.choppiness(weekly.map((x) => x.h), weekly.map((x) => x.l), weekly.map((x) => x.c), 14));
  const atrPct = (I.last(I.atr(high, low, close, 14)) / price) * 100;
  const ac = I.autocorr(close, 365);
  const regime = {
    hurst: h, er, chop, atrPct, autocorr: ac, beta: b,
    label: chop !== null ? (chop > 61.8 ? "Choppy / ranging" : chop < 38.2 ? "Trending" : "Mixed") : "—",
  };

  // ---------- Pillars ----------
  const pillars = {};
  for (const p of PILLARS) {
    const rows = sig.filter((s) => s.pillar === p.key && !s.info);
    pillars[p.key] = rows.length ? rows.reduce((a, r) => a + r.score, 0) / rows.length : 50;
  }
  return { coin, bars, price, sig, pillars, regime, relStrength, sma50, sma200, aboveSma200: s200 ? price > s200 : null };
}

export function composite(pillars, weights) {
  let tot = 0, w = 0;
  for (const p of PILLARS) {
    tot += pillars[p.key] * weights[p.key];
    w += weights[p.key];
  }
  return w ? tot / w : 0;
}

// Market regime across the whole tracked universe (sheet family 8: market breadth)
export function marketRegime(results, btc, global, universe) {
  const withTrend = results.filter((r) => r.aboveSma200 !== null);
  const above = withTrend.filter((r) => r.aboveSma200).length;
  const breadth = withTrend.length ? (above / withTrend.length) * 100 : null;
  const adv = universe.filter((c) => (c.price_change_percentage_7d_in_currency ?? 0) > 0).length;
  const dec = universe.length - adv;
  const btcClose = btc ? btc.bars.map((b) => b.c) : [];
  const btcMayer = btc && I.last(btc.sma200) ? btc.price / I.last(btc.sma200) : null;
  const btcGolden = btc ? I.last(btc.sma50) > I.last(btc.sma200) : null;
  const btcDom = global?.market_cap_percentage?.btc ?? null;

  let phase, tone;
  if (btc?.aboveSma200 && btcGolden && breadth >= 50) {
    phase = breadth > 80 ? "Bull market — breadth stretched" : "Bull market — healthy breadth";
    tone = breadth > 80 ? "warn" : "good";
  } else if (btc?.aboveSma200) {
    phase = "Early / narrow uptrend — BTC leading";
    tone = "ok";
  } else if (breadth !== null && breadth < 20) {
    phase = "Washout — most coins below 200-day";
    tone = "bad";
  } else {
    phase = "Downtrend / transition — BTC below 200-day";
    tone = "bad";
  }
  return { breadth, above, total: withTrend.length, adv, dec, btcMayer, btcGolden, btcDom, phase, tone, btcRegime: btc?.regime, btcClose };
}
