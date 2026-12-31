// "Which wallet do I need?" card in the Portfolio tab: the fewest wallets that hold the app's coins.
// A coin only counts for a wallet when that company's own pages or published code show it.
// Everything else is listed as not confirmed. Recheck the lists when CHECKED gets old.
import { addressBox, addTokens } from "./addresses.js";

export const CHECKED = "31 December 2026";

// Coins that live on their own network, and that network's name in Trust Wallet
const TRUST_COINS = {
  bitcoin: "Bitcoin", "internet-computer": "Internet Computer", ethereum: "Ethereum", binancecoin: "BNB Smart Chain", ripple: "XRP", solana: "Solana", tron: "Tron", zcash: "Zcash",
  hyperliquid: "HyperEVM", dogecoin: "Dogecoin", cardano: "Cardano", stellar: "Stellar", "bitcoin-cash": "Bitcoin Cash", near: "NEAR", litecoin: "Litecoin",
  "avalanche-2": "Avalanche C-Chain", sui: "Sui", "the-open-network": "TON", "crypto-com-chain": "Cronos", algorand: "Algorand", polkadot: "Polkadot",
  "ethereum-classic": "Ethereum Classic", cosmos: "Cosmos", dash: "Dash", filecoin: "Filecoin", vechain: "VeChain", aptos: "Aptos", monad: "Monad", tezos: "Tezos",
};
// Networks whose tokens Trust Wallet holds (CoinGecko's network ids)
const TRUST_NETWORKS = {
  ethereum: "Ethereum", solana: "Solana", "binance-smart-chain": "BNB Smart Chain", base: "Base", "arbitrum-one": "Arbitrum", tron: "Tron",
  "polygon-pos": "Polygon", "optimistic-ethereum": "Optimism", avalanche: "Avalanche C-Chain", hyperevm: "HyperEVM", sui: "Sui",
};
// Held by OKX Wallet but not (or not clearly) by Trust Wallet
const OKX_COINS = {
  okb: "X Layer", kaspa: "Kaspa", blockstack: "Stacks", "flare-networks": "Flare", "kucoin-shares": "KCC", celestia: "Celestia", "xdce-crowd-sale": "XDC Network",
};
// Held by Trust Wallet, but we found no OKX Wallet page for them
const NOT_OKX = new Set(["stellar", "polkadot", "tezos", "vechain", "internet-computer"]);
// Coins that need a wallet of their own: [wallet, network, what to know]
const OWN = {
  "hedera-hashgraph": ["Exodus", "Hedera", "Free app. Ledger, a paid device, also holds it."],
  "canton-network": ["Ledger", "Canton", "A paid device. Versions on other networks are copies."],
  monero: ["Monero GUI", "Monero", "The official app, on a computer."],
  bittensor: ["Talisman", "Bittensor", "Nova Wallet also holds it. Trust Wallet has a page for this coin, but its published code doesn't include the network, so don't rely on that."],
  "pi-network": ["Pi Wallet", "Pi", "Inside the official Pi Browser app. It asks for an identity check."],
  "midnight-3": ["Lace", "Cardano", "The project's own wallet."],
  beldex: ["Beldex Wallet", "Beldex", "The official phone app. The version on BNB Smart Chain is a copy."],
  "pearl-2": ["Pearl Wallet", "Pearl", "The official app, on a computer. Tokens with this name on other networks are copies or fakes."],
  "hash-2": ["Keplr", "Provenance", "Turn on the Provenance network inside it."],
  "bitcoin-cash-sv": ["ElectrumSVP", "Bitcoin SV", "On a computer. Few wallets still support this coin."],
  "stable-2": ["MetaMask", "Stable", "Add the Stable network first (chain ID 988). Its fees are paid in USDT, not in this coin."],
};
const MOVED = { "render-token": "Solana" }; // the project's main network now, though the catalog lists Ethereum first

// In CoinGecko's top list but not something this app rates: dollar tokens, funds and loans
const NOT_COINS = new Set(["figure-heloc", "united-stables", "sofiusd", "usa", "eutbl", "safo", "janus-henderson-anemoy-aaa-clo-fund", "midas-fasanara-global-open", "tradable-na-rent-financing-platform-sstn"]);
export const isCoin = (id) => !NOT_COINS.has(id);

const has = Object.hasOwn;
export function whereToHold(id, p = {}) {
  if (has(OWN, id)) { const [name, network, why] = OWN[id]; return { wallet: "own", name, network, why }; }
  if (has(OKX_COINS, id)) return { wallet: "okx", name: "OKX Wallet", network: OKX_COINS[id] };
  const network = has(TRUST_COINS, id) ? TRUST_COINS[id] : has(MOVED, id) ? MOVED[id] : TRUST_NETWORKS[Object.keys(p).find((k) => has(TRUST_NETWORKS, k))];
  return network ? { wallet: "trust", name: "Trust Wallet", network, okx: !NOT_OKX.has(id) } : { wallet: "unsure" };
}

// coins: [{ id, s, n, p }] → the same coins, sorted by the wallet that holds them
export function cover(coins) {
  const out = { trust: [], okx: [], own: [], unsure: [], total: coins.length };
  for (const c of coins) { const w = whereToHold(c.id, c.p); out[w.wallet].push({ ...c, ...w }); }
  return out;
}

