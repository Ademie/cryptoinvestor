// Checks the wallet guide sends each coin to a wallet that holds it, and never overclaims.
import assert from "node:assert";
import { whereToHold, cover, guideHtml } from "../js/walletguide.js";

const at = (id, p) => { const w = whereToHold(id, p); return `${w.wallet}:${w.network ?? ""}`; };
assert.equal(at("bitcoin"), "trust:Bitcoin");
assert.equal(at("hyperliquid", { hyperliquid: "x" }), "trust:HyperEVM");
assert.equal(at("shiba-inu", { ethereum: "0x1" }), "trust:Ethereum");
assert.equal(at("render-token", { ethereum: "0x1", solana: "r" }), "trust:Solana");
assert.equal(at("hedera-hashgraph"), "ledger:Hedera");
// copies of Canton on other networks aren't the real coin
assert.equal(at("canton-network", { solana: "c", "binance-smart-chain": "0x1" }), "ledger:Canton");
// OKB left Ethereum: never send anyone to the old version
assert.equal(at("okb", { ethereum: "0x1" }), "own:");
assert.equal(at("monero"), "own:");
assert.equal(at("bittensor"), "own:");
// a copy on another network isn't the coin
assert.equal(at("internet-computer", { "internet-computer": "x", ethereum: "0x1" }), "unsure:");
// unknown networks are never claimed
assert.equal(at("kaspa"), "unsure:");
assert.equal(at("x", { constructor: "0x1" }), "unsure:");
assert.equal(at("pearl-2", { "near-protocol": "x" }), "unsure:");

const coins = [["bitcoin", "BTC"], ["hedera-hashgraph", "HBAR"], ["monero", "XMR"], ["kaspa", "KAS"]].map(([id, s]) => ({ id, s, p: {} }));
const c = cover(coins);
assert.equal(c.trust.length + c.ledger.length + c.own.length + c.unsure.length, c.total);
const html = guideHtml(coins, 3);
assert.match(html, /holds 1 of the 4 coins/);
assert.match(html, /takes it to 2\./);
assert.match(html, /Not confirmed for either wallet:<\/b> KAS/);
assert(!guideHtml([{ id: "bitcoin", s: "<img>", p: {} }]).includes("<img>"), "coin names are escaped");
assert.match(guideHtml([]), /Counting/);
console.log("walletguide: ok");
