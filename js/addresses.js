// Your own receiving addresses, shown with a Copy button on each coin. Saved only in this browser.
// An address belongs to one wallet and one kind of network, so an OKX Wallet address is never shown for a Trust Wallet coin.
import { detect } from "./chains.js";

const KEY = "cx-addresses";
const has = Object.hasOwn;
const read = (k, empty) => { try { return JSON.parse(localStorage.getItem(k)) || empty; } catch { return empty; } };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Networks that share one 0x address inside a wallet. Ethereum Classic and VeChain look the same but can differ, so they stay apart.
const SHARED = new Set(["Ethereum", "BNB Smart Chain", "Base", "Arbitrum", "Polygon", "Optimism", "Avalanche C-Chain", "HyperEVM", "Cronos", "Monad", "X Layer", "Flare", "KCC", "XDC Network", "Stable"]);
export const familyOf = (network) => (SHARED.has(network) ? "evm" : network);
// Networks the app can already recognise (js/chains.js)
const KNOWN = { evm: "evm", Bitcoin: "bitcoin", Litecoin: "litecoin", XRP: "xrp", Stellar: "stellar", Pi: "stellar", Hedera: "hedera", Dogecoin: "dogecoin", Tron: "tron", Sui: "sui", Aptos: "sui", TON: "ton", Algorand: "algorand", Zcash: "zcash", "Bitcoin Cash": "bch", Solana: "solana", "Ethereum Classic": "evm", VeChain: "evm" };
const b58 = "[1-9A-HJ-NP-Za-km-z]";
const SHAPES = {
  Cardano: /^addr1[02-9ac-hj-np-z]{50,100}$/, Polkadot: new RegExp(`^1${b58}{45,47}$`), Bittensor: new RegExp(`^5${b58}{47}$`),
  NEAR: /^([0-9a-f]{64}|[a-z0-9._-]{2,59}\.near)$/, "Internet Computer": /^([0-9a-f]{64}|[a-z0-9]{5}(-[a-z0-9]{3,5}){4,10})$/,
  Cosmos: /^cosmos1[02-9ac-hj-np-z]{38}$/, Celestia: /^celestia1[02-9ac-hj-np-z]{38}$/, Provenance: /^pb1[02-9ac-hj-np-z]{38,58}$/,
  Dash: new RegExp(`^X${b58}{33}$`), Filecoin: /^f[0-4][0-9a-z]{8,90}$/, Tezos: new RegExp(`^(tz[1-4]|KT1)${b58}{33}$`), Kaspa: /^kaspa:[02-9ac-hj-np-z]{61,63}$/,
  Stacks: /^S[PM][0-9A-Z]{36,41}$/, Monero: new RegExp(`^[48]${b58}{94}(${b58}{11})?$`), Pearl: /^prl1[02-9ac-hj-np-z]{20,100}$/, "Bitcoin SV": new RegExp(`^1${b58}{25,34}$`),
};

// Seed phrases and private keys, which must never be typed in here
const isKeyHex = (x) => /^(0x)?[0-9a-f]{64}$/i.test(x);
export const looksSecret = (x) => x.trim().split(/\s+/).length > 5 || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(x.trim()) || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(x.trim()) || /^[0-9a-f]{64}$/i.test(x.trim());

// Tokens' own addresses: coins sent to one are lost, so they can't be saved as yours
const tokens = new Set(), norm = (a) => (/^0x/i.test(a) ? a.toLowerCase() : a);
export const addTokens = (list) => { for (const a of list) if (a) tokens.add(norm(String(a))); };

// Why an address can't be used for this network, or "" if it looks right
export function problem(raw, network) {
  const a = raw.trim(), fam = familyOf(network), hexAccount = fam === "NEAR" || fam === "Internet Computer";
  if (!a) return "Paste your address first.";
  if (looksSecret(a) && !(hexAccount && isKeyHex(a) && !a.startsWith("0x"))) return "secret";
  if (tokens.has(norm(a))) return "That's a token's own address, not your wallet's. Coins sent there are lost. Copy yours from the wallet's Receive screen.";
  const ok = has(KNOWN, fam) ? detect(a) === KNOWN[fam] : has(SHAPES, fam) ? SHAPES[fam].test(a) : /^\S{20,250}$/.test(a);
  return ok ? "" : `That doesn't look like ${/^[AEIOX]/.test(network) ? "an" : "a"} ${network} address. In the wallet, open this coin and tap Receive.`;
}

