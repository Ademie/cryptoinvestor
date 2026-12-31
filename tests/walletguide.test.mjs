// Checks the wallet guide sends each coin to a wallet that holds it, and never overclaims.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { whereToHold, cover, guideHtml, setPlaces, walletMark, walletLine } from "../js/walletguide.js";

const at = (id, p) => { const w = whereToHold(id, p); return `${w.name ?? w.wallet}:${w.network ?? ""}`; };
assert.equal(at("bitcoin"), "Trust Wallet:Bitcoin");
assert.equal(at("hyperliquid", { hyperliquid: "x" }), "Trust Wallet:HyperEVM");
assert.equal(at("shiba-inu", { ethereum: "0x1" }), "Trust Wallet:Ethereum");
assert.equal(at("render-token", { ethereum: "0x1", solana: "r" }), "Trust Wallet:Solana");
assert.equal(at("internet-computer", { ethereum: "0x1" }), "Trust Wallet:Internet Computer"); // not the copy on Ethereum
assert.equal(at("magma-finance", { sui: "0x1" }), "Trust Wallet:Sui");
// OKB left Ethereum: never send anyone to the old version
assert.equal(at("okb", { ethereum: "0x1" }), "OKX Wallet:X Layer");
assert.equal(at("kaspa"), "OKX Wallet:Kaspa");
// copies on other networks aren't the real coin
assert.equal(at("canton-network", { solana: "c", "binance-smart-chain": "0x1" }), "Ledger:Canton");
assert.equal(at("beldex", { "binance-smart-chain": "0x1" }), "Beldex Wallet:Beldex");
assert.equal(at("pearl-2", { "near-protocol": "x" }), "Pearl Wallet:Pearl");
// unknown coins are never claimed
assert.equal(at("brand-new-chain"), "unsure:");
assert.equal(at("constructor", { constructor: "0x1" }), "unsure:");

// only Trust Wallet's coins get its logo
setPlaces([{ id: "shiba-inu", p: { ethereum: "0x1" } }]);
assert.match(walletMark("shiba-inu"), /wmark trust/);
assert(!walletMark("kaspa").includes("trust") && walletMark("kaspa").includes("OKX"));
assert(!walletMark("monero").includes("trust") && walletMark("monero").includes("Monero GUI"));
assert.equal(walletMark("brand-new-chain"), "");
assert.match(walletLine("shiba-inu"), /Trust Wallet<\/b>.*Ethereum/);
assert(readFileSync(new URL("../css/trustwallet.svg", import.meta.url), "utf8").includes("<svg"));

const coins = [["bitcoin", "BTC"], ["stellar", "XLM"], ["kaspa", "KAS"], ["monero", "XMR"], ["brand-new-chain", "NEW"]].map(([id, s]) => ({ id, s, p: {} }));
const c = cover(coins);
assert.equal(c.trust.length + c.okx.length + c.own.length + c.unsure.length, c.total);
const html = guideHtml(coins, 3);
assert.match(html, /hold 3 of the 5 coins/);
assert.match(html, /Trust Wallet alone holds 2\./);
assert.match(html, /covers 1 of Trust Wallet's 2; we couldn't confirm XLM/);
assert.match(html, /wallet not checked yet:<\/b> NEW/);
assert(!guideHtml([{ id: "bitcoin", s: "<img>", p: {} }]).includes("<img>"), "coin names are escaped");
assert.match(guideHtml([]), /Counting/);
console.log("walletguide: ok");
