// Bull-run exit signal: 11 published market-top indicators and a two-step alert.
//
//   Step 1, early warning: 2 or more indicators are hot while Bitcoin is within 15% of
//     its record high.
//   Step 2, uptrend broken: after a warning, Bitcoin closes under
//     its 200-day average 5 days in a row.
//
// Thresholds are the commonly published ones, not fitted here.
// The number needed for a warning (2) was picked after looking at past tops. See backtest/README.md.

export const NEAR_HIGH = 0.15, WARN_AT = 2, ARM_AT = 2, BREAK_DAYS = 5;

export const INDICATORS = [
  { key: "breadth", name: "Coins in uptrends", at: 80, unit: "%" },
  { key: "alt", name: "Altcoins beating Bitcoin (90 days)", at: 75, unit: "%" },
  { key: "fng", name: "Fear & Greed index", at: 90, unit: "" },
  { key: "mayer", name: "Mayer multiple", at: 2.4, unit: "x" },
  { key: "mvrv", name: "MVRV (price vs what holders paid)", at: 3.5, unit: "x" },
  { key: "z", name: "MVRV Z-score", at: 5, unit: "" },
  { key: "puell", name: "Puell multiple (miner income)", at: 2.2, unit: "x" },
  { key: "ahr", name: "Ahr999 index", at: 4, unit: "" },
  { key: "pi", name: "Pi Cycle top", at: 1, unit: "" },
  { key: "ma2", name: "2-year average, five times over", at: 1, unit: "" },
  { key: "ma4", name: "Price vs 4-year average", at: 3.5, unit: "x" },
];

export async function fetchBtcHistory(getJSON) {
  const base = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD,CapMVRVCur,CapMrktCurUSD,IssTotUSD&frequency=1d&page_size=10000&start_time=2010-07-18";
  const rows = (await getJSON(base)).data;
  return rows.map((x) => ({ d: x.time.slice(0, 10), p: +x.PriceUSD, mvrv: +x.CapMVRVCur, cap: +x.CapMrktCurUSD, iss: +x.IssTotUSD })).filter((x) => x.p > 0 && x.mvrv > 0 && x.cap > 0);
}

// Bitcoin-only indicators for every day (breadth, alt and fng are added by the caller)
export function btcIndicators(h) {
  const cs = [0], ci = [0], cl = [0];
  for (const x of h) { cs.push(cs.at(-1) + x.p); ci.push(ci.at(-1) + (x.iss || 0)); cl.push(cl.at(-1) + Math.log(x.p)); }
  const avg = (c, i, n) => (i + 1 >= n ? (c[i + 1] - c[i + 1 - n]) / n : null);
  let n = 0, mean = 0, m2 = 0, high = 0;
  return h.map((x, i) => {
    n++; const dl = x.cap - mean; mean += dl / n; m2 += dl * (x.cap - mean);
    high = Math.max(high, x.p);
    const s200 = avg(cs, i, 200), s111 = avg(cs, i, 111), s350 = avg(cs, i, 350), s730 = avg(cs, i, 730), s1460 = avg(cs, i, 1460), i365 = avg(ci, i, 365);
    const age = (Date.parse(x.d) - Date.UTC(2009, 0, 3)) / 864e5;
    const fair = 10 ** (5.84 * Math.log10(age) - 17.01);
    return {
      d: x.d, p: x.p, high,
      mayer: s200 && x.p / s200, mvrv: x.mvrv, z: m2 ? (x.cap - x.cap / x.mvrv) / Math.sqrt(m2 / n) : null,
      puell: i365 && x.iss ? x.iss / i365 : null, ahr: s200 && (x.p / Math.exp(avg(cl, i, 200))) * (x.p / fair),
      pi: s350 && s111 / (2 * s350), ma2: s730 && x.p / (5 * s730), ma4: s1460 && x.p / s1460,
    };
  });
}

export const hotCount = (r) => INDICATORS.filter((k) => r[k.key] != null && r[k.key] >= k.at).length;

// One step of the alert. `under` = did the last BREAK_DAYS daily closes all sit under the 200-day average?
export function step(state, r, under) {
  const s = { armedOn: null, warnedOn: null, brokeOn: null, ...state };
  const near = r.p >= r.high * (1 - NEAR_HIGH), hot = hotCount(r);
  if (near && hot >= ARM_AT) { s.armedOn = r.d; }
  if (near && hot >= WARN_AT && !s.warnedOn) { s.warnedOn = r.d; }
  if (s.armedOn && under) { s.brokeOn = r.d; s.armedOn = null; s.warnedOn = null; }
  return s;
}
