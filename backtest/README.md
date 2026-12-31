# Do the buy-zone and exit signals work?

Run `sh backtest/run.sh` to rebuild everything from public data (about 2 minutes).

**Short answer:** when you buy and sell mattered more than which coins the app picks. Buy-zone
coins did not reliably beat simply holding Bitcoin.

$100 a month whenever a buy-zone coin exists, January 2020 to December 2026, 0.3% cost per trade.
Figures are money back per dollar put in, ignoring tax:

| Rules | Buy-zone coins | Bitcoin instead | Average top-50 altcoin |
|---|---|---|---|
| Buy every month, never sell (the app before 27 Dec 2026) | 1.05x | 1.74x | 1.10x |
| Buy only when Bitcoin is 40%+ below its record high | 1.54x | 2.69x | 1.69x |
| ...and sell everything when the uptrend breaks | 2.66x | 2.53x | 3.85x |
| ...or sell half at the warning and the rest at the break | 2.15x | 2.33x | 2.74x |

180 days after a signal, the typical buy-zone coin was down 14%, and 28% of them beat Bitcoin.

## How often do coins get back to their record high?

The app's multiplier is record high ÷ entry price. `5-multiples.mjs` checks every testable top-50
coin on the 1st of each month, January 2020 to December 2024, against its daily closes over the
next 2 years:

| Multiplier to the old high | Checks | Got there within 2 years | Same, from 2022 on | Typical coin's best close |
|---|---|---|---|---|
| 1–2x | 494 | 66% | 56% | 1.8x |
| 2–3x | 355 | 39% | 38% | 2.0x |
| 3–5x | 379 | 22% | 11% | 1.7x |
| 5–10x | 552 | 12% | 2% | 2.6x |
| 10–20x | 372 | 6% | 3% | 3.8x |
| 20x+ | 293 | 0% | 0% | 2.6x |

The best close assumes selling at the exact top. Checks overlap (the same coin a month apart), so
they are far fewer independent cases than the counts suggest.

## Method

- **No hindsight in the picks.** Each month uses the coins that were in the top 50 at the time
  (CoinMarketCap's quarterly snapshots), including ones that later collapsed, and runs the app's
  real rules (`js/accumulation.js`) on prices up to the day before. LUNA and FTT were never in the
  buy zone in any month that could be tested.
- **Exit signal** (`scanner/exit.mjs`). Warning: 2+ of 11 published indicators hot while Bitcoin is
  within 15% of its high. Break: Bitcoin then closes below its 200-day average 5 days in a row.
  Warnings: Nov 2020, Nov 2021, Mar 2024, Nov 2024, Sep 2025. Breaks: May 2021, Jan 2022, Jul 2024,
  Apr 2025, Nov 2025. Altcoins were already 24-56% below their highs at each break.
- **The old exit alert** (80% of coins in uptrends, or Mayer multiple over 2.4) would have fired 17
  times from mid-2019, six of them between February 2020 and January 2021, before the biggest rises.

## Reasons to expect worse in future

- Two market cycles is very little evidence.
- The 40% rule, the two-step exit and the "2 indicators" setting were chosen after seeing this
  history. The 40% rule helped in both 2020-22 and 2023-26, and nearby settings gave similar results.
- 16% of coin-months had no matching price data (mainly Monero, EOS, Maker, Toncoin and Polygon).
- Past coin rankings are quarterly. Memecoins are not tested at all.
