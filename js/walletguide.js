// "Which wallet do I need?" card in the Portfolio tab: the fewest wallets that hold the app's coins.
// A coin only counts for a wallet when that company's own pages or published code show it.
// Everything else is listed as not confirmed. Recheck the lists when CHECKED gets old.
export const CHECKED = "31 December 2026";

// Coins that live on their own network, and that network's name in Trust Wallet
const TRUST_COINS = {
  bitcoin: "Bitcoin", ethereum: "Ethereum", binancecoin: "BNB Smart Chain", ripple: "XRP", solana: "Solana", tron: "Tron", zcash: "Zcash",
  hyperliquid: "HyperEVM", dogecoin: "Dogecoin", cardano: "Cardano", stellar: "Stellar", "bitcoin-cash": "Bitcoin Cash", near: "NEAR", litecoin: "Litecoin",
  "avalanche-2": "Avalanche C-Chain", sui: "Sui", "the-open-network": "TON", "crypto-com-chain": "Cronos", algorand: "Algorand", polkadot: "Polkadot",
  "ethereum-classic": "Ethereum Classic", cosmos: "Cosmos", dash: "Dash", filecoin: "Filecoin", vechain: "VeChain", aptos: "Aptos", monad: "Monad", tezos: "Tezos",
};
// Networks whose tokens Trust Wallet holds (CoinGecko's network ids)
const TRUST_NETWORKS = {
  ethereum: "Ethereum", solana: "Solana", "binance-smart-chain": "BNB Smart Chain", base: "Base", "arbitrum-one": "Arbitrum", tron: "Tron",
  "polygon-pos": "Polygon", "optimistic-ethereum": "Optimism", avalanche: "Avalanche C-Chain", hyperevm: "HyperEVM",
};
const LEDGER_COINS = { "hedera-hashgraph": "Hedera", "canton-network": "Canton" };
// Coins that need something of their own, with the reason
const OWN = {
  monero: "Needs the official Monero app (Monero GUI, on a computer). It can keep its keys on a Ledger.",
  bittensor: "Needs a Bittensor wallet, such as Talisman or Nova. Trust Wallet has a page for it, but its published code doesn't include the network, so don't rely on that.",
  okb: "OKX moved this coin to its own network, X Layer. Use OKX Wallet, not an old Ethereum version.",
};
const MOVED = { "render-token": "Solana" }; // the project's main network now, though the catalog lists Ethereum first

// Their main network is one we couldn't confirm; the versions listed on other networks are copies
const COPIES = new Set(["internet-computer", "beldex", "midnight-3", "stable-2"]);
// In CoinGecko's top list but not something this app rates: dollar tokens, funds and loans
const NOT_COINS = new Set(["figure-heloc", "united-stables", "sofiusd", "usa", "eutbl", "safo", "janus-henderson-anemoy-aaa-clo-fund", "midas-fasanara-global-open", "tradable-na-rent-financing-platform-sstn"]);
export const isCoin = (id) => !NOT_COINS.has(id);

export function whereToHold(id, p = {}) {
  if (OWN[id]) return { wallet: "own", why: OWN[id] };
  if (LEDGER_COINS[id]) return { wallet: "ledger", network: LEDGER_COINS[id] };
  if (TRUST_COINS[id]) return { wallet: "trust", network: TRUST_COINS[id] };
  if (COPIES.has(id)) return { wallet: "unsure" };
  const network = MOVED[id] || TRUST_NETWORKS[Object.keys(p).find((k) => Object.hasOwn(TRUST_NETWORKS, k))];
  return network ? { wallet: "trust", network } : { wallet: "unsure" };
}

