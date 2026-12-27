#!/usr/bin/env node
// Hourly job: run the screen, compare the buy zone with the last run, and message
// Telegram about coins that entered or left it.
//
//   node telegram/alerts.mjs            normal run (scheduled hourly by setup.mjs)
//   node telegram/alerts.mjs --dry-run  print the messages instead of sending; saves nothing
//   node telegram/alerts.mjs --summary  send the current buy-zone list now
//   node telegram/alerts.mjs --dry-run --test-hot   preview the exit alert with a simulated hot market
//
//   (or --test-break for the second step)
//
// Also the two-step bull-run exit alert. The signal itself is worked out on GitHub every
// 6 hours (scanner/exit.mjs) and read from the website, so both always agree.

import { CONFIG, STATE, readJSON, writeJSON, send, esc, money, stamp } from "./common.mjs";
import { runScreen } from "../js/pipeline.js";
import { fetchCoinInfo } from "../js/data.js";
import { SIGNALS, SIGNAL_RULES, GATE_KEYS } from "../js/accumulation.js";

const DRY = process.argv.includes("--dry-run");
const SUMMARY = process.argv.includes("--summary");
const TEST_HOT = process.argv.includes("--test-hot");
const TEST_BREAK = process.argv.includes("--test-break");
const APP_URL = "https://ademie.github.io/cryptoinvestor/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = readJSON(CONFIG);
if (!cfg && !DRY) {
  console.error(`${stamp()} Not set up yet. Run: node telegram/setup.mjs`);
  process.exit(1);
}
const size = cfg?.size ?? 50;
const out = async (text) => {
  if (DRY) console.log(`\n----- message -----\n${text.replace(/<[^>]+>/g, "")}`);
  else await send(cfg, text);
};

const tag = (r) => `<b>${esc(r.coin.name)}</b> (${esc(r.coin.symbol.toUpperCase())})`;

async function enteredMessage(r) {
  const a = r.acc;
  let info = null;
  try { info = await fetchCoinInfo(r.coin.id); } catch { /* optional */ }
  const lines = [
    `🟢 ${tag(r)} entered the <b>buy zone</b>`,
    `${money(r.price)} · score ${Math.round(a.score)}/100 · #${r.coin.market_cap_rank} by market cap`,
    "",
    ...a.reasons.slice(0, 4).map((x) => `✓ ${esc(x.text)}`),
    ...a.risks.slice(0, 2).map((x) => `⚠️ ${esc(x.text)}`),
  ];
  const links = [];
  if (info?.twitter) links.push(`<a href="https://x.com/${encodeURIComponent(info.twitter)}">𝕏 @${esc(info.twitter)}</a>`);
  if (info?.website) links.push(`<a href="${esc(info.website)}">Website</a>`);
  if (info?.lastPush) {
    const d = Math.floor((Date.now() - new Date(info.lastPush)) / 86_400_000);
    links.push(d <= 14 ? `🛠 code updated ${d === 0 ? "today" : `${d}d ago`}` : `code updated ${d}d ago`);
  }
  if (links.length) lines.push("", links.join(" · "));
  return lines.join("\n");
}

function leftMessage(r) {
  const a = r.acc;
  const failed = GATE_KEYS.map((k, i) => (!a.gates[k] ? SIGNAL_RULES[i] : null)).filter(Boolean);
  return [
    `🔻 ${tag(r)} left the buy zone: now <b>${SIGNALS[a.signal].label}</b>`,
    `${money(r.price)} · score ${Math.round(a.score)}/100`,
    ...failed.slice(0, 2).map((t) => `✕ No longer: ${esc(t.charAt(0).toLowerCase() + t.slice(1))}`),
  ].join("\n");
}

const hotList = (m) => m.indicators.filter((k) => k.hot).map((k) => `• ${esc(k.name)}: ${k.value}${k.unit} (hot from ${k.at}${k.unit})`);
const warnMessage = (m) => [
  "🟠 <b>Early warning: the market is running hot.</b>", "",
  `${m.hot} of ${m.indicators.length} market-top indicators are hot while Bitcoin is near its record high:`, ...hotList(m), "",
  "This is step 1 of 2. In past cycles it often came close to a top, but in 2020 it came 6 to 12 months early. The exit signal is step 2, when the uptrend breaks.", "",
  `Nothing has been sold: the decision is yours.\nDetails: ${APP_URL}`,
].join("\n");
const breakMessage = () => [
  "🔴 <b>Exit signal: the bull run's uptrend has broken.</b>", "",
  "After running hot, Bitcoin has closed below its 200-day average 5 days in a row.", "",
  "Your plan says: sell most of your memecoins when the bull run ends. By this point in past cycles, altcoins were already 24–56% below their highs, and in 4 of 5 cases they were lower still a year later. The other time (July 2024) was a false alarm.", "",
  `Nothing has been sold: the decision is yours.\nDetails: ${APP_URL}`,
].join("\n");

