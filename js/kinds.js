// Coin types ("AI", "DeFi"...) for the filters and labels, from kinds.json, which the
// scheduled update publishes. Without that file the page works as before, minus the filters.
import { KINDS } from "./compare.js";

// CoinGecko's narrow categories, grouped into the types shown on the page. A coin can be
// in several; the first one here is its main label.
export const GROUPS = [
  { key: "meme", label: "Memecoins", ids: ["meme-token"] },
  { key: "exchange", label: "Exchanges", ids: ["centralized-exchange-token-cex", "decentralized-perpetuals", "decentralized-exchange", "launchpad"] },
  { key: "ai", label: "AI", ids: ["artificial-intelligence"] },
  { key: "infra", label: "Data & storage", ids: ["oracle", "storage", "depin"] },
  { key: "defi", label: "DeFi", ids: ["lending-borrowing", "decentralized-finance-defi", "prediction-markets"] },
  { key: "gaming", label: "Gaming", ids: ["gaming"] },
  { key: "chain", label: "Blockchains", ids: ["smart-contract-platform", "layer-2", "privacy-blockchain"] },
  { key: "rwa", label: "Real-world assets", ids: ["real-world-assets-rwa"] },
];
const OTHER = { key: "other", label: "Other", ids: [] };

let data = null;
export const setKinds = (d) => { data = d?.of && d?.peers ? d : null; };
export const kindsReady = () => !!data;
export async function loadKinds(done) {
  try {
    const res = await fetch("kinds.json", { cache: "no-cache" });
    if (res.ok) { setKinds(await res.json()); done(); }
  } catch { /* not published yet, or offline */ }
}

export function groupsOf(id) {
  if (!data) return [];
  const mine = data.of[id] ?? [], g = GROUPS.filter((x) => x.ids.some((i) => mine.includes(i)));
  return g.length ? g : [OTHER];
}
export const inGroup = (id, key) => key === "all" || groupsOf(id).some((g) => g.key === key);
// the types present in a list of coin ids, with how many coins each has
export const groupCounts = (ids) =>
  [...GROUPS, OTHER].map((g) => ({ ...g, n: ids.filter((id) => inGroup(id, g.key)).length })).filter((g) => g.n);

// Bigger coins of the most specific type for which `usable` accepts the list
export function peersFor(id, usable) {
  if (!data) return null;
  let found = { kind: null, peers: [] };
  for (const [kind, cat] of KINDS) {
    if (!data.of[id]?.includes(cat) || !data.peers[cat]) continue;
    found = { kind, peers: data.peers[cat] };
    if (usable(found.peers)) break;
  }
  return found;
}
