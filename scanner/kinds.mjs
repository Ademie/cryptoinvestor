#!/usr/bin/env node
// Runs on GitHub with the memecoin scan. Writes kinds.json for the site: which types each
// coin belongs to, and the biggest coins of each type (for the size comparison).
// Looked up here, slowly, so the page doesn't have to wait on CoinGecko's request limit.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { KINDS } from "../js/compare.js";
import { isPeer } from "../js/data.js";

const DIR = dirname(fileURLToPath(import.meta.url)), GAP = 13_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (r.ok) return await r.json();
      throw new Error(`HTTP ${r.status}`);
    } catch (e) { if (i === 4) throw e; await sleep(35_000); }
  }
}

// any failure stops here without writing, so the site keeps the last complete file
const peers = {}, of = {};
for (const [name, id] of KINDS) {
  const rows = await get(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=${id}&order=market_cap_desc&per_page=250&page=1`);
  if (!Array.isArray(rows) || !rows.length) throw new Error(`no coins for ${name}`);
  const good = rows.filter((c) => c.market_cap > 0 && isPeer(c));
  peers[id] = good.slice(0, 40).map((c) => ({ id: c.id, name: c.name, market_cap: c.market_cap }));
  for (const c of good) (of[c.id] ??= []).push(id);
  await sleep(GAP);
}
writeFileSync(join(DIR, "kinds.json"), JSON.stringify({ at: new Date().toISOString(), peers, of }));
console.log(`kinds: ${Object.keys(of).length} coins in ${KINDS.length} types`);
