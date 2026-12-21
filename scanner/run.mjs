#!/usr/bin/env node
// Scheduled memecoin watchlist: run the scan, compare with earlier runs, and send
// Telegram alerts. Read-only: it never buys or sells anything.
//
//   node run.mjs              scan + alerts (what the schedule runs)
//   node run.mjs --dry-run    print the messages instead of sending; saves nothing
//   node run.mjs --no-scan    reuse the last scan's results (for testing)
//   node run.mjs --install    run every 6 hours on this Mac (and on wake)
//   node run.mjs --status     schedule status and recent log
//   node run.mjs --uninstall  stop the schedule
//
// Alerts: at most 3 newly passing coins per day; a "dropped off" note when a coin
// on the watchlist fails a rule. Uses the bot set up for the buy-zone alerts.

import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { homedir, userInfo } from "node:os";

const DIR = dirname(fileURLToPath(import.meta.url));
const BOT_CONFIG = "/Users/Shared/crypto/telegram/config.json"; // existing private bot settings
const ALERTS = join(DIR, "alerts.json");
const LOG = join(DIR, "run.log");
const LABEL = "com.crypto-screener.memecoin";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const DOMAIN = `gui/${userInfo().uid}`;
const MAX_PER_DAY = 3;
const EVERY_HOURS = 6;

const arg = (f) => process.argv.includes(f);
const DRY = arg("--dry-run");
const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const readJSON = (f, d = null) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const usd = (x) => (x == null ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}k` : `$${Number(x).toFixed(0)}`);
const launchctl = (...a) => execFileSync("launchctl", a, { stdio: "pipe" }).toString();

// ---------------- schedule management ----------------
if (arg("--install")) {
  mkdirSync(dirname(PLIST), { recursive: true });
  writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${process.execPath}</string><string>${join(DIR, "run.mjs")}</string></array>
  <key>WorkingDirectory</key><string>${DIR}</string>
  <key>StartInterval</key><integer>${EVERY_HOURS * 3600}</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
`);
  try { launchctl("bootout", `${DOMAIN}/${LABEL}`); } catch { /* not loaded */ }
  launchctl("bootstrap", DOMAIN, PLIST);
  console.log(`Scheduled: every ${EVERY_HOURS} hours (first run starting now). Log: ${LOG}`);
  process.exit(0);
}
if (arg("--uninstall")) {
  try { launchctl("bootout", `${DOMAIN}/${LABEL}`); } catch { /* not loaded */ }
  rmSync(PLIST, { force: true });
  console.log("Schedule stopped. Watchlist history is kept.");
  process.exit(0);
}
if (arg("--status")) {
  let on = false;
  try { launchctl("print", `${DOMAIN}/${LABEL}`); on = true; } catch { /* not loaded */ }
  const a = readJSON(ALERTS, {});
  console.log(`Schedule: ${on ? `on, every ${EVERY_HOURS} hours` : "off"}`);
  console.log(`Last run: ${a.lastRun ?? "never"}`);
  console.log(`Watchlist: ${(a.watchlist || []).length} coins`);
  if (existsSync(LOG)) console.log("\nRecent log:\n" + readFileSync(LOG, "utf8").trim().split("\n").slice(-8).join("\n"));
  process.exit(0);
}

