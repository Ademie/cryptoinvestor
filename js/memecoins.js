// Memecoins tab: the watchlist published by the scheduled scan (memecoins.json,
// regenerated every 6 hours by the GitHub workflow running scanner/scan.mjs).
// Shows only coins that pass every rule, plus a folded "nearly passing" list.

import { memeMark, memeLine } from "./walletguide.js";
import { addTokens } from "./addresses.js";
import { byHighest } from "./multiple.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const usd = (x) => (x == null ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${Math.round(x / 1e3)}k` : `$${Math.round(x)}`);
const ago = (iso) => {
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? "less than an hour ago" : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};
const short = (rule) => rule.replace(/\s*\(.*?\)\s*/g, " ").trim(); // drop "(excl. pools…)" for compact views
const isPhone = () => matchMedia("(max-width: 560px)").matches;
const xFmt = (x) => (x >= 10 ? Math.round(x) : x.toFixed(1)) + "x";
const monthYear = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", year: "numeric" });

let data = null;
let failed = false;
let selected = null;
let scrollBefore = 0;
let rerender = () => {};

export async function loadMemes(onChange) {
  rerender = onChange;
  try {
    const res = await fetch("memecoins.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
    addTokens([...(data.coins || []), ...(data.known || [])].map((c) => c.mint || c));
  } catch {
    failed = true;
  }
  rerender();
}

// One line saying why a coin is interesting, from its own numbers
function highlight(c) {
  const val = (re) => c.checks.find((k) => re.test(k.rule))?.value;
  const parts = [];
  if (c.list === 1) {
    if (c.athDiscount != null) parts.push(`${c.athDiscount}% below its peak`);
    if (c.age != null) parts.push(`${(c.age / 365).toFixed(1)} years old`);
  } else {
    if (c.age != null) parts.push(`${c.age} days old`);
    const t = val(/different traders/);
    if (t) parts.push(t.replace(" (24h)", " today"));
  }
  const top = val(/^Top 10 holders/);
  if (top) parts.push(`top 10 wallets hold ${top}`);
  return parts.join(" · ");
}
const warnings = (c) =>
  c.checks.filter((k) => k.kind === "warning" || (k.kind === "info" && /insider/i.test(k.rule) && !/none detected/.test(k.value) && parseFloat(k.value.match(/([\d.]+)%/)?.[1] || 0) > 10));

function logo(c, size = 40) {
  return c.image
    ? `<img class="mlogo" src="${esc(c.image)}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.style.visibility='hidden'">`
    : `<span class="mlogo ph">${esc(c.symbol[0] || "?")}</span>`;
}

function card(c) {
  const tag = c.list === 1 ? `<span class="mtag t-est">Established</span>` : `<span class="mtag t-new">New coin</span>`;
  const streak = c.daysPassing > 1 ? `<span class="mtag">Passing ${c.daysPassing} days</span>` : `<span class="mtag t-fresh">Newly passing</span>`;
  const warn = warnings(c).length ? `<span class="mtag t-warn" title="${esc(warnings(c).map((w) => w.value).join("; "))}">⚠ Check warnings</span>` : "";
  return `<button class="mcard" data-meme="${esc(c.mint)}">
    ${logo(c)}
    <span class="mmain">
      <span class="mname">${esc(c.name)} <span class="muted">${esc(c.symbol)}</span>${memeMark()}</span>
      <span class="mtags">${tag}${streak}${warn}</span>
      <span class="mwhy">${esc(highlight(c))}</span>
    </span>
    <span class="mval"><b>${usd(c.mcap)}</b><small>market value</small>${c.peakX > 1.2 ? `<span class="mpeak" title="If it returned to its highest price">${xFmt(c.peakX)} to peak</span>` : ""}</span>
  </button>`;
}

function nearRow(c) {
  const miss = c.failed.map(short).join(", ");
  return `<button class="mnear" data-meme="${esc(c.mint)}">${logo(c, 28)}<span class="mname">${esc(c.name)} <span class="muted">${esc(c.symbol)}</span>${memeMark()}${c.list === 1 ? "" : ` <span class="mtag t-new">New</span>`}${c.peakX > 1.2 ? ` <small class="nearx">${xFmt(c.peakX)} to peak</small>` : ""}</span><span class="mmiss">misses: ${esc(miss)}</span></button>`;
}

const group = (title, about, coins, none) => `<h3 class="mgroup">${title} <span class="muted">${coins.length}</span></h3><p class="muted small">${coins.length ? about : none}</p><div class="mlist">${coins.map(card).join("")}</div>`;

export function renderMemes() {
  const box = document.querySelector("#memes");
  if (!data) {
    box.innerHTML = failed
      ? `<h2>Memecoins</h2><p class="sub">The memecoin watchlist isn't available right now. It's published by a scan that runs every 6 hours; try again later.</p>`
      : `<h2>Memecoins</h2><p class="sub"><span class="spinner"></span>Loading the watchlist…</p>`;
    renderMemeDetail();
    return;
  }
  const byX = localStorage.getItem("cx-sort") === "x"; // the "Sort by" choice, shared with the other tabs (js/app.js)
  const order = (list) => (byX ? byHighest(list, (c) => c.peakX) : list);
  const pass = order(data.coins.filter((c) => c.label === "PASS").sort((a, b) => b.daysPassing - a.daysPassing || a.list - b.list || (b.liq || 0) - (a.liq || 0)));
  const near = order(data.coins.filter((c) => c.label === "NEAR").sort((a, b) => (b.mcap || 0) - (a.mcap || 0)));
  box.innerHTML = `
    <div class="mhead">
      <h2>${pass.length ? `${pass.length} memecoin${pass.length > 1 ? "s" : ""} worth a closer look` : "No memecoin passes every rule right now"}</h2>
      <p class="sub">Solana memecoins that pass every rule in your plan. Scanned ${ago(data.ranAt)}, every ${data.everyHours} hours; ${data.checked.established + data.checked.new} coins checked.</p>
      <label class="sort">Sort by <select data-sort><option value="score">Longest passing</option><option value="x" ${byX ? "selected" : ""}>Highest multiplier</option></select></label>
      ${byX ? `<p class="muted small sort-note">The highest multipliers are the coins furthest below their peak. Most memecoins never get back there.</p>` : ""}
    </div>
    ${group("New memecoins", "7 to 60 days old, and still standing after their launch.", pass.filter((c) => c.list !== 1), "None pass every rule right now. The scan looks again every few hours.")}
    ${group("Established memecoins", "Over a year old, crashed, and still active.", pass.filter((c) => c.list === 1), "None pass every rule right now.")}
    ${near.length ? `<details class="mnears"><summary>${near.length} more nearly pass (miss one rule)</summary><div class="mnearlist">${near.map(nearRow).join("")}</div></details>` : ""}
    <p class="fine">Passing the rules means worth a closer look, not a buy. Most memecoins fade, so the plan spreads money over many small, equal bets.</p>`;
  renderMemeDetail();
}

function renderMemeDetail() {
  const box = document.querySelector("#meme-detail");
  const c = selected && data?.coins.find((x) => x.mint === selected);
  if (!c) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  const mark = (k) => (k.kind === "warning" ? "⚠" : k.kind === "bonus" ? "★" : k.pass === null ? "·" : k.pass ? "✓" : "✕");
  const cls = (k) => (k.kind === "warning" ? "w" : k.kind === "bonus" || k.pass ? "y" : k.pass === null ? "i" : "n");
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  box.innerHTML = `
    <div class="detail-head">
      ${logo(c, 44)}
      <h2 class="grow">${esc(c.name)} <span class="muted">${esc(c.symbol)}</span></h2>
      <span class="score ${c.label === "PASS" ? "good" : "warn"}"><b>${c.label === "PASS" ? "✓" : "1"}</b><small>${c.label === "PASS" ? "Passes" : "rule missed"}</small></span>
      <button class="close" aria-label="Close">×</button>
      <div class="detail-sub muted">${c.list === 1 ? "Established memecoin" : "New coin that survived its launch"} · market value ${usd(c.mcap)} · liquidity ${usd(c.liq)}${c.launchpad ? ` · ${esc(c.launchpad)}` : ""}</div>
    </div>
    ${memeLine()}
    ${c.peakX > 1.2 ? `<div class="mupside"><b>Back to its peak: about ${xFmt(c.peakX)} from today</b><span>Its highest price was in ${monthYear(c.peakDate)}. Most memecoins never get back to their peak, so treat this as the best case, not a target.</span></div>` : ""}
    <div class="mlinks">
      <a class="btn" href="https://dexscreener.com/solana/${esc(c.mint)}" target="_blank" rel="noopener">Chart</a>
      <a class="btn" href="https://rugcheck.xyz/tokens/${esc(c.mint)}" target="_blank" rel="noopener">RugCheck</a>
      ${c.twitter ? `<a class="btn" href="${esc(c.twitter)}" target="_blank" rel="noopener">𝕏</a>` : ""}
      <button class="btn" data-copy="${esc(c.mint)}" title="Identifies the token, so you can find the real one. Never send coins to it.">Copy token ID (don't send to it)</button>
    </div>
    <div class="mchart"><iframe title="${esc(c.symbol)} price chart" loading="lazy" src="https://dexscreener.com/solana/${esc(c.mint)}?embed=1&theme=${dark ? "dark" : "light"}&info=0&trades=0"></iframe></div>
    <h3>Your rules</h3>
    <ul class="mrules">${c.checks.map((k) => `<li class="${cls(k)}"><span class="m">${mark(k)}</span><span>${esc(short(k.rule))}</span><span class="v">${esc(k.value)}</span></li>`).join("")}</ul>
    ${c.holders?.length ? `<h3>Biggest holders</h3><p class="small muted">${c.holders.map((h) => `${h.pct}%${h.label ? ` (${esc(h.label)})` : ""}`).join(" · ")}</p>` : ""}
    <p class="fine mono">${esc(c.mint)}</p>`;
  box.querySelector(".close").onclick = (e) => { e.stopPropagation(); closeMeme(); };
}

function openMeme(mint) {
  if (isPhone() && !selected) scrollBefore = window.scrollY;
  selected = mint;
  renderMemeDetail();
  document.body.classList.toggle("sheet-open", isPhone());
  const box = document.querySelector("#meme-detail");
  if (isPhone()) box.scrollTop = 0;
  else box.scrollIntoView({ behavior: "smooth", block: "start" });
}
function closeMeme() {
  selected = null;
  renderMemeDetail();
  if (isPhone()) { document.body.classList.remove("sheet-open"); window.scrollTo(0, scrollBefore); }
}
export const closeMemeDetail = () => { if (selected) closeMeme(); };

document.addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copy); copy.textContent = "Copied ✓"; }
    catch { copy.textContent = "Copy failed"; }
    setTimeout(() => (copy.textContent = "Copy token ID (don't send to it)"), 2000);
    return;
  }
  const m = e.target.closest("[data-meme]");
  if (m) (m.dataset.meme === selected && !isPhone() ? closeMeme() : openMeme(m.dataset.meme));
});
