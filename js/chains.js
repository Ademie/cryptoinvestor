// Reads public wallet history on each network. Every reader returns
//   { txs: { id: { t, d: {coin: change}, fee: {coin: amount} } }, bal: { coin: quantity } }
// newest first, stopping at `known(id)` (already stored) or before `since`.
// Coins are named by their CoinGecko id; digital dollars are "usd".

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const queues = {};
// polite requests: one at a time per service, with a gap, and retries
async function get(url, { body, gap = 250 } = {}) {
  const host = new URL(url).host;
  const run = async () => {
    for (let i = 0; ; i++) {
      await sleep(i ? 1500 * i : gap);
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(25000), ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
        if (r.status === 404) return null;
        if (r.status === 401 || r.status === 403) throw Object.assign(new Error("key refused"), { fatal: true });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
      } catch (e) { if (e.fatal || i === 4) throw new Error(`${host}: ${e.message}`); }
    }
  };
  const p = (queues[host] ?? Promise.resolve()).then(run, run);
  queues[host] = p.catch(() => {});
  return p;
}
const put = (txs, id, t, coin, q, fee) => {
  if (!q && !fee) return;
  const x = (txs[id] ??= { t, d: {}, fee: {} });
  if (q) x.d[coin] = (x.d[coin] || 0) + q;
  if (fee) x.fee[coin] = (x.fee[coin] || 0) + fee;
};
const MAX = 10000;
const tooMany = (n) => { if (n > MAX) throw Object.assign(new Error("over 10,000 transactions"), { tooBig: true }); };

// ---------- Bitcoin-style networks ----------
const esplora = (api, coin) => async (a, { since, known, say }) => {
  const txs = {};
  for (let last = "", n = 0; ; ) {
    const page = await get(`${api}/address/${a}/txs/chain${last && "/" + last}`);
    for (const x of page) {
      if (known(x.txid) || x.status.block_time < since) { page.length = 0; break; }
      const i = x.vin.reduce((s, v) => s + (v.prevout?.scriptpubkey_address === a ? v.prevout.value : 0), 0), o = x.vout.reduce((s, v) => s + (v.scriptpubkey_address === a ? v.value : 0), 0);
      put(txs, x.txid, x.status.block_time, coin, (o - i) / 1e8, i ? x.fee / 1e8 : 0);
      last = x.txid; n++;
    }
    say(n); tooMany(n);
    if (page.length < 25) break;
  }
  const c = (await get(`${api}/address/${a}`)).chain_stats;
  return { txs, bal: { [coin]: (c.funded_txo_sum - c.spent_txo_sum) / 1e8 } };
};
async function bch(a, { since, known, say }) {
  const txs = {}, addr = "bitcoincash:" + a, api = `https://api.blockchain.info/haskoin-store/bch/address/${addr}`;
  for (let off = 0, stop = false; !stop; off += 50) {
    const page = (await get(`${api}/transactions/full?limit=50&offset=${off}`)) || [];
    stop = page.length < 50;
    for (const x of page) {
      if (x.deleted || x.block?.height == null) continue;
      if (known(x.txid) || x.time < since) { stop = true; break; }
      const mine = (L) => L.reduce((s, v) => s + (v.address === addr ? v.value : 0), 0), i = mine(x.inputs);
      put(txs, x.txid, x.time, "bitcoin-cash", (mine(x.outputs) - i) / 1e8, i ? x.fee / 1e8 : 0);
    }
    say(off + page.length); tooMany(off);
  }
  return { txs, bal: { "bitcoin-cash": ((await get(`${api}/balance`))?.confirmed || 0) / 1e8 } };
}
async function zec(a, { since, known, say }) {
  const txs = {};
  for (let page = 1; ; page++) {
    const j = (await get(`https://api.zecblock.com/v1/addresses/${a}?limit=100&page=${page}`, { gap: 500 }))?.data;
    let stop = !j?.pagination?.hasNext;
    for (const x of j?.transactions || []) {
      if (known(x.txid) || +x.blockTime < since) { stop = true; break; }
      put(txs, x.txid, +x.blockTime, "zcash", x.netChange / 1e8);
    }
    say(page * 100); tooMany(page * 100);
    if (stop) return { txs, bal: { zcash: (j?.balance || 0) / 1e8 } };
  }
}
async function doge(a, { since, known, say }) {
  const txs = {}, api = "https://sochain.com/api/v3";
  for (let page = 1, n = 0; ; page++) {
    const L = (await get(`${api}/transactions/DOGE/${a}/${page}`, { gap: 300 }))?.data?.transactions || [];
    let stop = L.length < 10;
    for (const x of L) {
      if (!x.block) continue;
      if (known(x.hash) || x.time < since) { stop = true; break; }
      if (!txs[x.hash]) put(txs, x.hash, x.time, "dogecoin", +x.balance_change);
      n++;
    }
    say(n); tooMany(n * 5);
    if (stop) return { txs, bal: { dogecoin: +((await get(`${api}/balance/DOGE/${a}`))?.data?.confirmed || 0) } };
  }
}