// ---------------- telegram ----------------
const bot = readJSON(BOT_CONFIG);
if (!bot && !DRY) {
  console.error(`${stamp()} No Telegram bot set up. Run: node /Users/Shared/crypto/telegram/setup.mjs`);
  process.exit(1);
}
async function send(text) {
  if (DRY) { console.log(`\n----- message -----\n${text.replace(/<[^>]+>/g, "")}`); return; }
  const res = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: bot.chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram: ${j.description || res.status}`);
}

// ---------------- messages ----------------
function links(c) {
  return [
    `<a href="https://dexscreener.com/solana/${c.mint}">DexScreener</a>`,
    `<a href="https://rugcheck.xyz/tokens/${c.mint}">RugCheck</a>`,
    c.twitter ? `<a href="${esc(c.twitter)}">X</a>` : null,
  ].filter(Boolean).join(" · ");
}
function coinMessage(c, rank) {
  const kind = c.list === 1 ? "established memecoin" : "new coin that survived its launch";
  const keyRules = c.checks.filter((k) => k.kind !== "info" && k.kind !== "warning" && k.kind !== "bonus" && k.pass).slice(0, 4);
  const warnings = c.checks.filter((k) => k.kind === "warning" || (k.kind === "info" && /insider/i.test(k.rule) && !/none detected/.test(k.value)));
  const bonuses = c.checks.filter((k) => k.kind === "bonus");
  return [
    `🟢 <b>${esc(c.name)}</b> (${esc(c.symbol)}) passed every memecoin rule${rank ? ` · ${rank}` : ""}`,
    `${kind} · market value ${usd(c.mcap)} · liquidity ${usd(c.liq)}${c.age ? ` · ${Math.round(c.age)} days old` : ""}`,
    "",
    ...keyRules.map((k) => `✓ ${esc(k.rule)}: ${esc(k.value)}`),
    ...bonuses.map((k) => `★ ${esc(k.rule)}`),
    ...warnings.map((k) => `⚠️ ${esc(k.rule)}: ${esc(k.value)}`),
    "",
    links(c),
    "<i>Passing the rules means worth a closer look, not a buy signal.</i>",
  ].join("\n");
}
function droppedMessage(list) {
  return [
    `🔻 <b>Dropped off the memecoin watchlist</b>`,
    ...list.map((c) => `• ${esc(c.name)} (${esc(c.symbol)}): ${c.failed.slice(0, 2).map((f) => `${esc(f.rule)} (${esc(f.value)})`).join("; ")}`),
  ].join("\n");
}

// rank new passes: established before new, then bonuses, then liquidity
const rankKey = (c) => [c.list, -c.checks.filter((k) => k.kind === "bonus").length, -(c.liq || 0)];
const byRank = (a, b) => { const x = rankKey(a), y = rankKey(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

// ---------------- main ----------------
try {
  if (!arg("--no-scan")) {
    console.log(`${stamp()} scanning…`);
    execFileSync(process.execPath, [join(DIR, "scan.mjs")], { cwd: DIR, stdio: ["ignore", "ignore", "inherit"], timeout: 40 * 60_000 });
  }
  execFileSync(process.execPath, [join(DIR, "report.mjs")], { cwd: DIR, stdio: "ignore" });
  const { coins } = readJSON(join(DIR, "results.json"));
  const state = { alerted: {}, sentByDay: {}, watchlist: null, ...readJSON(ALERTS, {}) };
  const today = new Date().toISOString().slice(0, 10);
  const passing = coins.filter((c) => c.label === "PASS");
  const passingIds = new Set(passing.map((c) => c.mint));

  if (state.watchlist == null) {
    // first run: send the starting watchlist instead of individual alerts
    const lines = passing.sort(byRank).map((c) => `• <b>${esc(c.name)}</b> (${esc(c.symbol)}) · ${c.list === 1 ? "established" : "new"} · ${usd(c.mcap)} · <a href="https://dexscreener.com/solana/${c.mint}">chart</a>`);
    await send([
      `🐸 <b>Memecoin watchlist is on.</b> I'll scan every ${EVERY_HOURS} hours and send up to ${MAX_PER_DAY} newly passing coins a day, plus a note when a coin drops off.`,
      "",
      `<b>Passing your rules today (${passing.length}):</b>`,
      ...(lines.length ? lines : ["None right now."]),
      "",
      "<i>Passing the rules means worth a closer look, not a buy signal.</i>",
    ].join("\n"));
    for (const c of passing) state.alerted[c.mint] = today;
  } else {
    const before = new Set(state.watchlist);
    const fresh = passing.filter((c) => !before.has(c.mint)).sort(byRank);
    const sentToday = state.sentByDay[today] || [];
    const room = Math.max(0, MAX_PER_DAY - sentToday.length);
    const toSend = fresh.filter((c) => !sentToday.includes(c.mint)).slice(0, room);
    for (const c of toSend) {
      await send(coinMessage(c));
      sentToday.push(c.mint);
      state.alerted[c.mint] = today;
    }
    const waiting = fresh.length - toSend.length;
    if (waiting > 0 && toSend.length) await send(`➕ ${waiting} more coin${waiting > 1 ? "s" : ""} newly passed today. They stay on the watchlist (see report.html) and will be sent on the coming days if they keep passing.`);
    state.sentByDay = { [today]: sentToday }; // only today's count matters
    const dropped = coins.filter((c) => before.has(c.mint) && !passingIds.has(c.mint));
    if (dropped.length) await send(droppedMessage(dropped));
    console.log(`${stamp()} passing ${passing.length} · new ${fresh.length} · sent ${toSend.length} · dropped ${dropped.length}`);
  }
  // coins that passed before but weren't alerted (daily cap) stay "new" until sent
  state.watchlist = passing.filter((c) => state.alerted[c.mint]).map((c) => c.mint);
  state.lastRun = stamp();
  state.failures = 0;
  if (!DRY) writeFileSync(ALERTS, JSON.stringify(state, null, 2));
} catch (e) {
  console.error(`${stamp()} run failed: ${e.message}`);
  if (!DRY && bot) {
    const st = readJSON(ALERTS, {});
    st.failures = (st.failures || 0) + 1;
    if (st.failures === 4) await send(`⚠️ The memecoin scan has failed 4 times in a row (last error: ${esc(e.message)}). It will keep trying.`).catch(() => {});
    writeFileSync(ALERTS, JSON.stringify(st, null, 2));
  }
  process.exit(1);
}
