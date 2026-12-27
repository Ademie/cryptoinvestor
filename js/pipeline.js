// The full screening run, shared by the web page and the Telegram alert script so
// both apply exactly the same rules.

import { fetchUniverse, fetchGlobal, fetchDaily, pool } from "./data.js";
import { analyseCoin } from "./scoring.js";
import { analyseAccumulation } from "./accumulation.js";
import { historicalVol } from "./indicators.js";

export async function runScreen(size, onProgress = () => {}) {
  const [universe, global] = await Promise.all([fetchUniverse(size), fetchGlobal().catch(() => null)]);
  const btcBars = await fetchDaily("BTC");
  const btc = universe.find((c) => c.symbol.toLowerCase() === "btc");
  const btcDrop = btc?.ath && btc.current_price ? 100 * (1 - btc.current_price / btc.ath) : null;
  let done = 0;
  const analysed = await pool(universe, 6, async (coin) => {
    const bars = await fetchDaily(coin.symbol);
    onProgress(++done, universe.length);
    if (!bars || bars.length < 120) return { skip: coin, why: bars ? "too new" : "not listed on the exchange" };
    // make sure the exchange ticker is the same coin CoinGecko means
    if (Math.abs(bars[bars.length - 1].c / coin.current_price - 1) > 0.15) return { skip: coin, why: "ticker mismatch" };
    // pegged assets (yield stablecoins, tokenised treasuries, gold) barely move: not a growth hold
    if (historicalVol(bars.map((b) => b.c), 365) < 12) return { skip: coin, why: "pegged to a stable asset" };
    const r = analyseCoin(coin, bars, btcBars);
    r.acc = analyseAccumulation(coin, bars, btcDrop);
    // signals use closed daily candles; the price shown is CoinGecko's live price
    r.closePrice = r.price;
    r.price = coin.current_price ?? r.price;
    return r;
  });
  const results = analysed.filter((r) => r && r.coin && !r.skip);
  const skipped = analysed
    .map((r, i) => (r?.skip ? r : r?.error ? { skip: universe[i], why: "request failed" } : null))
    .filter(Boolean);
  return { universe, global, results, skipped };
}
