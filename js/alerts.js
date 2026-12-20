// Buy-zone alerts. After every data check, compare which coins are in the buy zone
// with the previous check (kept in localStorage), log what changed, and send a
// desktop notification for coins that just entered.
//
// There's no server: checks only run while the page is open (a background tab is fine).

const LOG_KEY = "cx-alert-log";
const ON_KEY = "cx-alerts-on";
const MAX_LOG = 50;

const setKey = (size) => `cx-buyzone:${size}`;

export const alertLog = () => JSON.parse(localStorage.getItem(LOG_KEY) || "[]");

export function alertsSupported() {
  return "Notification" in window;
}
export function alertsOn() {
  return alertsSupported() && Notification.permission === "granted" && localStorage.getItem(ON_KEY) === "1";
}
export async function enableAlerts() {
  if (!alertsSupported()) return "unsupported";
  const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (perm === "granted") localStorage.setItem(ON_KEY, "1");
  return perm;
}
export function disableAlerts() {
  localStorage.setItem(ON_KEY, "0");
}

// results: analysed coins (each with .coin and .acc). Returns { entered, left, first }.
export function checkBuyZone(results, size) {
  const now = Date.now();
  const prevRaw = localStorage.getItem(setKey(size));
  const prev = prevRaw ? JSON.parse(prevRaw) : null;
  const current = results.filter((r) => r.acc.signal === "buy").map((r) => r.coin.id);
  localStorage.setItem(setKey(size), JSON.stringify({ ids: current, t: now }));
  if (!prev) return { entered: [], left: [], first: true, since: null };

  const prevSet = new Set(prev.ids);
  const curSet = new Set(current);
  const entered = results.filter((r) => curSet.has(r.coin.id) && !prevSet.has(r.coin.id));
  // only count a coin as "left" if it was checked this time (not a failed download)
  const left = results.filter((r) => prevSet.has(r.coin.id) && !curSet.has(r.coin.id));

  if (entered.length || left.length) {
    const log = alertLog();
    for (const r of entered) log.unshift(event(r, "enter", now));
    for (const r of left) log.unshift(event(r, "leave", now));
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(0, MAX_LOG)));
  }
  return { entered, left, first: false, since: prev.t };
}

const event = (r, type, t) => ({
  t, type, id: r.coin.id, name: r.coin.name, symbol: r.coin.symbol.toUpperCase(),
  price: r.price, score: Math.round(r.acc.score), image: r.coin.image,
  signal: r.acc.signal,
});

// Coins that entered the buy zone in the last `days` days
export function recentEntries(days = 7) {
  const cutoff = Date.now() - days * 86_400_000;
  const ids = new Set();
  for (const e of alertLog()) if (e.type === "enter" && e.t >= cutoff) ids.add(e.id);
  return ids;
}

export function notifyEntered(entered, onClick) {
  if (!alertsOn() || !entered.length) return;
  const make = (title, body, id, icon) => {
    const n = new Notification(title, { body, icon, tag: `buyzone-${id}` });
    n.onclick = () => { window.focus(); onClick(id); n.close(); };
  };
  if (entered.length <= 3) {
    for (const r of entered) {
      make(
        `${r.coin.name} entered the buy zone`,
        `Score ${Math.round(r.acc.score)}. ${r.acc.reasons[0]?.text ?? ""}`,
        r.coin.id,
        r.coin.image
      );
    }
  } else {
    make(
      `${entered.length} coins entered the buy zone`,
      entered.map((r) => r.coin.symbol.toUpperCase()).join(", "),
      entered[0].coin.id
    );
  }
}
