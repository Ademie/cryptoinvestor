# cryptoinvestor: long-term crypto screener

Live app: https://ademie.github.io/cryptoinvestor/

Ranks the top coins by market cap for a long-term hold, using the indicators on
`assets/trading-indicators-cheatsheet.webp`, and explains each result in plain English.

## Run locally

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://127.0.0.1:8765. No install or API keys needed.

## Files

- `js/indicators.js` – indicator formulas (SMA, EMA, RSI, MACD, ADX, Ichimoku, OBV, CMF, Sharpe, Hurst…)
- `js/accumulation.js` – bear-market buy rules: Buy zone / Watch / Avoid, with reasons and risks
- `js/scoring.js` – five checks (trend, momentum, price stretch, buying volume, stability) → 0–100 score
- `js/multiple.js` – potential multiplier: record high ÷ your entry price, with how often past coins got there
- `js/compare.js` – size comparison for newer coins: price if it grew as big as a larger coin of the same kind (not backtested)
- `js/kinds.js` – coin types for the labels and filters, from `kinds.json` (made by `scanner/kinds.mjs` on each scheduled update)
- `js/walletguide.js` – which wallet and network holds each coin: the mark on every coin and the Portfolio tab's guide (hand-checked; date is in the file)
- `js/addresses.js` – your own receiving address with a Copy button on each coin (saved in the browser; checks the format and refuses seed phrases and tokens' own addresses)
- `js/data.js` – CoinGecko (coin list) + Binance, falling back to Gate.io (daily candles); cached 60 min; project links from CoinGecko and code activity from GitHub (cached 24 h)
- `js/app.js` – page, plain-English summaries
- `js/chart.js` – price chart with 50/200-day averages

Not financial advice: the score describes past price and volume, not the future.

## Telegram alerts (works with the page closed)

```bash
node telegram/setup.mjs
```

It walks you through creating a bot with @BotFather, connects your chat, and
schedules an hourly check on this Mac (a macOS LaunchAgent). It messages you when
a coin enters or leaves the buy zone.

- `node telegram/setup.mjs --status`: is it running, last check, recent log
- `node telegram/setup.mjs --test`: send a test message
- `node telegram/alerts.mjs --summary`: send today's buy-zone list now
- `node telegram/setup.mjs --uninstall`: stop the checks and forget the bot

`telegram/config.json` holds your bot token (private file, never share it).

## Tests and deploys

```bash
for f in tests/*.test.mjs; do node "$f"; done
```

GitHub runs these on every pull request (`.github/workflows/test.yml`). Merging to `main` runs them
again and then publishes the site; if a test fails, nothing is published.

## Does it work?

See [backtest/README.md](backtest/README.md). Every new signal is also logged on the
[`record` branch](https://github.com/Ademie/cryptoinvestor/commits/record), with nothing removed.
