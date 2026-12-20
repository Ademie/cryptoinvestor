// Price chart: daily close with 50- and 200-day SMAs, log scale, crosshair tooltip.

const SVGNS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

export const fmtPrice = (p) =>
  p === null || p === undefined ? "—" :
  p >= 1000 ? `$${p.toLocaleString(undefined, { maximumFractionDigits: 0 })}` :
  p >= 1 ? `$${p.toFixed(2)}` :
  p >= 0.01 ? `$${p.toFixed(4)}` : `$${p.toPrecision(3)}`;

export function priceChart(container, result) {
  container.innerHTML = "";
  const { bars, sma50, sma200 } = result;
  const n = Math.min(bars.length, 730);
  const start = bars.length - n;
  const series = [
    { name: "Price", cls: "s1", vals: bars.slice(start).map((b) => b.c) },
    { name: "50-day SMA", cls: "s2", vals: sma50.slice(start) },
    { name: "200-day SMA", cls: "s3", vals: sma200.slice(start) },
  ];
  const dates = bars.slice(start).map((b) => new Date(b.t));

  const legend = document.createElement("div");
  legend.className = "legend";
  legend.innerHTML = series.map((s) => `<span><i class="sw ${s.cls}"></i>${s.name}</span>`).join("");
  container.appendChild(legend);

  const W = 760, H = 280, m = { t: 10, r: 12, b: 26, l: 64 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": `${result.coin.name} price with 50 and 200 day moving averages, last ${n} days, log scale` });
  container.appendChild(svg);

  const all = series.flatMap((s) => s.vals).filter((v) => v);
  const lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all));
  const x = (i) => m.l + (i / (n - 1)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (Math.log(v) - lo) / (hi - lo || 1)) * (H - m.t - m.b);

  // grid + y labels: "nice" values (1, 2, 5 × 10^k) inside the range
  let tickVals = [];
  for (let k = Math.floor(lo / Math.LN10) - 1; k <= Math.ceil(hi / Math.LN10); k++) {
    for (const mlt of [1, 2, 5]) {
      const v = mlt * 10 ** k;
      if (Math.log(v) >= lo && Math.log(v) <= hi) tickVals.push(v);
    }
  }
  if (tickVals.length < 3) {
    // narrow range: use evenly spaced rounded values instead
    tickVals = [0, 1, 2, 3, 4].map((j) => +Math.exp(lo + ((hi - lo) * (j + 0.5)) / 5).toPrecision(2));
  }
  for (const v of tickVals) {
    const yy = y(v);
    el("line", { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: "grid" }, svg);
    el("text", { x: m.l - 8, y: yy + 4, class: "axis", "text-anchor": "end" }, svg).textContent = fmtPrice(v);
  }
  // x labels: each quarter start
  let lastQ = null;
  dates.forEach((d, i) => {
    const q = `${d.getUTCFullYear()}-${Math.floor(d.getUTCMonth() / 3)}`;
    if (q !== lastQ && d.getUTCDate() <= 1 && d.getUTCMonth() % 3 === 0) {
      el("text", { x: x(i), y: H - 6, class: "axis", "text-anchor": "middle" }, svg).textContent =
        d.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
      lastQ = q;
    }
  });

  for (const s of series) {
    let d = "";
    s.vals.forEach((v, i) => {
      if (!v) return;
      d += `${d && s.vals[i - 1] ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    });
    el("path", { d, class: `line ${s.cls}` }, svg);
  }

  // hover layer
  const cross = el("line", { y1: m.t, y2: H - m.b, class: "cross", visibility: "hidden" }, svg);
  const dots = series.map((s) => el("circle", { r: 4, class: `dot ${s.cls}`, visibility: "hidden" }, svg));
  const hit = el("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent" }, svg);
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  container.appendChild(tip);

  const show = (evt) => {
    const r = svg.getBoundingClientRect();
    const px = ((evt.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - m.l) / (W - m.l - m.r)) * (n - 1));
    if (i < 0 || i >= n) return hide();
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.vals[i];
      if (v) { dots[k].setAttribute("cx", x(i)); dots[k].setAttribute("cy", y(v)); dots[k].setAttribute("visibility", "visible"); }
      else dots[k].setAttribute("visibility", "hidden");
    });
    tip.hidden = false;
    tip.innerHTML = `<b>${dates[i].toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</b>` +
      series.map((s) => `<div><i class="sw ${s.cls}"></i>${s.name}<span>${fmtPrice(s.vals[i])}</span></div>`).join("");
    const left = (x(i) / W) * r.width;
    tip.style.left = `${left > r.width / 2 ? left - tip.offsetWidth - 14 : left + 14}px`;
    tip.style.top = `${legend.offsetHeight + 8}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
    dots.forEach((d) => d.setAttribute("visibility", "hidden"));
  };
  hit.addEventListener("pointermove", show);
  hit.addEventListener("pointerleave", hide);
}