// coins: [{ id, s, n, p }] → the same coins, sorted by the wallet that holds them
export function cover(coins) {
  const out = { trust: [], ledger: [], own: [], unsure: [], total: coins.length };
  for (const c of coins) { const w = whereToHold(c.id, c.p); out[w.wallet].push({ ...c, ...w }); }
  return out;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const names = (L) => L.map((c) => esc(c.s)).join(", ");
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;

export function guideHtml(coins, memes = 0, open = false) {
  const c = cover(coins), byNet = new Map();
  for (const x of c.trust) byNet.set(x.network, [...(byNet.get(x.network) || []), x]);
  const two = c.trust.length + c.ledger.length, n = c.total;
  return `<h2>Which wallet do I need?</h2>
    <p class="wlead">${n ? `<b>One wallet holds ${c.trust.length} of the ${n} coins</b> in this app${memes ? `, plus all ${memes} on the memecoin list` : ""}. A second takes it to ${two}. We found no pair that holds every coin.` : "Counting the app's coins…"}</p>
    <ol class="wlist">
      <li><b>Trust Wallet</b> <span class="vd good">Start here</span><p>Free phone app. One backup phrase covers all its networks. Choose a new "multi-coin" wallet, and use the phone app: its Chrome extension was ${link("https://trustwallet.com/blog/company/trust-wallet-browser-extension-v268-incident-community-update", "hacked in December 2025")}, the phone app wasn't.</p></li>
      <li><b>Ledger</b> <span class="vd">Optional second</span><p>A device you pay for that keeps your keys offline. ${c.ledger.length ? `Adds ${names(c.ledger)}. ` : ""}Skip it if you don't want ${c.ledger.length ? (c.ledger.length > 1 ? "those coins" : "that coin") : "Hedera or Canton"} or offline storage.</p></li>
    </ol>
    <p><b>Why not OKX Wallet?</b> It mostly repeats Trust Wallet's networks. We couldn't confirm that it holds Stellar, Algorand or Hedera, and OKX's guide lists Cardano and NEAR on phones as "coming soon". Get it only if you want OKB.</p>
    ${n ? `<details class="how" ${open ? "open" : ""}><summary>Every coin and the network to pick</summary>
      <p class="muted">When you withdraw from an exchange, choose exactly this network. The wrong one can lose your coins.</p>
      <dl class="wnets">${[...byNet].sort((a, b) => b[1].length - a[1].length).map(([net, L]) => `<div><dt>${esc(net)}</dt><dd>${names(L)}</dd></div>`).join("")}${c.ledger.map((x) => `<div><dt>${esc(x.network)} (Ledger)</dt><dd>${esc(x.s)}</dd></div>`).join("")}</dl>
      ${memes ? "<p>Coins on the memecoin list are all on <b>Solana</b>.</p>" : ""}
      ${c.own.length ? `<p><b>Need their own wallet</b></p><ul>${c.own.map((x) => `<li><b>${esc(x.s)}</b>: ${esc(x.why)}</li>`).join("")}</ul>` : ""}
      ${c.unsure.length ? `<p><b>Not confirmed for either wallet:</b> ${names(c.unsure)}. Check the project's own website before buying.</p>` : ""}</details>` : ""}
    <details class="how"><summary>Holding a coin isn't the same as buying it</summary><p>These wallets can hold the coins above, but not every coin can be bought or swapped inside them, and it depends on your country. For the rest, buy on an exchange and withdraw to your wallet. Send a small test amount first.</p><p>Install only from the wallet's official website. Write your backup phrase on paper and never type it into a website, including this one.</p></details>
    <p class="fine">Checked ${CHECKED} against ${link("https://trustwallet.com/browser-extension", "Trust Wallet's network list")}, ${link("https://github.com/trustwallet/wallet-core/blob/master/registry.json", "its published code")}, Ledger's pages for ${link("https://www.ledger.com/coin/wallet/hedera-hashgraph", "Hedera")} and ${link("https://www.ledger.com/blog-canton-coin-on-ledger-wallet", "Canton")}, ${link("https://web3.okx.com/onchainos/dev-docs/sdks/okx-wallet-integration-supported-networks", "OKX Wallet's networks")} and ${link("https://www.okx.com/en-us/help/x-layer-okt-okb", "OKX on OKB")}. Support can change, so look for the coin in the wallet before you send any. No wallet pays this app.</p>`;
}
