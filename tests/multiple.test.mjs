import assert from "node:assert";
import { multiple, xText, HISTORY, entryFor, setEntry, byHighest } from "../js/multiple.js";
const coin = { ath: 100, ath_date: "2021-11-10" };
assert.equal(multiple(coin, 50).x, 2);
assert.equal(multiple(coin, 50).own, false);
const m = multiple(coin, 50, 20); // your entry wins over today's price
assert.equal(m.x, 5); assert.equal(m.own, true); assert.equal(m.past.reached, 12);
assert.equal(multiple(coin, 100).past.from, 1);
assert.equal(multiple(coin, 1).past.reached, 0);
assert.equal(multiple(coin, 50, 200).past, null); // entry above the record high: a loss, no odds
assert.equal(multiple({}, 50), null); assert.equal(multiple(coin, 0), null); assert.equal(multiple(coin, null), null);
HISTORY.forEach((h, i) => i && assert.equal(h.from, HISTORY[i - 1].to));
assert.deepEqual([1.84, 12.4, 1234].map(xText), ["1.8×", "12×", "1,234×"]);
const kv = {}; globalThis.localStorage = { getItem: (k) => kv[k] ?? null, setItem: (k, v) => { kv[k] = v; } };
setEntry("a", "0.00001"); assert.equal(entryFor("a"), 0.00001);
for (const bad of ["", "-3", "abc", "0"]) { setEntry("a", 5); setEntry("a", bad); assert.equal(entryFor("a"), null); }
const list = [["a", 2], ["none", null], ["b", 9], ["c", 2]];
assert.deepEqual(byHighest(list, (r) => r[1]).map((r) => r[0]), ["b", "a", "c", "none"]);
assert.equal(list[0][0], "a"); // the original order isn't touched
console.log("multiple: ok");
