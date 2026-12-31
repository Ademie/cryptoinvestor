// How often did coins get back to their record high, by how far away it was?
// Takes every coin the monthly test could check (3-signals.mjs), not just buy-zone ones,
// and looks at the best daily close in the 2 years after. Months under 2 years old are left out.
import fs from "node:fs";
process.chdir(new URL("./data/", import.meta.url).pathname);
const DAY = 864e5, SPAN = 2 * 365 * DAY;
const rows = JSON.parse(fs.readFileSync("rows.json")).filter((r) => !r.na);
// renamed coins, with how many new coins each old one became (as in 3-signals.mjs)
const SUCC = { MATIC: ["POL", 1], FTM: ["S", 1], EOS: ["A", 1], MKR: ["SKY", 24000], RNDR: ["RENDER", 1], TON: ["GRAM", 1], BTT: ["BTTNEW", 1000], LUNA: ["LUNC", 1], MIOTA: ["IOTA", 1] };
const K = {};
const load = (s) => (K[s] ??= fs.existsSync(`k/${s}.json`) ? JSON.parse(fs.readFileSync(`k/${s}.json`)).map((x) => ({ t: x[0], c: x[4] })) : []);
const now = load("BTC").at(-1).t;
function best(sym, t) {
  const own = load(sym), end = t + SPAN, last = own.at(-1).t;
  let b = Math.max(0, ...own.filter((x) => x.t >= t && x.t <= end).map((x) => x.c));
  const u = SUCC[sym];
  if (u && last < end) b = Math.max(b, ...load(u[0]).filter((x) => x.t > last && x.t >= t && x.t <= end).map((x) => x.c * u[1]));
  return b;
}
const old = rows.filter((r) => r.t + SPAN <= now).map((r) => ({ ...r, x: r.ath / r.entry, got: best(r.sym, r.t) / r.entry }));
const med = (a) => { a = [...a].sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0; };
const EDGES = [1, 2, 3, 5, 10, 20, Infinity];
const table = (list) => EDGES.slice(0, -1).map((lo, i) => {
  const hi = EDGES[i + 1], g = list.filter((r) => r.x >= lo && r.x < hi);
  return { from: lo, to: hi === Infinity ? null : hi, n: g.length, coins: new Set(g.map((r) => r.name)).size, reachedPct: Math.round((100 * g.filter((r) => r.got >= r.x).length) / g.length), medianBest: +med(g.map((r) => r.got)).toFixed(1) };
});
const iso = (t) => new Date(t).toISOString().slice(0, 7);
console.log(`${old.length} coin-months, ${iso(Math.min(...old.map((r) => r.t)))} to ${iso(Math.max(...old.map((r) => r.t)))}`);
console.log("All coins"); console.table(table(old));
console.log("Buy zone only"); console.table(table(old.filter((r) => r.sig === "buy")));
console.log("Starting from 2022 on"); console.table(table(old.filter((r) => r.t >= Date.UTC(2022, 0, 1))));
