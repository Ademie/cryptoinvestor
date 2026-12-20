// Shared helpers for the Telegram alert scripts.
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";


export const DIR = dirname(fileURLToPath(import.meta.url));
export const CONFIG = join(DIR, "config.json"); // bot token + chat id (private, chmod 600)
export const STATE = join(DIR, "state.json");   // last buy-zone set
export const LOG = join(DIR, "alerts.log");
export const LABEL = "com.crypto-screener.telegram";

// The web modules cache in localStorage; give Node a simple in-memory version.
if (!globalThis.localStorage) {
  const store = {};
  Object.defineProperties(store, {
    getItem: { value: (k) => (Object.keys(store).includes(k) ? store[k] : null) },
    setItem: { value: (k, v) => { store[k] = String(v); } },
    removeItem: { value: (k) => { delete store[k]; } },
  });
  globalThis.localStorage = store;
}

export const readJSON = (f, fallback = null) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : fallback);

// Market-data cache on disk (the browser uses IndexedDB). Keeps candle history
// between hourly runs, so each run downloads only new days.
const CACHE = join(DIR, "cache.json");
const kv = new Map(Object.entries((() => { try { return readJSON(CACHE, {}); } catch { return {}; } })()));
let dirty = false;
globalThis.__kvStore = {
  get: (k) => kv.get(k),
  set: (k, v) => { kv.set(k, v); dirty = true; },
  delete: (k) => { dirty = kv.delete(k) || dirty; },
};
process.on("exit", () => { if (dirty) writeFileSync(CACHE, JSON.stringify(Object.fromEntries(kv))); });
export function writeJSON(f, v, privateFile = false) {
  writeFileSync(f, JSON.stringify(v, null, 2));
  if (privateFile) chmodSync(f, 0o600);
}

export async function tg(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${method} failed: ${j.description || res.status}`);
  return j.result;
}

export const send = (cfg, text) =>
  tg(cfg.token, "sendMessage", { chat_id: cfg.chatId, text, parse_mode: "HTML", disable_web_page_preview: true });

export const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
export const money = (p) =>
  p >= 1000 ? `$${Math.round(p).toLocaleString("en-US")}` : p >= 1 ? `$${p.toFixed(2)}` : `$${p.toPrecision(3)}`;
export const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);