// ---------- account-based networks ----------
async function xrpl(method, params) {
  for (let i = 0; ; i++) {
    const r = (await get(["https://xrplcluster.com/", "https://xrpl.ws/"][i % 2], { gap: 600, body: { method, params: [params] } })).result;
    if (!r.error || r.error === "actNotFound" || i === 7) return r;
    await sleep(1500 * (i + 1));
  }
}
async function xrp(a, { since, known, say }) {
  const txs = {};
  for (let marker, n = 0; ; ) {
    const r = await xrpl("account_tx", { account: a, limit: 200, ledger_index_min: -1, ledger_index_max: -1, ...(marker && { marker }) });
    if (r.error) { if (r.error === "actNotFound") break; throw new Error(`XRP: ${r.error}`); }
    let stop = !r.marker;
    for (const { tx, meta } of r.transactions) {
      const t = tx.date + 946684800;
      if (known(tx.hash) || t < since) { stop = true; break; }
      for (const w of meta.AffectedNodes) {
        const m = w.ModifiedNode || w.CreatedNode || w.DeletedNode;
        if (m.LedgerEntryType !== "AccountRoot") continue;
        const f = m.FinalFields || m.NewFields;
        if (f?.Account !== a) continue;
        const was = w.CreatedNode ? 0 : m.PreviousFields?.Balance;
        if (was != null) put(txs, tx.hash, t, "ripple", (f.Balance - was) / 1e6, tx.Account === a ? tx.Fee / 1e6 : 0);
      }
      n++;
    }
    say(n); tooMany(n);
    if (stop) break;
    marker = r.marker;
  }
  const b = await xrpl("account_info", { account: a, ledger_index: "validated" });
  if (b.error && b.error !== "actNotFound") throw new Error(`XRP: ${b.error}`);
  return { txs, bal: { ripple: (b.account_data?.Balance || 0) / 1e6 } };
}
async function xlm(a, { since, known, say }) {
  const txs = {}, api = "https://horizon.stellar.org";
  for (let url = `${api}/accounts/${a}/effects?order=desc&limit=200`, n = 0; url; ) {
    const j = await get(url), L = j?._embedded.records || [];
    let stop = L.length < 200;
    for (const x of L) {
      const op = x.paging_token.split("-")[0], t = Date.parse(x.created_at) / 1000;
      if (known(op) || t < since) { stop = true; break; }
      if (x.type === "account_created") put(txs, op, t, "stellar", +x.starting_balance);
      if (/^account_(credited|debited)$/.test(x.type) && x.asset_type === "native") put(txs, op, t, "stellar", x.type === "account_credited" ? +x.amount : -x.amount);
      if (x.type === "trade") { if (x.bought_asset_type === "native") put(txs, op, t, "stellar", +x.bought_amount); if (x.sold_asset_type === "native") put(txs, op, t, "stellar", -x.sold_amount); }
      n++;
    }
    say(n); tooMany(n);
    url = stop ? null : j._links.next.href;
  }
  return { txs, bal: { stellar: +((await get(`${api}/accounts/${a}`))?.balances.find((b) => b.asset_type === "native")?.balance || 0) } };
}
async function hbar(a, { since, known, say }) {
  const txs = {}, api = "https://mainnet.mirrornode.hedera.com";
  for (let url = `/api/v1/transactions?account.id=${a}&limit=100&order=desc`, n = 0; url; ) {
    const j = await get(api + url);
    url = j?.links.next;
    for (const x of j?.transactions || []) {
      const t = +x.consensus_timestamp, id = x.consensus_timestamp;
      if (known(id) || t < since) { url = null; break; }
      const q = x.transfers.reduce((s, v) => s + (v.account === a ? v.amount : 0), 0);
      put(txs, id, t, "hedera-hashgraph", q / 1e8, x.transaction_id.startsWith(a + "-") ? x.charged_tx_fee / 1e8 : 0); n++;
    }
    say(n); tooMany(n);
  }
  return { txs, bal: { "hedera-hashgraph": ((await get(`${api}/api/v1/accounts/${a}?limit=1`))?.balance.balance || 0) / 1e8 } };
}
async function algo(a, { since, known, say }) {
  const txs = {}, api = "https://mainnet-idx.algonode.cloud/v2";
  for (let next = "", n = 0; ; ) {
    const j = await get(`${api}/accounts/${a}/transactions?limit=500${next && "&next=" + next}`);
    let stop = !j?.["next-token"];
    for (const x of j?.transactions || []) {
      const t = x["round-time"], p = x["payment-transaction"], me = x.sender === a;
      if (known(x.id) || t < since) { stop = true; break; }
      const q = (p?.receiver === a ? p.amount : 0) + (p?.["close-remainder-to"] === a ? p["close-amount"] : 0) - (me ? x.fee + (p?.amount || 0) + (p?.["close-amount"] || 0) : 0);
      put(txs, x.id, t, "algorand", q / 1e6, me ? x.fee / 1e6 : 0); n++;
    }
    say(n); tooMany(n);
    if (stop) break;
    next = j["next-token"];
  }
  return { txs, bal: { algorand: ((await get(`${api}/accounts/${a}`))?.account.amount || 0) / 1e6 } };
}
async function sui(a, { since, known, say, coinAt }) {
  const txs = {}, api = "https://graphql.mainnet.sui.io/graphql", full = (c) => c.replace(/^0x0+(?=[1-9a-f])/, "0x"), me = "0x" + a.slice(2).padStart(64, "0");
  const name = (c) => (full(c) === "0x2::sui::SUI" ? { coin: "sui", dec: 9 } : coinAt("sui", full(c)));
  for (let before = null, n = 0; ; ) {
    const j = await get(api, { body: { query: "query($a:SuiAddress!,$b:String){transactions(last:50,before:$b,filter:{affectedAddress:$a}){pageInfo{hasPreviousPage startCursor} nodes{digest effects{timestamp balanceChanges(first:50){nodes{owner{address} coinType{repr} amount}}}}}}", variables: { a: me, b: before } } });
    if (j.errors) throw new Error(`Sui: ${j.errors[0].message}`);
    const p = j.data.transactions;
    let stop = !p.pageInfo.hasPreviousPage;
    for (const x of p.nodes.reverse()) {
      const t = Date.parse(x.effects.timestamp) / 1000;
      if (known(x.digest) || t < since) { stop = true; break; }
      for (const b of x.effects.balanceChanges.nodes) { const c = b.owner?.address === me && name(b.coinType.repr); if (c?.dec != null) put(txs, x.digest, t, c.coin, b.amount / 10 ** c.dec); }
      n++;
    }
    say(n); tooMany(n);
    if (stop) break;
    before = p.pageInfo.startCursor;
  }
  const b = await get(api, { body: { query: "query($a:SuiAddress!){address(address:$a){balance(coinType:\"0x2::sui::SUI\"){totalBalance}}}", variables: { a: me } } });
  return { txs, bal: { sui: (b.data?.address?.balance?.totalBalance || 0) / 1e9 } };
}
async function ton(a, { since, known, say }) {
  const txs = {}, api = "https://tonapi.io/v2", id = encodeURIComponent(a), me = await get(`${api}/accounts/${id}`, { gap: 1100 });
  // each transaction carries the balance after it, so the change is exact, fees included
  const step = (x, before) => { const paid = x.out_msgs.length ? x.total_fees : 0; put(txs, x.hash, x.utime, "the-open-network", (x.end_balance - before) / 1e9, paid / 1e9); };
  let last = null, n = 0;
  for (let before = ""; ; ) {
    const L = (await get(`${api}/blockchain/accounts/${id}/transactions?limit=100${before}`, { gap: 1100 }))?.transactions || [];
    let stop = L.length < 100;
    for (const x of L) {
      if (last) step(last, x.end_balance);
      last = null;
      if (known(x.hash) || x.utime < since) { stop = true; break; }
      last = x; n++;
    }
    say(n); tooMany(n);
    if (stop) break;
    before = "&before_lt=" + L.at(-1).lt;
  }
  if (last) step(last, 0);
  return { txs, bal: { "the-open-network": (me?.balance || 0) / 1e9 } };
}
// Tron addresses inside transactions are hex; this converts the readable form
function tronHex(a) {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const c of a) n = n * 58n + BigInt(A.indexOf(c));
  return n.toString(16).padStart(50, "0").slice(0, 42);
}
async function tron(a, { since, known, say, coinAt }) {
  const txs = {}, api = `https://api.trongrid.io/v1/accounts/${a}`, hex = tronHex(a);
  let n = 0;
  const pages = async (url, each) => {
    for (let u = url; u; ) {
      const j = await get(u, { gap: 700 });
      u = j?.meta?.links?.next || null;
      for (const x of j?.data || []) { const t = x.block_timestamp / 1000, id = x.txID || x.transaction_id; if (known(id) || t < since) { u = null; break; } each(x, t, id); n++; }
      say(n); tooMany(n);
    }
  };
  await pages(`${api}/transactions?limit=200&only_confirmed=true`, (x, t, id) => {
    const v = x.raw_data?.contract?.[0]?.parameter?.value, fee = (x.ret?.[0]?.fee || 0) / 1e6, mine = v?.owner_address === hex, ok = (x.ret?.[0]?.contractRet || "SUCCESS") === "SUCCESS";
    const type = x.raw_data?.contract?.[0]?.type, sent = ok ? (type === "TransferContract" ? v.amount : v?.call_value || 0) / 1e6 : 0;
    put(txs, id, t, "tron", (type === "TransferContract" && v.to_address === hex ? sent : 0) - (mine ? sent + fee : 0) + (mine ? (x.withdraw_amount || 0) / 1e6 : 0), mine ? fee : 0);
  });
  const dec = {};
  await pages(`${api}/transactions/trc20?limit=200&only_confirmed=true`, (x, t, id) => {
    const c = coinAt("tron", x.token_info?.address);
    if (c) dec[x.token_info.address] = x.token_info.decimals;
    if (c) put(txs, id, t, c.coin, ((x.to === a ? 1 : 0) - (x.from === a ? 1 : 0)) * (x.value / 10 ** x.token_info.decimals));
  });
  const me = (await get(api, { gap: 700 }))?.data?.[0], bal = { tron: ((me?.balance || 0) + (me?.frozenV2 || []).reduce((s, f) => s + (f.amount || 0), 0) + (me?.unfrozenV2 || []).reduce((s, f) => s + (f.unfreeze_amount || 0), 0)) / 1e6 };
  const has = Object.assign({}, ...(me?.trc20 || []));
  return { txs, bal, dec, tokenBal: async (c, d) => (has[c] || 0) / 10 ** d };
}

