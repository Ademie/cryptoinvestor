#!/usr/bin/env node
// One-time setup for Telegram buy-zone alerts.
//
//   node telegram/setup.mjs              connect your bot and start hourly checks
//   node telegram/setup.mjs --status     is it running? last log lines
//   node telegram/setup.mjs --test       send a test message
//   node telegram/setup.mjs --uninstall  stop the hourly checks and forget the bot

import { createInterface } from "node:readline";
import { writeFileSync, existsSync, rmSync, readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { DIR, CONFIG, STATE, LOG, LABEL, readJSON, writeJSON, tg, send } from "./common.mjs";

const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const DOMAIN = `gui/${userInfo().uid}`;
const arg = (f) => process.argv.includes(f);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const launchctl = (...a) => execFileSync("launchctl", a, { stdio: "pipe" }).toString();

function ask(question, hidden = false) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
  return new Promise((res) => rl.question(question, (a) => { rl.close(); if (hidden) console.log(); res(a.trim()); }));
}

function unload() {
  try { launchctl("bootout", `${DOMAIN}/${LABEL}`); } catch { /* not loaded */ }
}

function install() {
  mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${process.execPath}</string>
    <string>${join(DIR, "alerts.mjs")}</string>
  </array>
  <key>WorkingDirectory</key><string>${join(DIR, "..")}</string>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
`;
  unload();
  writeFileSync(PLIST, plist);
  launchctl("bootstrap", DOMAIN, PLIST);
}

async function findChat(token, username) {
  console.log(`\n2) Open https://t.me/${username} on your phone or computer and press START (or send it any message).`);
  console.log("   Waiting for your message (up to 5 minutes)…");
  const until = Date.now() + 5 * 60_000;
  let offset = 0;
  while (Date.now() < until) {
    const updates = await tg(token, "getUpdates", { offset, timeout: 25, allowed_updates: ["message"] });
    for (const u of updates) {
      offset = u.update_id + 1;
      const chat = u.message?.chat;
      if (chat) {
        await tg(token, "getUpdates", { offset, timeout: 0 }); // mark as read
        return chat;
      }
    }
  }
  return null;
}

async function setup() {
  console.log("Telegram buy-zone alerts: setup\n");
  console.log("1) In Telegram, open @BotFather, send /newbot and follow the steps.");
  console.log("   BotFather replies with a token that looks like 123456789:ABCdef…\n");
  const token = await ask("   Paste the token here (it stays hidden, and is saved only on this Mac): ", true);
  let me;
  try { me = await tg(token, "getMe"); }
  catch (e) { console.error(`\nThat token didn't work (${e.message}). Check it and run setup again.`); process.exit(1); }
  console.log(`   ✓ Found your bot: @${me.username}`);

  const chat = await findChat(token, me.username);
  if (!chat) { console.error("\nNo message arrived. Run setup again and press START in the bot chat."); process.exit(1); }
  const cfg = { token, chatId: chat.id, size: readJSON(CONFIG)?.size ?? 50 };
  writeJSON(CONFIG, cfg, true);
  await send(cfg, "👋 Connected! You'll get a message here when a coin enters or leaves the buy zone. The first check runs right now.");
  console.log(`   ✓ Connected to ${chat.first_name ?? chat.title ?? "your chat"}. Check Telegram for a hello message.`);

  rmSync(STATE, { force: true }); // start fresh: first run sends today's buy-zone list
  install();
  console.log("\n3) ✓ Hourly checks are scheduled. The first one is running now; its message arrives in about a minute.");
  console.log("   Checks run while your Mac is on. If it was asleep, the check runs when it wakes.");
  console.log("\n   Status:     node telegram/setup.mjs --status");
  console.log("   Turn off:   node telegram/setup.mjs --uninstall");
}

async function status() {
  const cfg = readJSON(CONFIG);
  console.log(cfg ? "Bot: connected" : "Bot: not set up (run node telegram/setup.mjs)");
  let running = false;
  try { launchctl("print", `${DOMAIN}/${LABEL}`); running = true; } catch { /* not loaded */ }
  console.log(`Hourly checks: ${running ? "scheduled" : "not scheduled"}`);
  const st = readJSON(STATE);
  if (st?.t) console.log(`Last successful check: ${new Date(st.t).toLocaleString()} · ${st.ids.length} coins in the buy zone`);
  if (existsSync(LOG)) console.log("\nRecent log:\n" + readFileSync(LOG, "utf8").trim().split("\n").slice(-8).join("\n"));
}

if (arg("--uninstall")) {
  unload();
  rmSync(PLIST, { force: true });
  rmSync(CONFIG, { force: true });
  rmSync(STATE, { force: true });
  console.log("Stopped hourly checks and removed the bot settings. (To delete the bot itself, use /deletebot in @BotFather.)");
} else if (arg("--status")) {
  await status();
} else if (arg("--test")) {
  const cfg = readJSON(CONFIG);
  if (!cfg) { console.error("Not set up yet: run node telegram/setup.mjs"); process.exit(1); }
  await send(cfg, "🔔 Test message from your crypto screener. Alerts are working.");
  console.log("Sent. Check Telegram.");
} else {
  await setup();
}
