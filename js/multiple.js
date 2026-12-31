// Potential multiplier: what you'd make if a coin went back to its record high,
// measured from your own entry price (or today's price until you set one).
// Shown with how often coins that far below their high really got back.

// From backtest/5-multiples.mjs: 2,446 monthly checks of top-50 coins, Jan 2020 to
// Dec 2024. reached = % that closed at or above the old high within 2 years;
// typical = the middle coin's best close in those 2 years, as a multiple of the entry.
export const HISTORY = [
  { from: 1, to: 2, n: 494, reached: 66, typical: 1.8 },
  { from: 2, to: 3, n: 355, reached: 39, typical: 2.0 },
  { from: 3, to: 5, n: 379, reached: 22, typical: 1.7 },
  { from: 5, to: 10, n: 552, reached: 12, typical: 2.6 },
  { from: 10, to: 20, n: 372, reached: 6, typical: 3.8 },
  { from: 20, to: Infinity, n: 293, reached: 0, typical: 2.6 },
];

// null when the record high or a usable entry price is missing
export function multiple(coin, price, entry = null) {
  const from = entry > 0 ? entry : price;
  if (!(coin.ath > 0) || !(from > 0)) return null;
  const x = coin.ath / from;
  return { x, from, own: entry > 0, peak: coin.ath, date: coin.ath_date ?? null, past: HISTORY.find((h) => x >= h.from && x < h.to) ?? null };
}

export const xText = (x) => (x >= 100 ? Math.round(x).toLocaleString("en-US") : x >= 10 ? x.toFixed(0) : x.toFixed(1)) + "×";

// Highest first; coins without a figure go last, and ties keep their order
export const byHighest = (list, value) =>
  list.map((r) => [r, value(r) ?? -1]).sort((a, b) => b[1] - a[1]).map(([r]) => r);

// your entry prices, kept in this browser only
const KEY = "cx-entries";
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export const entryFor = (id) => read()[id] ?? null;
export function setEntry(id, value) {
  const all = read(), v = Number(value);
  if (v > 0 && Number.isFinite(v)) all[id] = v; else delete all[id];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private mode: not saved */ }
}