// ---------- Ethereum-style networks ----------
export const EVM = [
  { net: "ethereum", host: "eth", coin: "ethereum", scan: 1, tx: "https://etherscan.io/tx/", dex: "ethereum", inner: true },
  { net: "avalanche", host: "avax", coin: "avalanche-2", scan: 43114, tx: "https://snowtrace.io/tx/", dex: "avalanche", inner: true },
  { net: "binance-smart-chain", host: "bnb", coin: "binancecoin", tx: "https://bscscan.com/tx/", dex: "bsc", inner: true },
  { net: "base", host: "base", coin: "ethereum", tx: "https://basescan.org/tx/", dex: "base", inner: true },
  { net: "arbitrum-one", host: "arb", coin: "ethereum", tx: "https://arbiscan.io/tx/", dex: "arbitrum" },
  { net: "optimistic-ethereum", host: "opt", coin: "ethereum", tx: "https://optimistic.etherscan.io/tx/", dex: "optimism" },
  { net: "polygon-pos", host: "polygon", coin: "polygon-ecosystem-token", tx: "https://polygonscan.com/tx/", dex: "polygon", inner: true },
  { net: "hyperevm", host: "hyperliquid", coin: "hyperliquid", tx: "https://hyperevmscan.io/tx/", dex: "hyperevm" },
  { net: "world-chain", host: "worldchain", coin: "ethereum", tx: "https://worldscan.org/tx/", dex: "worldchain" },
];
function finishEvm(E, raw, coinAt) {
  const txs = {};
  for (const [id, x] of Object.entries(raw)) {
    if (x.nat) put(txs, id, x.t, E.coin, x.nat);
    if (x.gas) put(txs, id, x.t, E.coin, 0, x.gas);
    for (const k of x.tok) put(txs, id, x.t, coinAt(E.net, k.c)?.coin || `${E.dex}:${k.c}`, k.q);
  }
  return txs;
}
async function evmScan(E, a, { since, known, say, coinAt, contracts }) {
  const api = `https://api.routescan.io/v2/network/mainnet/evm/${E.scan}/etherscan/api?module=account&address=${a}`, raw = {}, me = a.toLowerCase();
  let n = 0;
  const list = async (action, each) => {
    for (let page = 1; ; page++) {
      const r = (await get(`${api}&action=${action}&page=${page}&offset=1000&sort=desc`, { gap: 550 }))?.result;
      if (!Array.isArray(r)) { if (/no .*found/i.test(r || "")) return; throw new Error(`${E.net} explorer is busy`); }
      for (const x of r) { if (known(x.hash) || +x.timeStamp < since) return; each(x, (raw[x.hash] ??= { t: +x.timeStamp, tok: [] })); n++; }
      say(n); tooMany(n);
      if (r.length < 1000) return;
    }
  };
  const way = (x) => (x.to?.toLowerCase() === me ? 1 : 0) - (x.from?.toLowerCase() === me ? 1 : 0);
  await list("txlist", (x, o) => { const gas = x.from.toLowerCase() === me ? (x.gasUsed * x.gasPrice) / 1e18 : 0; o.nat = (o.nat || 0) + (x.isError === "1" ? 0 : (way(x) * x.value) / 1e18) - gas; o.gas = gas; });
  await list("txlistinternal", (x, o) => { if (x.isError !== "1") o.nat = (o.nat || 0) + (way(x) * x.value) / 1e18; });
  await list("tokentx", (x, o) => o.tok.push({ c: x.contractAddress.toLowerCase(), q: (way(x) * x.value) / 10 ** (x.tokenDecimal || 18), dec: +x.tokenDecimal }));
  const txs = finishEvm(E, raw, coinAt), bal = { [E.coin]: (await get(`${api}&action=balance`, { gap: 550 })).result / 1e18 };
  return { txs, bal, dec: Object.fromEntries(Object.values(raw).flatMap((x) => x.tok.map((k) => [k.c, k.dec]))), tokenBal: async (c, dec) => (await get(`${api}&action=tokenbalance&contractaddress=${c}`, { gap: 550 })).result / 10 ** dec };
}
async function evmAlchemy(E, a, { since, known, say, coinAt, key }) {
  const url = `https://${E.host}-mainnet.g.alchemy.com/v2/${encodeURIComponent(key)}`, raw = {}, me = a.toLowerCase();
  const rpc = async (method, params) => { const j = await get(url, { gap: 120, body: { jsonrpc: "2.0", id: 1, method, params } }); if (j.error) throw new Error(`${E.net}: ${j.error.message}`); return j.result; };
  let n = 0;
  for (const dir of ["fromAddress", "toAddress"]) for (let pageKey; ; ) {
    const r = await rpc("alchemy_getAssetTransfers", [{ fromBlock: "0x0", toBlock: "latest", [dir]: a, category: ["external", "erc20", ...(E.inner ? ["internal"] : [])], withMetadata: true, excludeZeroValue: true, maxCount: "0x3e8", order: "desc", ...(pageKey && { pageKey }) }]);
    let stop = !r.pageKey;
    for (const x of r.transfers) {
      const t = Date.parse(x.metadata.blockTimestamp) / 1000;
      if (known(x.hash) || t < since) { stop = true; break; }
      if (dir === "toAddress" && x.from?.toLowerCase() === me) continue; // sent to yourself: already seen
      const o = (raw[x.hash] ??= { t, tok: [] }), s = x.to?.toLowerCase() === me ? (x.from?.toLowerCase() === me ? 0 : 1) : -1;
      if (x.category === "erc20") { const dec = parseInt(x.rawContract?.decimal ?? "0x12", 16); o.tok.push({ c: x.rawContract.address.toLowerCase(), q: (s * Number(BigInt(x.rawContract.value))) / 10 ** dec, dec }); }
      else o.nat = (o.nat || 0) + s * x.value;
      n++;
    }
    say(n); tooMany(n);
    if (stop) break;
    pageKey = r.pageKey;
  }
  // transfers don't include gas, so ask for it on the ones this wallet sent
  const txs0 = Object.entries(raw).filter(([, x]) => (x.nat || 0) < 0 || x.tok.some((k) => k.q < 0));
  for (const [id, x] of txs0) { const g = await rpc("eth_getTransactionReceipt", [id]); if (g?.from?.toLowerCase() === me) { x.gas = (parseInt(g.gasUsed, 16) * parseInt(g.effectiveGasPrice, 16) + parseInt(g.l1Fee || "0x0", 16)) / 1e18; x.nat = (x.nat || 0) - x.gas; } }
  const txs = finishEvm(E, raw, coinAt), bal = { [E.coin]: parseInt(await rpc("eth_getBalance", [a, "latest"]), 16) / 1e18 };
  return { txs, bal, dec: Object.fromEntries(Object.values(raw).flatMap((x) => x.tok.map((k) => [k.c, k.dec]))), tokenBal: async (c, dec) => Number(BigInt((await rpc("alchemy_getTokenBalances", [a, [c]])).tokenBalances[0].tokenBalance || "0x0")) / 10 ** dec };
}
// HYPE bought on Hyperliquid itself, with the exact price paid
async function hyperliquid(a, { since, known, say }) {
  const api = "https://api.hyperliquid.xyz/info", ask = (type, o) => get(api, { body: { type, user: a, ...o } }), txs = {};
  const [fills, moves, spot, stake, rewards] = [await ask("userFills"), await ask("userNonFundingLedgerUpdates", { startTime: Math.floor(since * 1000) }), await ask("spotClearinghouseState"), await ask("delegatorSummary"), await ask("delegatorRewards")];
  const slices = ((await ask("userTwapSliceFills")) || []).map((x) => x.fill); // scheduled orders are listed separately
  const seenFill = new Set();
  for (const f of [...(fills || []), ...slices]) if (!seenFill.has(f.tid) && seenFill.add(f.tid) && ["@107", "@207", "@232", "@255"].includes(f.coin) && f.time / 1000 >= since) {
    const id = "hl" + f.tid, s = f.side === "B" ? 1 : -1, fee = +f.fee, inHype = f.feeToken === "HYPE";
    if (known(id)) continue;
    put(txs, id, f.time / 1000, "hyperliquid", s * f.sz - (inHype ? fee : 0)); put(txs, id, f.time / 1000, "usd", -s * f.sz * f.px - (inHype ? 0 : fee));
  }
  const me = a.toLowerCase();
  for (const m of moves || []) {
    const d = m.delta, id = m.hash, t = m.time / 1000;
    if (known(id) || d.token !== "HYPE") continue;
    if (d.type === "spotGenesis") put(txs, id, t, "hyperliquid", +d.amount);
    else if (d.type === "spotTransfer" || d.type === "send") {
      const from = d.user?.toLowerCase() === me, to = d.destination?.toLowerCase() === me;
      if (from !== to) put(txs, id, t, "hyperliquid", to ? +d.amount : -d.amount - (d.feeToken === "HYPE" ? +d.fee || 0 : 0) - (+d.nativeTokenFee || 0));
    }
  }
  // staking pays a little every day; one entry a month keeps the list readable
  const months = {};
  for (const r of rewards || []) if (r.time / 1000 >= since) { const k = new Date(r.time).toISOString().slice(0, 7); (months[k] ??= { t: 0, q: 0 }).q += +r.totalAmount; months[k].t = Math.max(months[k].t, r.time / 1000); }
  for (const [k, r] of Object.entries(months)) put(txs, "hlstake" + k, r.t, "hyperliquid", r.q);
  say(Object.keys(txs).length);
  return { txs, bal: { hyperliquid: +(spot?.balances?.find((b) => b.coin === "HYPE")?.total || 0) + +(stake?.delegated || 0) + +(stake?.undelegated || 0) + +(stake?.totalPendingWithdrawal || 0) } };
}