// ---- the small wallet mark on every coin ----
let places = null; // coin id → its networks, from coins.json
export const setPlaces = (coins) => { places = Object.fromEntries(coins.filter((c) => c.id && c.p).map((c) => [c.id, c.p])); addTokens(coins.flatMap((c) => Object.values(c.p || {}))); };
export async function loadPlaces(done) {
  try {
    const res = await fetch("coins.json", { cache: "no-cache" });
    if (res.ok) { setPlaces(await res.json()); done(); }
  } catch { /* offline: only coins on their own network get a mark */ }
}
const mark = (w) => {
  const tip = `Keep it in ${w.name}, on the ${w.network} network`;
  return w.wallet === "trust" ? `<span class="wmark trust" role="img" aria-label="${tip}" title="${tip}"></span>` : `<span class="wmark" title="${tip}">${w.wallet === "okx" ? "OKX" : w.name}</span>`;
};
export const walletMark = (id) => { const w = whereToHold(id, places?.[id]); return w.wallet === "unsure" ? "" : ` ${mark(w)}`; };
export const memeMark = () => ` ${mark({ wallet: "trust", name: "Trust Wallet", network: "Solana" })}`;
const line = (w) => `<div class="wline">${w.name ? `${w.wallet === "trust" ? mark(w) : ""}<span>Keep it in <b>${w.name}</b>. Network to pick: <b>${w.network}</b>.${w.why ? ` ${w.why}` : ""}</span>` : "<span>No wallet checked for this coin yet. Look on the project's own website.</span>"}</div>${w.name ? addressBox(w) : ""}`;
export const walletLine = (id) => line(whereToHold(id, places?.[id]));
export const memeLine = () => line({ wallet: "trust", name: "Trust Wallet", network: "Solana" });

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const names = (L) => L.map((c) => esc(c.s)).join(", ");
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;

export function guideHtml(coins, memes = 0, open = false) {
  const c = cover(coins), n = c.total, both = c.trust.filter((x) => x.okx).length, noOkx = c.trust.filter((x) => !x.okx);
  const nets = (L) => { const m = new Map(); for (const x of L) m.set(x.network, [...(m.get(x.network) || []), x]); return [...m].sort((a, b) => b[1].length - a[1].length).map(([net, l]) => `<div><dt>${esc(net)}</dt><dd>${names(l)}</dd></div>`).join(""); };
  return `<h2>Which wallet do I need?</h2>
    <p class="wlead">${n ? `<b>Two free wallets hold ${c.trust.length + c.okx.length} of the ${n} coins</b> in this app${memes ? `, plus all ${memes} on the memecoin list` : ""}. Trust Wallet alone holds ${c.trust.length}.` : "Counting the app's coins…"}</p>
    <ol class="wlist">
      <li><b>Trust Wallet</b> <span class="wmark trust" role="img" aria-label="Trust Wallet logo"></span> <span class="vd good">Start here</span><p>Coins with this logo go here. Choose a new "multi-coin" wallet, and use the phone app: the Chrome extension was ${link("https://trustwallet.com/blog/company/trust-wallet-browser-extension-v268-incident-community-update", "hacked in December 2025")}, the phone app wasn't.</p></li>
      <li><b>OKX Wallet</b> <span class="wmark">OKX</span> <span class="vd">Add if you need it</span><p>${c.okx.length ? `Adds ${names(c.okx)}. ` : ""}${n ? `It also covers ${both} of Trust Wallet's ${c.trust.length}${noOkx.length ? `; we couldn't confirm ${names(noOkx)}` : ""}.` : ""} This is the wallet app, not an account on the OKX exchange.</p></li>
    </ol>
    ${n ? `${c.own.length ? `<p>The other ${c.own.length} each need their own wallet, named next to the coin.</p>` : ""}
    <details class="how" ${open ? "open" : ""}><summary>Every coin, its wallet and the network to pick</summary>
      <p class="muted">When you withdraw from an exchange, choose exactly this network. The wrong one can lose your coins.</p>
      <h3>Trust Wallet</h3><dl class="wnets">${nets(c.trust)}</dl>
      ${memes ? "<p>Coins on the memecoin list are all on <b>Solana</b>, in Trust Wallet.</p>" : ""}
      ${c.okx.length ? `<h3>OKX Wallet</h3><dl class="wnets">${nets(c.okx)}</dl>` : ""}
      ${c.own.length ? `<h3>Their own wallet</h3><dl class="wnets">${c.own.map((x) => `<div><dt>${esc(x.s)}</dt><dd>${esc(x.name)} <span>on ${esc(x.network)}. ${esc(x.why)}</span></dd></div>`).join("")}</dl>` : ""}
      ${c.unsure.length ? `<p><b>New here, wallet not checked yet:</b> ${names(c.unsure)}. Look on the project's own website.</p>` : ""}</details>` : ""}
    <details class="how"><summary>Holding a coin isn't the same as buying it</summary><p>These wallets can hold the coins above, but not every coin can be bought or swapped inside them, and it depends on your country. For the rest, buy on an exchange and withdraw to your wallet. Send a small test amount first.</p><p>Install only from the wallet's official website. Write your backup phrase on paper and never type it into a website, including this one.</p></details>
    <p class="fine">Checked ${CHECKED} against ${link("https://trustwallet.com/browser-extension", "Trust Wallet's network list")} and ${link("https://github.com/trustwallet/wallet-core/blob/master/registry.json", "published code")}, ${link("https://web3.okx.com/wallet", "OKX Wallet's coin list")} (read through a search engine) and guides for the other coins. Support can change, so look for the coin in the wallet before you send any. No wallet pays this app.</p>`;
}
