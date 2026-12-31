import assert from "node:assert";
import { KINDS } from "../js/compare.js";
import { GROUPS, setKinds, groupsOf, inGroup, groupCounts, peersFor, kindsReady } from "../js/kinds.js";
// every category that is looked up has exactly one place on the page
const placed = GROUPS.flatMap((g) => g.ids);
assert.deepEqual([...placed].sort(), KINDS.map((k) => k[1]).sort());
// nothing published yet: no labels, no crash
assert.equal(kindsReady(), false); assert.deepEqual(groupsOf("a"), []); assert.equal(inGroup("a", "all"), true); assert.equal(peersFor("a", () => true), null);
setKinds({ peers: { "decentralized-perpetuals": [{ id: "a" }], "decentralized-finance-defi": [{ id: "a" }, { id: "big" }] }, of: { a: ["decentralized-perpetuals", "decentralized-finance-defi"], doge: ["meme-token", "smart-contract-platform"] } });
assert.deepEqual(groupsOf("doge").map((g) => g.label), ["Memecoins", "Blockchains"]);
assert.deepEqual(groupsOf("unknown").map((g) => g.key), ["other"]);
assert.equal(inGroup("a", "defi"), true); assert.equal(inGroup("a", "meme"), false);
assert.deepEqual(groupCounts(["a", "doge", "unknown"]).map((g) => [g.key, g.n]), [["meme", 1], ["exchange", 1], ["defi", 1], ["chain", 1], ["other", 1]]);
assert.equal(peersFor("a", (p) => p.length > 1).kind, "Decentralized Finance (DeFi)"); // the narrow type has nothing bigger
assert.equal(peersFor("a", () => true).kind, "Perpetuals");
assert.equal(peersFor("unknown", () => true).kind, null);
setKinds({ broken: 1 }); assert.equal(kindsReady(), false);
console.log("kinds: ok");
