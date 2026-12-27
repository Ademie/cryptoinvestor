import { build } from "../js/ledger.js";
import { readTx } from "../js/wallet.js";
import { detect } from "../js/chains.js";
import assert from "node:assert";
const now = { X: 3, Y: 1, sol: 100 }, at = { X: 2, Y: 1, sol: 100 };
const run = (txs, bal, o = {}) => build({ txs: txs.map((x, i) => ({ id: "s" + i, fee: {}, ...x })), bal, priceAt: async (c) => at[c], priceNow: (c) => now[c], deepMarket: (c) => c === "sol", ...o });
const near = (a, b, m = "") => assert(Math.abs(a - b) < 1e-6, `${m} ${a} != ${b}`);
const types = (p) => p.events.map((e) => e.type);
// deposit 5 SOL ($500), buy X twice (1 SOL, then $300 of digital dollars), sell half for 4 SOL
let r = await run([{ t: 1, d: { sol: 5 } }, { t: 2, d: { sol: -1, X: 100 } }, { t: 3, d: { usd: -300, X: 100 } }, { t: 4, d: { X: -100, sol: 4 } }], { X: 100, sol: 8 });
near(r.pos.X.qty, 100); near(r.pos.X.cost, 200, "average cost"); near(r.pos.X.realised, 200, "profit"); near(r.pos.sol.qty, 8); near(r.pos.sol.cost, 800); assert.equal(r.unmatched, 0);
// a purchase's fee is part of its cost; a fee on its own is a loss on that coin
r = await run([{ t: 1, d: { sol: 2 } }, { t: 2, d: { sol: -1.01, X: 50 }, fee: { sol: 0.01 } }, { t: 3, d: { sol: -0.01 }, fee: { sol: 0.01 } }], { X: 50, sol: 0.98 });
near(r.pos.X.cost, 101); near(r.pos.sol.cost, 98); near(r.pos.sol.realised, -1); near(r.pos.sol.qty, 0.98);
// coins from an exchange start at that day's price, unless you say what you paid
r = await run([{ t: 1, d: { X: 10 } }], { X: 10 }); near(r.pos.X.cost, 20); assert.deepEqual(types(r.pos.X), ["received"]);
r = await run([{ t: 1, d: { X: 10 } }], { X: 10 }, { paid: { "s0|X": 12.5 } }); near(r.pos.X.cost, 12.5); assert(r.pos.X.events[0].set);
// sending coins out isn't a sale
r = await run([{ t: 1, d: { X: 10 } }, { t: 2, d: { X: -4 } }], { X: 6 }); near(r.pos.X.realised, 0); near(r.pos.X.cost, 12);
// already held before tracking started
r = await run([{ t: 9, d: { usd: -30, X: 10 } }], { X: 15 }, { since: 5 }); near(r.pos.X.cost, 40); assert.deepEqual(types(r.pos.X), ["held", "buy"]); assert.equal(r.unmatched, 0);
r = await run([{ t: 9, d: { usd: -30, X: 10 } }], { X: 15 }); assert.equal(r.unmatched, 1, "missing history is reported");
// typed-in purchases add to wallet coins, and typed-in sales make profit
r = await run([{ t: 1, d: { usd: -10, X: 10 } }], { X: 10 }, { manual: [{ id: 1, coin: { id: "X" }, side: "buy", t: 2, qty: 10, usd: 30 }, { id: 2, coin: { id: "X" }, side: "sell", t: 3, qty: 5, usd: 20 }] });
near(r.pos.X.qty, 15); near(r.pos.X.cost, 30); near(r.pos.X.realised, 10); assert.equal(r.unmatched, 0);
// one coin swapped for another
r = await run([{ t: 1, d: { usd: -100, sol: 1 } }, { t: 2, d: { sol: -1, X: 40 } }, { t: 3, d: { X: -40, Y: 90 } }], { Y: 90, sol: 0 }); near(r.pos.Y.cost, 80); near(r.pos.X.realised, -20);
// refundable account deposit isn't a cost
const d = readTx({ transaction: { message: { accountKeys: [{ pubkey: "A" }, { pubkey: "acc" }] } }, meta: { fee: 5000, preBalances: [2e9, 0], postBalances: [2e9 - 1e9 - 2039280 - 5000, 2039280], preTokenBalances: [], postTokenBalances: [{ accountIndex: 1, mint: "X", owner: "A", uiTokenAmount: { amount: "500", decimals: 2 } }] } }, new Set(["A"]));
near(d.A.sol, -1.000005); near(d.A.tok.X, 5);
// addresses are recognized
for (const [a, n] of Object.entries({ bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh: "bitcoin", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa": "bitcoin", "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045": "evm", rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh: "xrp", DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L: "dogecoin", TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G: "tron", GA5XIGA5C7QTPTWXQHY6MCJRMTRZDOSHR6EFIBNDQTCQHG262N4GGKTM: "stellar", "0.0.1000": "hedera", t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs: "zcash", LQTpS3VaYTjCr4s9Y1t5zbeY26zevf7Fb3: "litecoin", "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY": "solana", "0xac5bceec1b789ff840d7d4e6ce4ce61c90d190a7f8c4f4ddf0bff6ee2413c33c": "sui", hello: null })) assert.equal(detect(a), n, a);
console.log("all calculation checks passed");
