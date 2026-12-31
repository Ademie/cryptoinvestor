// Checks the saved addresses: right format, right wallet, and never a secret or a token's own address.
import assert from "node:assert";
import { readFileSync } from "node:fs";
const mem = {};
globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const { problem, myAddress, saveAddress, familyOf, addTokens, addressBox, forgetAddresses } = await import("../js/addresses.js");
const { whereToHold } = await import("../js/walletguide.js");

const evm = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", evm2 = "0x" + "ab".repeat(20), btc = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", sol = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const trust = (network) => ({ wallet: "trust", name: "Trust Wallet", network }), okx = (network) => ({ wallet: "okx", name: "OKX Wallet", network });

// the right address passes, one from another kind of network doesn't
assert.equal(problem(evm, "Base"), "");
assert.equal(problem(btc, "Bitcoin"), "");
assert.equal(problem(sol, "Solana"), "");
assert.match(problem(sol, "Bitcoin"), /doesn't look like a Bitcoin address/);
assert.match(problem(evm, "Solana"), /doesn't look like/);
assert.match(problem(btc, "Ethereum"), /doesn't look like an Ethereum address/);
assert.match(problem(evm, "Cardano"), /doesn't look like/);

// secrets are refused, but NEAR and Internet Computer accounts really are 64 characters
assert.equal(problem("one two three four five six seven eight nine ten eleven twelve", "Bitcoin"), "secret");
assert.equal(problem("ab".repeat(32), "Ethereum"), "secret");
assert.equal(problem("ab".repeat(32), "NEAR"), "");

// a token's own address is never yours, whatever the letter case
addTokens(["0x514910771AF9Ca656af840dff83E8264EcF986CA", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"]);
assert.match(problem("0x514910771af9ca656af840dff83e8264ecf986ca", "Ethereum"), /token's own address/);
assert.match(problem("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "Solana"), /token's own address/);

// saved once, used on every network that shares it, and never mixed between wallets
assert.equal(familyOf("Arbitrum"), familyOf("Ethereum"));
assert.notEqual(familyOf("Ethereum Classic"), familyOf("Ethereum"));
assert.equal(myAddress(trust("Ethereum")), null);
assert.equal(saveAddress(trust("Ethereum"), ` ${evm} `), "");
assert.equal(myAddress(trust("BNB Smart Chain")).address, evm);
assert.equal(myAddress(okx("X Layer")), null);
assert.equal(myAddress(trust("Ethereum Classic")), null);
assert.equal(saveAddress(okx("X Layer"), evm2), "");
assert.equal(myAddress(trust("Ethereum")).address, evm);
assert(saveAddress(trust("Ethereum"), btc) && myAddress(trust("Ethereum")).address === evm, "a wrong address never replaces a good one");

// falls back to the Portfolio tab only when there's one address it could be
mem["cx-portfolio"] = JSON.stringify({ addrs: [{ net: "bitcoin", address: btc }, { net: "solana", address: sol }, { net: "solana", address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" }] });
assert.deepEqual(myAddress(trust("Bitcoin")), { address: btc, own: false });
assert.equal(myAddress(trust("Solana")), null);
forgetAddresses();
assert.equal(myAddress(trust("Ethereum")), null);

assert(!addressBox({ wallet: "own", name: "<img>", network: "x" }).includes("<img>"));
assert.match(addressBox(trust("Bitcoin")), /Copy my address/);
// every coin's network gets a box without breaking
for (const c of JSON.parse(JSON.stringify(["bitcoin", "okb", "monero", "pi-network", "cardano", "near", "hedera-hashgraph"]))) assert(addressBox(whereToHold(c)).includes("waddr"));
assert(!/Copy address</.test(readFileSync(new URL("../js/memecoins.js", import.meta.url), "utf8")), "a token's address must not be offered as somewhere to send coins");
console.log("addresses: ok");