const keyOf = (w) => `${w.name}|${familyOf(w.network)}`;
export function myAddress(w) {
  const mine = read(KEY, {}), k = keyOf(w);
  if (has(mine, k)) return { address: mine[k], own: true };
  // Addresses already being watched in the Portfolio tab. With two of a kind we can't tell which one is meant.
  const net = has(KNOWN, familyOf(w.network)) ? KNOWN[familyOf(w.network)] : null;
  if (w.wallet !== "trust" || !net || familyOf(w.network) === "Aptos" || (net === "evm" && familyOf(w.network) !== "evm")) return null;
  const L = (read("cx-portfolio", {}).addrs || []).filter((x) => x.net === net);
  return L.length === 1 && !problem(L[0].address, w.network) ? { address: L[0].address, own: false } : null;
}
export function saveAddress(w, raw) {
  const why = problem(raw, w.network);
  if (!why) localStorage.setItem(KEY, JSON.stringify({ ...read(KEY, {}), [keyOf(w)]: raw.trim() }));
  return why;
}
export const forgetAddresses = () => localStorage.removeItem(KEY);

const ends = (a) => (a.length <= 14 ? `<b>${esc(a)}</b>` : `<b>${esc(a.slice(0, 6))}</b>${esc(a.slice(6, -6))}<b>${esc(a.slice(-6))}</b>`);
const attrs = (w) => `data-wallet="${esc(w.wallet)}" data-name="${esc(w.name)}" data-network="${esc(w.network)}"`;
export function addressBox(w, edit = false) {
  const m = myAddress(w), also = familyOf(w.network) === "evm" && w.wallet !== "own" ? ` It's the same 0x address for every ${esc(w.name)} coin on Ethereum-style networks, so you only save it once.` : "";
  if (m && !edit) return `<div class="waddr" ${attrs(w)}><span class="muted small">Your ${esc(w.name)} address${m.own ? "" : ", from the Portfolio tab"}</span><code>${ends(m.address)}</code>
    <div class="pbtns"><button class="btn primary" type="button" data-addr="copy">Copy my address</button><button class="btn" type="button" data-addr="edit">Change</button></div>
    <p class="small" role="status">On the exchange, pick the <b>${esc(w.network)}</b> network. After pasting, check the first and last 6 characters match.</p></div>`;
  return `<form class="waddr" ${attrs(w)} autocomplete="off"><label>Your ${esc(w.name)} address for ${esc(w.network)}<input name="address" spellcheck="false" autocapitalize="off" placeholder="Paste it here"></label>
    <div class="pbtns"><button class="btn primary">Save</button>${m ? '<button class="btn" type="button" data-addr="cancel">Cancel</button>' : ""}${m?.own ? '<button class="btn" type="button" data-addr="remove">Remove</button>' : ""}</div>
    <p class="perr" role="alert"></p><p class="muted small">Saved only in this browser.${also} Never paste your seed phrase.</p></form>`;
}

if (typeof document !== "undefined") {
  const walletOf = (box) => ({ wallet: box.dataset.wallet, name: box.dataset.name, network: box.dataset.network });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-addr]"), box = b?.closest(".waddr");
    if (!box) return;
    const w = walletOf(box), act = b.dataset.addr;
    if (act === "copy") {
      const a = myAddress(w)?.address;
      if (!a) return void (box.outerHTML = addressBox(w));
      try { await navigator.clipboard.writeText(a); b.textContent = "Copied ✓"; } catch { b.textContent = "Couldn't copy: select it above"; }
      setTimeout(() => (b.textContent = "Copy my address"), 2500);
    } else if (act === "remove") {
      if (!confirm("Remove this address from the app? Your coins aren't affected.")) return;
      const all = read(KEY, {}); delete all[keyOf(w)]; localStorage.setItem(KEY, JSON.stringify(all));
      box.outerHTML = addressBox(w);
    } else box.outerHTML = addressBox(w, act === "edit");
  });
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (!f.classList?.contains("waddr")) return;
    e.preventDefault();
    const w = walletOf(f), why = saveAddress(w, f.address.value);
    if (!why) return void (f.outerHTML = addressBox(w));
    if (why === "secret") f.address.value = "";
    f.querySelector(".perr").textContent = why === "secret" ? "Stop: that looks like a seed phrase or private key. Never paste it anywhere. I've cleared it, and it wasn't saved or sent." : why;
  });
}
