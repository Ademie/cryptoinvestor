#!/bin/sh
# Rebuilds the whole test from public data (about 2 minutes, ~100 MB in backtest/data)
set -e
cd "$(dirname "$0")" && mkdir -p data
python3 1-rankings.py
node 2-prices.mjs
node 3-signals.mjs
node 4-strategies.mjs
node 5-multiples.mjs