// ---------- which network is this address on? ----------
export const NETWORKS = {
  solana: { name: "Solana", needsKey: true, tx: "https://solscan.io/tx/" },
  evm: { name: "Ethereum & co", tx: "" },
  bitcoin: { name: "Bitcoin", tx: "https://mempool.space/tx/", read: esplora("https://blockstream.info/api", "bitcoin") },
  litecoin: { name: "Litecoin", tx: "https://litecoinspace.org/tx/", read: esplora("https://litecoinspace.org/api", "litecoin") },
  xrp: { name: "XRP", tx: "https://xrpscan.com/tx/", read: xrp },
  stellar: { name: "Stellar", tx: "https://stellar.expert/explorer/public/op/", read: xlm },
  hedera: { name: "Hedera", tx: "https://hashscan.io/mainnet/transaction/", read: hbar },
  dogecoin: { name: "Dogecoin", tx: "https://blockchair.com/dogecoin/transaction/", read: doge },
  tron: { name: "Tron", tx: "https://tronscan.org/#/transaction/", read: tron },
  sui: { name: "Sui", tx: "https://suiscan.xyz/mainnet/tx/", read: sui },
  ton: { name: "TON", tx: "https://tonviewer.com/transaction/", read: ton },
  algorand: { name: "Algorand", tx: "https://allo.info/tx/", read: algo },
  zcash: { name: "Zcash", tx: "https://blockchair.com/zcash/transaction/", read: zec },
  bch: { name: "Bitcoin Cash", tx: "https://blockchair.com/bitcoin-cash/transaction/", read: bch },
};
export function detect(a) {
  const b58 = "[1-9A-HJ-NP-Za-km-z]";
  const rules = [["sui", /^0x[0-9a-f]{64}$/i], ["evm", /^0x[0-9a-f]{40}$/i], ["bitcoin", /^bc1[02-9ac-hj-np-z]{11,71}$/i], ["litecoin", /^ltc1[02-9ac-hj-np-z]{11,71}$/i], ["bch", /^(bitcoincash:)?[qp][0-9a-z]{41}$/], ["stellar", /^G[A-Z2-7]{55}$/], ["algorand", /^[A-Z2-7]{58}$/], ["ton", /^([UE]Q[\w-]{46}|0:[0-9a-f]{64})$/i], ["hedera", /^0\.0\.\d+$/], ["zcash", /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/],
    ["tron", new RegExp(`^T${b58}{33}$`)], ["xrp", new RegExp(`^r${b58}{24,34}$`)], ["dogecoin", new RegExp(`^[DA9]${b58}{33}$`)], ["litecoin", new RegExp(`^[LM]${b58}{33}$`)], ["bitcoin", new RegExp(`^[13]${b58}{25,34}$`)], ["solana", new RegExp(`^${b58}{36,44}$`)]];
  return rules.find(([, r]) => r.test(a))?.[0] ?? null;
}

// Everything on one address (an 0x address covers several networks at once)
export async function readAddress(net, a, opt) {
  if (net !== "evm") return [{ part: net, link: NETWORKS[net].tx, ...(await NETWORKS[net].read(net === "bch" ? a.replace("bitcoincash:", "") : a, opt)) }];
  const jobs = [["hyperliquid", "https://app.hyperliquid.xyz/explorer/tx/", () => hyperliquid(a, opt)]];
  for (const E of EVM) if (E.scan || opt.key) jobs.push([E.net, E.tx, () => (E.scan ? evmScan(E, a, opt) : evmAlchemy(E, a, opt)), E]);
  return Promise.all(jobs.map(async ([part, link, f, E]) => {
    try { return { part, link, E, ...(await f()) }; }
    catch (e) { if (e.tooBig) throw e; return { part, error: e.message }; }
  }));
}
