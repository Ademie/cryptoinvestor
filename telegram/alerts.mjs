#!/usr/bin/env node
// Hourly job: run the screen, compare the buy zone with the last run, and message
// Telegram about coins that entered or left it.
//
//   node telegram/alerts.mjs            normal run (scheduled hourly by setup.mjs)
//   node telegram/alerts.mjs --dry-run  print the messages instead of sending; saves nothing
//   node telegram/alerts.mjs --summary  send the current buy-zone list now
//   node telegram/alerts.mjs --dry-run --test-hot   preview the exit alert with a simulated hot market
//
// Also the end-of-bull-run exit alert from the basket plan: one message when the
// market runs hot (over 80% of coins above their 200-day average, or Bitcoin's Mayer
// multiple above 2.4). It re-arms only after the market cools (under 60% and under 2.0).

import { CONFIG, STATE, readJSON, writeJSON, send, esc, money, stamp } from "./common.mjs";
import { runScreen } from "../js/pipeline.js";
import { fetchCoinInfo } from "../js/data.js";
import { SIGNALS, SIGNAL_RULES } from "../js/accumulation.js";
import { marketRegime } from "../js/scoring.js";

const DRY = process.argv.includes("--dry-run");
const SUMMARY = process.argv.includes("--summary");
const TEST_HOT = process.argv.includes("--test-hot");
const HOT = { breadth: 80, mayer: 2.4 };
const COOL = { breadth: 60, mayer: 2.0 };
const APP_URL = "https://ademie.github.io/cryptoinvestor/";
const GATE_KEYS = ["score", "rank", "history", "recovery", "notDead", "notKnife"];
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

function hotMessage(reg) {
  const why = [];
  if (reg.breadth > HOT.breadth) why.push(`${reg.breadth.toFixed(0)}% of the top coins are above their 200-day average (signal: over ${HOT.breadth}%)`);
  if (reg.btcMayer > HOT.mayer) why.push(`Bitcoin's Mayer multiple is ${reg.btcMayer.toFixed(2)} (signal: over ${HOT.mayer})`);
  return [
    "🚨 <b>The market is running hot: your agreed exit signal has tripped.</b>",
    "",
    ...why.map((w) => `• ${esc(w)}`),
    "",
    "Your basket plan says: sell most of your memecoins now and keep a small moon bag only if you want to. Memecoins have usually fallen 80–95% after past cycle peaks.",
    "",
    "Nothing has been sold: the decision is yours. Signals like this have marked past tops but can fire early or late.",
    `Details: ${APP_URL}`,
  ].join("\n");
}

function summaryMessage(buys, header) {
  const list = buys
    .sort((x, y) => y.acc.score - x.acc.score)
    .map((r) => `• ${esc(r.coin.name)} (${esc(r.coin.symbol.toUpperCase())}) ${money(r.price)}, score ${Math.round(r.acc.score)}`);
  return [header, "", ...(list.length ? list : ["Nothing passes every rule right now."]), "", `Details: ${APP_URL}`].join("\n");
}

async function main() {
  const { results, global, universe } = await runScreen(size);
  if (results.length < 10) throw new Error(`only ${results.length} coins could be checked; skipping this run`);
  const buys = results.filter((r) => r.acc.signal === "buy");
  const state = readJSON(STATE);

  // ---- end-of-bull-run exit alert ----
  const btc = results.find((r) => r.coin.symbol.toLowerCase() === "btc");
  const reg = { ...marketRegime(results, btc, global, universe) };
  if (TEST_HOT) Object.assign(reg, { breadth: 86, btcMayer: 2.55 });
  const hotNow = (reg.breadth ?? 0) > HOT.breadth || (reg.btcMayer ?? 0) > HOT.mayer;
  const coolNow = (reg.breadth ?? 0) < COOL.breadth && (reg.btcMayer ?? 0) < COOL.mayer;
  let hotAlerted = state?.hotAlerted ?? null;
  if (hotNow && !hotAlerted) {
    await out(hotMessage(reg));
    hotAlerted = new Date().toISOString().slice(0, 10);
  } else if (hotAlerted && coolNow) {
    await out("🧊 The market has cooled down again (under 60% of coins in uptrends, Mayer multiple under 2.0). The end-of-bull-run exit alert is re-armed for the next cycle.");
    hotAlerted = null;
  }
  console.log(`${stamp()} market: ${reg.breadth?.toFixed(0)}% above 200-day, BTC Mayer ${reg.btcMayer?.toFixed(2)}${hotAlerted ? " (exit alert sent " + hotAlerted + ")" : ""}`);

  if (SUMMARY) {
    await out(summaryMessage(buys, `📋 <b>Buy zone right now (${buys.length})</b>`));
    return;
  }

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
  if (!DRY) writeJSON(STATE, { ids: buys.map((r) => r.coin.id), t: Date.now(), failures: 0, hotAlerted });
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
