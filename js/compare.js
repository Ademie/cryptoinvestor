// Size comparison: what a coin would be worth at the size of a bigger coin of the same
// kind. For newer coins, and coins near their record high, where "back to the old high"
// says little. A "what if" sum, not a forecast: nothing here is backtested.
//
// Deliberately cautious: this coin counts every token that will ever exist (newer coins
// often have many still to be released), the bigger coin only those in circulation.

// CoinGecko category name -> id, most specific first
export const KINDS = [
  ["Perpetuals", "decentralized-perpetuals"],
  ["Lending/Borrowing Protocols", "lending-borrowing"],
  ["Oracle", "oracle"],
  ["Prediction Markets", "prediction-markets"],
  ["Storage", "storage"],
  ["DePIN", "depin"],
  ["Privacy Blockchain", "privacy-blockchain"],
  ["Gaming (GameFi)", "gaming"],
  ["Meme", "meme-token"],
  ["Launchpad", "launchpad"],
  ["Artificial Intelligence (AI)", "artificial-intelligence"],
  ["Centralized Exchange (CEX) Token", "centralized-exchange-token-cex"],
  ["Real World Assets (RWA)", "real-world-assets-rwa"],
  ["Decentralized Exchange (DEX)", "decentralized-exchange"],
  ["Decentralized Finance (DeFi)", "decentralized-finance-defi"],
  ["Layer 2 (L2)", "layer-2"],
  ["Smart Contract Platform", "smart-contract-platform"],
];
export const kindsOf = (categories) => KINDS.filter(([name]) => categories.includes(name)).slice(0, 4);

const NEW_DAYS = 730, DAY = 86_400_000;
// Under 2 years of prices, and its lowest price is recent too (an old coin that was only
// just listed on this exchange has an older low)
export const isNewer = (coin, days, now = Date.now()) =>
  days < NEW_DAYS && (!coin.atl_date || now - new Date(coin.atl_date).getTime() < NEW_DAYS * DAY);
export const wantsCompare = (coin, days, price) => isNewer(coin, days) || (coin.ath > 0 && price > 0 && coin.ath / price < 2);

// Value of every token at today's price
export function fullValue(coin) {
  if (coin.fully_diluted_valuation > 0) return coin.fully_diluted_valuation;
  const supply = coin.max_supply || coin.total_supply;
  return supply > 0 && coin.current_price > 0 ? supply * coin.current_price : null;
}

const MIN_X = 1.1, MAX_X = 10;
// The next size up, and the biggest one within 10x. Empty when nothing is clearly bigger.
export function compareSizes(coin, from, peers) {
  const full = fullValue(coin);
  if (!full || !(from > 0) || !(coin.current_price > 0)) return [];
  const mine = full * (from / coin.current_price);
  const up = peers
    .filter((p) => p.id !== coin.id && p.market_cap > 0)
    .map((p) => ({ id: p.id, name: p.name, value: p.market_cap, mine, x: p.market_cap / mine, price: (from * p.market_cap) / mine }))
    .filter((p) => p.x >= MIN_X)
    .sort((a, b) => a.x - b.x);
  const near = up.filter((p) => p.x <= MAX_X);
  return near.length > 1 ? [near[0], near[near.length - 1]] : up.slice(0, 1);
}