// Returns what to remember; sends a message only when a new step happens.
async function exitAlerts(state) {
  const seen = { warnedOn: state?.exit?.warnedOn ?? null, brokeOn: state?.exit?.brokeOn ?? null, staleOn: state?.exit?.staleOn ?? null };
  const first = !state?.exit;
  let m;
  try {
    const res = await fetch(`${APP_URL}market.json?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    m = await res.json();
  } catch (e) {
    console.log(`${stamp()} exit signal unavailable: ${e.message}`);
    return state?.exit; // unchanged; try again next hour
  }
  if (TEST_HOT) { for (const k of ["breadth", "fng"]) Object.assign(m.indicators.find((x) => x.key === k), { hot: true, value: k === "fng" ? 92 : 86 }); Object.assign(m, { hot: 2, warnedOn: "test" }); }
  if (TEST_BREAK) m.brokeOn = "test";
  const hours = (Date.now() - Date.parse(m.ranAt)) / 3.6e6;
  if (hours > 48) {
    if (!seen.staleOn) await out(`⚠️ The bull-run exit signal hasn't updated for ${Math.round(hours / 24)} days, so don't rely on it until this is fixed. Check: https://github.com/Ademie/cryptoinvestor/actions`);
    return { ...seen, staleOn: m.ranAt };
  }
  // the very first run only remembers past events, unless a warning is active right now
  if (m.warnedOn && m.warnedOn !== seen.warnedOn) await out(warnMessage(m));
  if (m.brokeOn && m.brokeOn !== seen.brokeOn && (!first || TEST_BREAK)) await out(breakMessage());
  console.log(`${stamp()} exit signal: ${m.hot}/${m.indicators.length} hot, stage ${m.stage}`);
  return { warnedOn: m.warnedOn, brokeOn: m.brokeOn, staleOn: null };
}

function summaryMessage(buys, header) {
  const list = buys
    .sort((x, y) => y.acc.score - x.acc.score)
    .map((r) => `• ${esc(r.coin.name)} (${esc(r.coin.symbol.toUpperCase())}) ${money(r.price)}, score ${Math.round(r.acc.score)}`);
  return [header, "", ...(list.length ? list : ["Nothing passes every rule right now."]), "", `Details: ${APP_URL}`].join("\n");
}

async function main() {
  const { results } = await runScreen(size);
  if (results.length < 10) throw new Error(`only ${results.length} coins could be checked; skipping this run`);
  const buys = results.filter((r) => r.acc.signal === "buy");
  const state = readJSON(STATE);

  if (SUMMARY) {
    await out(summaryMessage(buys, `📋 <b>Buy zone right now (${buys.length})</b>`));
    return;
  }

  const exit = await exitAlerts(state);

  if (!state?.ids) {
    await out(summaryMessage(buys, `✅ <b>Buy-zone alerts are on.</b> I'll check every hour and message you when a coin enters or leaves the buy zone.\n\n<b>In the buy zone today (${buys.length}):</b>`));
  } else {
    const prev = new Set(state.ids), cur = new Set(buys.map((r) => r.coin.id));
    const entered = buys.filter((r) => !prev.has(r.coin.id));
    const left = results.filter((r) => prev.has(r.coin.id) && !cur.has(r.coin.id));
    for (const r of entered) { await out(await enteredMessage(r)); await sleep(2500); }
    if (left.length) await out(left.map(leftMessage).join("\n\n"));
    console.log(`${stamp()} checked ${results.length} coins · buy zone ${buys.length} · entered ${entered.length} · left ${left.length}`);
  }
  if (!DRY) writeJSON(STATE, { ids: buys.map((r) => r.coin.id), t: Date.now(), failures: 0, exit });
}

main().catch(async (e) => {
  console.error(`${stamp()} check failed: ${e.message}`);
  if (DRY || !cfg) process.exit(1);
  // tell the user once if checks have been failing for ~6 hours in a row
  const state = readJSON(STATE, {});
  const failures = (state.failures ?? 0) + 1;
  writeJSON(STATE, { ...state, failures });
  if (failures === 6) {
    await send(cfg, `⚠️ Buy-zone checks have failed 6 times in a row (last error: ${esc(e.message)}). I'll keep trying every hour.`).catch(() => {});
  }
  process.exit(1);
});
