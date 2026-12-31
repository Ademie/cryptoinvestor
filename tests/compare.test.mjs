import assert from "node:assert";
import { compareSizes, fullValue, isNewer, wantsCompare, kindsOf } from "../js/compare.js";
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const coin = { id: "me", current_price: 2, market_cap: 100, fully_diluted_valuation: 400 };
const peers = [["me", 9999], ["small", 300], ["same", 420], ["a", 800], ["b", 1600], ["c", 3600], ["huge", 50000]].map(([id, market_cap]) => ({ id, name: id, market_cap }));
let r = compareSizes(coin, 2, peers); // measured from all 400 of its value, not the 100 in circulation
assert.deepEqual(r.map((x) => x.id), ["a", "c"]); near(r[0].x, 2); near(r[0].price, 4); near(r[1].x, 9);
r = compareSizes(coin, 1, peers); // half the price = half the starting size
assert.equal(r[0].id, "small"); near(r[0].x, 1.5); near(r[0].price, 1.5);
assert.deepEqual(compareSizes(coin, 2, [peers[6]]).map((x) => x.id), ["huge"]); // only a far bigger one: still shown
assert.deepEqual(compareSizes(coin, 2, peers.slice(0, 3)), []); // nothing clearly bigger
assert.deepEqual(compareSizes({ id: "x", current_price: 1 }, 1, peers), []); // supply unknown
assert.equal(fullValue({ current_price: 2, total_supply: 50 }), 100);
const now = Date.UTC(2026, 11, 31);
assert.equal(isNewer({ atl_date: "2025-09-17" }, 400, now), true);
assert.equal(isNewer({ atl_date: "2019-12-24" }, 400, now), false); // old coin, newly listed
assert.equal(isNewer({ atl_date: "2025-09-17" }, 900, now), false);
assert.equal(wantsCompare({ ath: 15, atl_date: "2015-01-01" }, 1000, 10), true);
assert.equal(wantsCompare({ ath: 50, atl_date: "2015-01-01" }, 1000, 10), false);
assert.deepEqual(kindsOf(["Decentralized Finance (DeFi)", "Made in USA", "Perpetuals"]).map((k) => k[1]), ["decentralized-perpetuals", "decentralized-finance-defi"]);
console.log("compare: ok");
