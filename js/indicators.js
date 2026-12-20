// Indicator library — formulas follow the "every trading indicator on one sheet"
// cheat sheet saved at assets/trading-indicators-cheatsheet.webp.
// Every function takes plain arrays (oldest → newest) and returns an array of the
// same length, with null where there is not enough history yet.

const isNum = (x) => x !== null && x !== undefined && Number.isFinite(x);
export const last = (arr) => {
  for (let i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return arr[i];
  return null;
};
export const at = (arr, back) => {
  const i = arr.length - 1 - back;
  return i >= 0 && isNum(arr[i]) ? arr[i] : null;
};

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const stdev = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

// 01 SMA = (1/n) Σ P
export function sma(src, n) {
  const out = new Array(src.length).fill(null);
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    sum += src[i];
    if (i >= n) sum -= src[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// 02 EMA, α = 2/(n+1), seeded with the SMA of the first n values
export function ema(src, n) {
  const out = new Array(src.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  let start = src.findIndex(isNum);
  if (start < 0) return out;
  for (let i = start; i < src.length; i++) {
    if (i < start + n - 1) continue;
    if (prev === null) {
      prev = mean(src.slice(i - n + 1, i + 1));
    } else {
      prev = src[i] * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

// Wilder smoothing (RMA), used by RSI, ATR, ADX
export function wilder(src, n) {
  const out = new Array(src.length).fill(null);
  let prev = null;
  let start = src.findIndex(isNum);
  if (start < 0) return out;
  for (let i = start; i < src.length; i++) {
    if (i < start + n - 1) continue;
    prev = prev === null ? mean(src.slice(i - n + 1, i + 1)) : (prev * (n - 1) + src[i]) / n;
    out[i] = prev;
  }
  return out;
}

// 17 RSI = 100 − 100/(1+RS), RS = avg gain / avg loss (Wilder)
export function rsi(close, n = 14) {
  const gains = [null], losses = [null];
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const ag = wilder(gains.slice(1), n), al = wilder(losses.slice(1), n);
  const out = [null];
  for (let i = 0; i < ag.length; i++) {
    if (ag[i] === null) out.push(null);
    else if (al[i] === 0) out.push(100);
    else out.push(100 - 100 / (1 + ag[i] / al[i]));
  }
  return out;
}

// 09 MACD = EMA12 − EMA26, Signal = EMA9(MACD), Histogram = MACD − Signal
export function macd(close, f = 12, s = 26, sig = 9) {
  const ef = ema(close, f), es = ema(close, s);
  const line = close.map((_, i) => (ef[i] !== null && es[i] !== null ? ef[i] - es[i] : null));
  const signal = ema(line, sig);
  const hist = line.map((m, i) => (m !== null && signal[i] !== null ? m - signal[i] : null));
  return { line, signal, hist };
}

// 27 ATR: TR = max(H−L, |H−Cprev|, |L−Cprev|), ATR = Wilder avg(TR)
export function trueRange(high, low, close) {
  return high.map((h, i) =>
    i === 0 ? h - low[i] : Math.max(h - low[i], Math.abs(h - close[i - 1]), Math.abs(low[i] - close[i - 1]))
  );
}
export function atr(high, low, close, n = 14) {
  return wilder(trueRange(high, low, close), n);
}

// 10 ADX / DMI: DX = 100·|DI+ − DI−|/(DI+ + DI−), ADX = Wilder avg(DX)
export function adx(high, low, close, n = 14) {
  const plusDM = [0], minusDM = [0];
  for (let i = 1; i < high.length; i++) {
    const up = high[i] - high[i - 1], down = low[i - 1] - low[i];
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
  }
  const tr = wilder(trueRange(high, low, close), n);
  const pdm = wilder(plusDM, n), mdm = wilder(minusDM, n);
  const pdi = tr.map((t, i) => (t ? (100 * pdm[i]) / t : null));
  const mdi = tr.map((t, i) => (t ? (100 * mdm[i]) / t : null));
  const dx = pdi.map((p, i) =>
    p === null || mdi[i] === null || p + mdi[i] === 0 ? null : (100 * Math.abs(p - mdi[i])) / (p + mdi[i])
  );
  return { adx: wilder(dx, n), pdi, mdi };
}

// 28–30 Bollinger Bands, %B, Bandwidth
export function bollinger(close, n = 20, k = 2) {
  const mid = sma(close, n);
  const upper = [], lower = [], pctB = [], bandwidth = [];
  for (let i = 0; i < close.length; i++) {
    if (mid[i] === null) {
      upper.push(null); lower.push(null); pctB.push(null); bandwidth.push(null);
      continue;
    }
    const sd = stdev(close.slice(i - n + 1, i + 1));
    const u = mid[i] + k * sd, l = mid[i] - k * sd;
    upper.push(u); lower.push(l);
    pctB.push(u === l ? 0.5 : (close[i] - l) / (u - l));
    bandwidth.push((u - l) / mid[i]);
  }
  return { mid, upper, lower, pctB, bandwidth };
}

// 14 Ichimoku: Tenkan 9, Kijun 26, Span A/B plotted +26 ahead.
// Returns the cloud that sits under *today's* bar (computed from 26 bars ago).
export function ichimoku(high, low, close, t = 9, k = 26, b = 52) {
  const mid = (i, n) => {
    if (i < n - 1) return null;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, high[j]); ll = Math.min(ll, low[j]); }
    return (hh + ll) / 2;
  };
  const tenkan = close.map((_, i) => mid(i, t));
  const kijun = close.map((_, i) => mid(i, k));
  const spanA = close.map((_, i) => {
    const j = i - k;
    return j >= 0 && tenkan[j] !== null && kijun[j] !== null ? (tenkan[j] + kijun[j]) / 2 : null;
  });
  const spanB = close.map((_, i) => (i - k >= 0 ? mid(i - k, b) : null));
  return { tenkan, kijun, spanA, spanB };
}

// 22 ROC = 100 (C − C[n]) / C[n]
export function roc(close, n) {
  return close.map((c, i) => (i >= n ? (100 * (c - close[i - n])) / close[i - n] : null));
}

// 35 OBV
export function obv(close, volume) {
  const out = [0];
  for (let i = 1; i < close.length; i++) {
    const dir = close[i] > close[i - 1] ? 1 : close[i] < close[i - 1] ? -1 : 0;
    out.push(out[i - 1] + dir * volume[i]);
  }
  return out;
}

// 38 Chaikin Money Flow = Σ MFV / Σ V, MFV = V·((C−L) − (H−C))/(H−L)
export function cmf(high, low, close, volume, n = 20) {
  const mfv = close.map((c, i) => {
    const r = high[i] - low[i];
    return r === 0 ? 0 : (volume[i] * ((c - low[i]) - (high[i] - c))) / r;
  });
  return close.map((_, i) => {
    if (i < n - 1) return null;
    let a = 0, v = 0;
    for (let j = i - n + 1; j <= i; j++) { a += mfv[j]; v += volume[j]; }
    return v === 0 ? 0 : a / v;
  });
}

// 34 Choppiness = 100·log10(ΣTR / (HH − LL)) / log10(n)
export function choppiness(high, low, close, n = 14) {
  const tr = trueRange(high, low, close);
  return close.map((_, i) => {
    if (i < n) return null;
    let s = 0, hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { s += tr[j]; hh = Math.max(hh, high[j]); ll = Math.min(ll, low[j]); }
    return hh === ll ? null : (100 * Math.log10(s / (hh - ll))) / Math.log10(n);
  });
}

// 52 Efficiency ratio = |C − C[n]| / Σ|ΔC|
export function efficiencyRatio(close, n = 10) {
  return close.map((c, i) => {
    if (i < n) return null;
    let path = 0;
    for (let j = i - n + 1; j <= i; j++) path += Math.abs(close[j] - close[j - 1]);
    return path === 0 ? 0 : Math.abs(c - close[i - n]) / path;
  });
}

// Log returns
export function logReturns(close) {
  const r = [];
  for (let i = 1; i < close.length; i++) r.push(Math.log(close[i] / close[i - 1]));
  return r;
}

// 15 Regression slope over the last n points of log price → annualised % trend
export function regressionTrend(close, n = 90) {
  if (close.length < n) return null;
  const y = close.slice(-n).map(Math.log);
  const xm = (n - 1) / 2, ym = mean(y);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - xm) * (y[i] - ym); den += (i - xm) ** 2; }
  const slope = num / den; // log-return per day
  return (Math.exp(slope * 365) - 1) * 100;
}

// Normalised slope of any series (e.g. OBV) over n bars, as fraction of its range
export function normalisedSlope(series, n = 90) {
  const y = series.slice(-n);
  if (y.length < n) return null;
  const xm = (n - 1) / 2, ym = mean(y);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - xm) * (y[i] - ym); den += (i - xm) ** 2; }
  const range = Math.max(...y) - Math.min(...y);
  return range === 0 ? 0 : ((num / den) * n) / range; // ~ −1..1
}

// 33 Historical volatility = stdev(ln returns) · √365 (crypto trades every day)
export function historicalVol(close, n = 365) {
  const r = logReturns(close).slice(-n);
  return r.length < 20 ? null : stdev(r) * Math.sqrt(365) * 100;
}

// 54 Rolling Sharpe = mean(r)/σ(r) · √365 (risk-free rate ≈ 0)
export function sharpe(close, n = 365) {
  const r = logReturns(close).slice(-n);
  if (r.length < 60) return null;
  const s = stdev(r);
  return s === 0 ? 0 : (mean(r) / s) * Math.sqrt(365);
}

// 53 Rolling beta = Cov(r, rm) / Var(rm) — computed on dates both series share
export function beta(seriesA, seriesM, n = 90) {
  const mapM = new Map(seriesM.map((b) => [b.t, b.c]));
  const pairs = [];
  for (let i = 1; i < seriesA.length; i++) {
    const m0 = mapM.get(seriesA[i - 1].t), m1 = mapM.get(seriesA[i].t);
    if (m0 && m1) pairs.push([Math.log(seriesA[i].c / seriesA[i - 1].c), Math.log(m1 / m0)]);
  }
  const p = pairs.slice(-n);
  if (p.length < 30) return null;
  const ma = mean(p.map((x) => x[0])), mm = mean(p.map((x) => x[1]));
  let cov = 0, vm = 0;
  for (const [a, m] of p) { cov += (a - ma) * (m - mm); vm += (m - mm) ** 2; }
  return vm === 0 ? null : cov / vm;
}

// 50 Hurst exponent via rescaled range (R/S) on log returns
export function hurst(close, maxN = 365) {
  const r = logReturns(close).slice(-maxN);
  if (r.length < 100) return null;
  const sizes = [8, 16, 32, 64, 128].filter((s) => s <= r.length / 2);
  const xs = [], ys = [];
  for (const s of sizes) {
    const rs = [];
    for (let start = 0; start + s <= r.length; start += s) {
      const chunk = r.slice(start, start + s);
      const m = mean(chunk);
      let cum = 0, mx = -Infinity, mn = Infinity;
      for (const x of chunk) { cum += x - m; mx = Math.max(mx, cum); mn = Math.min(mn, cum); }
      const sd = stdev(chunk);
      if (sd > 0) rs.push((mx - mn) / sd);
    }
    if (rs.length) { xs.push(Math.log(s)); ys.push(Math.log(mean(rs))); }
  }
  if (xs.length < 3) return null;
  const xm = mean(xs), ym = mean(ys);
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - xm) * (ys[i] - ym); den += (xs[i] - xm) ** 2; }
  return num / den;
}

// 51 Autocorrelation of returns at lag 1
export function autocorr(close, n = 365) {
  const r = logReturns(close).slice(-n);
  if (r.length < 60) return null;
  const a = r.slice(1), b = r.slice(0, -1);
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}

// Max drawdown over the last n bars (negative %)
export function maxDrawdown(close, n = 365) {
  const c = close.slice(-n);
  let peak = c[0], mdd = 0;
  for (const x of c) { peak = Math.max(peak, x); mdd = Math.min(mdd, x / peak - 1); }
  return mdd * 100;
}

// Resample daily bars into weekly bars, anchored on the most recent bar
export function toWeekly(bars) {
  const out = [];
  for (let end = bars.length; end - 7 >= 0; end -= 7) {
    const w = bars.slice(end - 7, end);
    out.unshift({
      t: w[0].t,
      o: w[0].o,
      h: Math.max(...w.map((b) => b.h)),
      l: Math.min(...w.map((b) => b.l)),
      c: w[w.length - 1].c,
      v: w.reduce((s, b) => s + b.v, 0),
    });
  }
  return out;
}
