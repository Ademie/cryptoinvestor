// Turns wallet activity from any network, plus purchases typed in by hand, into positions:
// what was bought, when, for how much, and how it's doing.
//
// Method (the same as Phantom's): average cost across all buys, fees included. Coins that
// arrive without being bought start at their market price that day, unless you say what you
// paid. Moving coins between your own watched addresses on one network changes nothing.
//
// tx: { id, t, d: { coin: change }, fee: { coin: amount }, link }   "usd" = digital dollars

const EPS = 1e-9;

// How each wallet transaction reads: coins that came in, went out, and money either way
function sides(x) {
  const ins = [], outs = [], fees = [];
  for (const [c, q] of Object.entries(x.d)) {
    if (c === "usd") continue;
    const fee = x.fee?.[c] || 0, net = q + fee; // leaving the network fee aside
    if (Math.abs(net) > Math.max(EPS, fee * 0.05)) (net > 0 ? ins : outs).push([c, Math.abs(net)]);
    if (fee) fees.push([c, fee]);
  }
  return { ins, outs, fees, usd: x.d.usd || 0 };
}

// txs: wallet transactions. bal: real balances now { coin: quantity }. manual: typed-in trades.
// priceAt(coin, t) and priceNow(coin) return dollars or null. paid: { "txid|coin": dollars }.
export async function build({ txs, bal, manual = [], paid = {}, since = 0, deep, priceAt, priceNow, deepMarket = () => true }) {
  const pos = {};
  const off = new Set(); // coins whose history and balance disagree
  const of = (c) => (pos[c] ??= { coin: c, qty: 0, cost: 0, realised: 0, events: [] });
  const add = (c, q, usd, e) => { const p = of(c); p.qty += q; p.cost += usd; p.events.push({ ...e, qty: q, usd }); };
  const take = (c, q, value, e) => {
    const p = of(c), had = Math.min(q, p.qty), part = p.qty > EPS ? p.cost * (had / p.qty) : 0;
    const sold = e.type === "sell", known = q > 0 ? value * (had / q) : 0; // only the part with a known cost makes profit
    if (sold) p.realised += known - part;
    p.qty -= had; p.cost -= part;
    if (p.qty < EPS) { p.qty = 0; p.cost = 0; }
    p.events.push({ ...e, qty: q, usd: value, gain: sold && had > 0 ? known - part : null });
  };
  const worth = async (c, q, t) => { const p = await priceAt(c, t); return { usd: q * (p ?? priceNow(c) ?? 0), est: p == null }; };
  const total = async (L, t) => { const v = await Promise.all(L.map(([c, q]) => worth(c, q, t))); return { parts: v.map((x) => x.usd), usd: v.reduce((s, x) => s + x.usd, 0), est: v.some((x) => x.est) }; };
  const share = (w, i, n) => { const s = w.reduce((a, b) => a + b, 0); return s > 0 ? w[i] / s : 1 / n; };

  // Coins already there before the history starts: today's balance minus every change since
  const moved = {}, first = {};
  for (const x of txs) for (const [c, q] of Object.entries(x.d)) { moved[c] = (moved[c] || 0) + q; first[c] = Math.min(first[c] ?? Infinity, x.t); }
  const all = txs.map((x) => ({ ...x, k: 0 }));
  for (const c of Object.keys(bal)) {
    if (c === "usd") continue;
    const start = bal[c] - (moved[c] || 0);
    if (start <= Math.max(EPS, bal[c] * 0.002)) continue;
    if (!since) off.add(c);
    all.push({ id: "start", t: since || (first[c] ?? Date.now() / 1000) - 1, d: { [c]: start }, held: true, k: -1 });
  }
  for (const m of manual) all.push({ id: "m" + m.id, t: m.t, manual: m, k: 1 });
  all.sort((a, b) => a.t - b.t || a.k - b.k || (b.ord || 0) - (a.ord || 0));

  for (const x of all) {
    const e = { id: x.id, t: x.t, link: x.link };
    if (x.manual) {
      const m = x.manual, ev = { ...e, manual: m.id, type: m.side === "sell" ? "sell" : "buy" };
      m.side === "sell" ? take(m.coin.id, m.qty, m.usd, ev) : add(m.coin.id, m.qty, m.usd, ev);
      continue;
    }
    const { ins, outs, fees, usd } = sides(x);
    const trade = ins.length > 0 && (outs.length > 0 || usd < -0.01);
    let feeUsd = 0;
    for (const [c, q] of fees) {
      feeUsd += (await worth(c, q, x.t)).usd;
      const p = of(c), had = Math.min(q, p.qty);
      // on a purchase the fee is part of the new coin's cost; on its own it's money spent, booked as a loss
      const part = p.qty > EPS ? p.cost * (had / p.qty) : 0;
      p.cost -= part; p.qty -= had;
      if (!trade) p.realised -= part;
    }
    const arrive = async (type) => { for (const [c, q] of ins) { const key = `${x.id}|${c}`, set = paid[key], v = set == null ? await worth(c, q, x.t) : { usd: set }; add(c, q, v.usd, { ...e, type, key, set: set != null, est: set == null && v.est }); } };
    if (x.held) { await arrive("held"); continue; }
    if (trade) {
      // Value the trade by its money side, or by whichever side has the more reliable price
      const useOuts = !outs.length || outs.every(([c]) => deepMarket(c)) || !ins.every(([c]) => deepMarket(c));
      const o = await total(outs, x.t), i = outs.length && !useOuts || ins.length > 1 ? await total(ins, x.t) : null;
      const given = outs.length && !useOuts ? i.usd : o.usd - usd;
      if (given < 1 && outs.length && useOuts) { const w = i ?? (await total(ins, x.t)); if (given < w.usd * 0.02) { for (const [k, [c, q]] of outs.entries()) take(c, q, o.parts[k], { ...e, type: "sell" }); await arrive("received"); continue; } }
      const out = useOuts ? o.usd : given + usd;
      for (const [k, [c, q]] of outs.entries()) take(c, q, Math.max(0, out) * share(o.parts, k, outs.length), { ...e, type: "sell", est: useOuts ? o.est : i.est });
      for (const [k, [c, q]] of ins.entries()) add(c, q, Math.max(0, given + feeUsd) * (ins.length > 1 ? share(i.parts, k, ins.length) : 1), { ...e, type: "buy", est: useOuts ? o.est : i.est });
    } else if (outs.length && usd > 0.01) {
      const o = outs.length > 1 ? await total(outs, x.t) : null;
      for (const [k, [c, q]] of outs.entries()) take(c, q, Math.max(0, usd - feeUsd) * (o ? share(o.parts, k, outs.length) : 1), { ...e, type: "sell" });
    } else if (ins.length) await arrive("received");
    else for (const [c, q] of outs) take(c, q, 0, { ...e, type: "sent" });
  }

  // The network's own balance is the truth. (Typed-in coins live elsewhere, so they're added on top.)
  const byHand = {};
  for (const m of manual) byHand[m.coin.id] = (byHand[m.coin.id] || 0) + (m.side === "sell" ? -m.qty : m.qty);
  for (const p of Object.values(pos)) {
    if (!(p.coin in bal) && !(p.coin in moved)) continue;
    const real = Math.max(0, (bal[p.coin] || 0) + (byHand[p.coin] || 0));
    if (Math.abs(real - p.qty) <= Math.max(EPS, real * 0.002)) continue;
    if (Math.abs(real - p.qty) > real * 0.01) off.add(p.coin);
    if (p.qty > EPS) p.cost *= Math.min(1, real / p.qty);
    p.qty = real;
  }
  return { pos, unmatched: off.size, off: [...off] };
}
