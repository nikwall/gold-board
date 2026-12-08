import { lineChart, barChart, scatterChart, sparkline, tileSpark, parseT, fmtDay, fmtMonth } from "./charts.js";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (d = 0) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const MINUS = "−";
const sign = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "");
const pct = (v, d = 1) => (v == null ? "n/a" : `${sign(v)}${nf(d).format(Math.abs(v))}%`);
const num = (v, d = 0) => (v < 0 ? MINUS : "") + nf(d).format(Math.abs(v));
const mfix = (t) => t.replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`);
const money = (v, cur = "usd", d = 0) => (v < 0 ? MINUS : "") + (cur === "usd" ? "$" : "€") + nf(d).format(Math.abs(v));

let B, R;
const state = { cur: localStorage.getItem("gb-cur") === "eur" ? "eur" : "usd", range: "1Y", real: true, group: "all", fh: "1w" };
const day = (s) => fmtDay(parseT(s));
const sent = (x) => (x ? (/[.!?]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`) : "");
const fxNow = () => (state.cur === "usd" ? 1 : B.price.eur.last / B.price.usd.last);
const dsign = (v, d = 2) => `${sign(+v.toFixed(d))}${nf(d).format(Math.abs(v))}`;
const GREY = (x) => `<span style="color:#767676">${x}</span>`;
/* legend swatches: the same marks the charts draw */
const LG = {
  line: '<svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="#9a7520" stroke-width="2" stroke-linecap="round"/></svg>',
  dots: '<svg width="18" height="8" aria-hidden="true"><line x1="2" y1="4" x2="17" y2="4" stroke="#9a7520" stroke-width="2" stroke-dasharray="0.1 4.5" stroke-linecap="round"/></svg>',
  band: '<svg width="14" height="10" aria-hidden="true"><rect width="14" height="10" fill="rgba(154,117,32,0.16)"/></svg>',
  mark: '<svg width="10" height="14" aria-hidden="true"><line x1="5" y1="1" x2="5" y2="13" stroke="#767676" stroke-width="1.5" stroke-linecap="round"/><circle cx="5" cy="7" r="3.5" fill="#767676" stroke="#fff" stroke-width="1"/></svg>',
  grey: '<svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="#767676" stroke-width="1.5" stroke-dasharray="5 3"/></svg>',
};
const legend = (items) => `<div class="legend">${items.map(([k, t]) => `<span>${LG[k]}${t}</span>`).join("")}</div>`;
const SIG = { 1: ["t", "Tailwind"], 0: ["n", "Neutral"], "-1": ["h", "Headwind"] };
const sigHTML = (s) => `<span class="sig"><i class="mk ${SIG[s][0]}"></i>${SIG[s][1]}</span>`;
const paperById = () => Object.fromEntries(R.map((p) => [p.id, p]));
const surname = (n) => n.trim().match(/((?:[Dd]e |[Vv]an |[Vv]on )?\S+)$/)[1];
const shortRef = (p) => {
  const names = p.authors.split(/, | and /).map(surname);
  return `${names.length > 2 ? `${names[0]} et al.` : names.join(" & ")} (${p.year})`;
};
const refLink = (id) => { const p = R.find((x) => x.id === id); return p ? `<a href="#research/p-${id}">${esc(shortRef(p))}</a>` : ""; };
let drawResearch = () => {};

async function init() {
  try {
    const [b, r] = await Promise.all([
      fetch("data/board.json", { cache: "no-cache" }).then((x) => x.json()),
      fetch("data/research.json", { cache: "no-cache" }).then((x) => x.json()),
    ]);
    B = b; R = r;
  } catch (e) {
    $("#app").innerHTML = '<p class="err wrap">The data could not be loaded. Please try again in a minute.</p>';
    return;
  }
  stamp(); renderNow(); renderDrivers(); renderValue(); renderForecasts(); renderResearch(); renderAbout();
  route(); window.addEventListener("hashchange", route);
  live(); setInterval(() => { if (!document.hidden) live(); }, 60000);
}

function stamp() {
  const d = new Date(B.updated);
  $("#stamp").textContent = `updated ${d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}

function route() {
  const id = (location.hash || "#now").slice(1).split("/")[0];
  const view = ["now", "drivers", "value", "forecasts", "research", "about"].includes(id) ? id : "now";
  $$("section.view").forEach((s) => s.classList.toggle("on", s.id === `v-${view}`));
  $$("nav.tabs a").forEach((a) => { if (a.getAttribute("href") === `#${view}`) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const anchor = location.hash.split("/")[1];
  if (anchor && view === "research" && state.group !== "all") { state.group = "all"; drawResearch(); }
  if (anchor) { const el = document.getElementById(anchor); if (el) { el.scrollIntoView({ block: "start" }); return; } }
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------ now */
function renderNow() {
  const v = $("#v-now");
  v.innerHTML = `
  <div class="block hero">
    <div class="row"><span class="label">Gold, per troy ounce</span>
      <span class="seg" id="cur"><button data-c="usd">USD</button><button data-c="eur">EUR</button></span></div>
    <div class="price" id="price"></div>
    <div class="chgs" id="chgs"></div>
    <div class="small" id="rec" style="margin-top:8px"></div>
    <div class="small" id="fcline" style="margin-top:4px"></div>
    <div class="live" id="live" hidden></div>
  </div>
  <div class="block">
    <div class="kicker">In brief</div>
    ${B.summary.map((s, i) => `<p class="${i ? "" : "lead"}">${esc(s)}</p>`).join("")}
  </div>
  <div class="block">
    <div class="chart-head"><h2>Drivers</h2><a class="small" href="#drivers">Rules and detail</a></div>
    ${driverGroup("Next weeks to months", B.balance.near, "near")}
    ${driverGroup("Next years", B.balance.long, "long")}
    <p class="note" style="margin-top:14px">Lines show the last 12 months; central banks the last five quarters and valuation the last ten years, each against its average (dashed). Dotted: the path markets price for the next six months, where they publish one; bands and sources are in the driver detail. Each driver is marked by one fixed rule. The count is not a forecast and not a recommendation.</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>Price</h2>
      <span class="seg" id="rng">${["1M", "6M", "1Y", "5Y", "10Y", "All"].map((r) => `<button data-r="${r}">${r}</button>`).join("")}</span></div>
    <div class="chart" id="c-price"></div>
    ${legend([["line", "Price"], ["dots", "Futures prices"], ["band", "90% band"], ["mark", "Bank targets"]])}
    <p class="note" id="n-proj"></p>
    <p class="note">${esc(B.price.source)}. Weekly closes before the last three years.</p>
  </div>`;
  $("#cur").addEventListener("click", (e) => { const c = e.target.dataset.c; if (c) { state.cur = c; localStorage.setItem("gb-cur", c); hero(); priceChart(); live(); } });
  $("#rng").addEventListener("click", (e) => { const r = e.target.dataset.r; if (r) { state.range = r; priceChart(); } });
  const refs = { cb: B.central_banks.avg5y_quarter, value: 1 };
  B.drivers.forEach((d) => {
    const host = $(`.ts[data-id="${d.id}"]`);
    if (host && d.spark) tileSpark(host, d.spark, { ref: refs[d.id], bars: d.id === "cb", proj: tileProj(d), histDays: 365 });
  });
  hero(); priceChart();
}

/* the first six months of a driver's market-implied path, for the tile; no band at this size */
function tileProj(d) {
  if (!d.proj) return null;
  const t0 = parseT(d.proj.t[0]);
  const pts = d.proj.t.map((x, i) => [(parseT(x) - t0) / 864e5, d.proj.v[i]]).filter(([dd]) => dd <= 190);
  return pts.length < 2 ? null : { days: pts.map((p) => p[0]), v: pts.map((p) => p[1]), lo: [], hi: [] };
}

function driverGroup(title, b, key) {
  const parts = [];
  if (b.tail) parts.push(`${b.tail} tailwind${b.tail > 1 ? "s" : ""}`);
  if (b.head) parts.push(`${b.head} headwind${b.head > 1 ? "s" : ""}`);
  if (b.neutral) parts.push(`${b.neutral} neutral`);
  const tiles = B.drivers.filter((d) => d.horizon === key).map((d) => `
    <a class="tile" href="#drivers/d-${d.id}">
      <span class="tn">${esc(d.name)}</span>
      <span class="tv">${esc(d.value.replace(/^-/, MINUS))}</span>
      <span class="tc">${mfix(esc(d.change))}</span>
      <span class="ts" data-id="${d.id}"></span>
      ${sigHTML(d.signal)}
    </a>`).join("");
  return `<div class="dg"><div class="dg-head"><span>${title}</span><span class="small">${parts.join(" · ")}</span></div><div class="dgrid">${tiles}</div></div>`;
}

function hero() {
  const p = B.price[state.cur];
  $$("#cur button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.c === state.cur));
  $("#price").innerHTML = `${money(p.last, state.cur)}`;
  const c = p.chg;
  $("#chgs").innerHTML = [["d1", "day"], ["m1", "1 month"], ["ytd", "this year"], ["y1", "1 year"], ["y5", "5 years"]]
    .map(([k, l]) => `<span><b>${pct(c[k])}</b><i>${l}</i></span>`).join("");
  $("#rec").textContent = p.dd > -1
    ? `Record close, ${fmtDay(parseT(p.date))}.`
    : `${pct(p.dd, 0)} from the record ${money(p.ath, state.cur)} (${fmtDay(parseT(p.ath_date))}). Close of ${fmtDay(parseT(p.date))}.`;
  const F = B.forecast;
  if (F) {
    const x = F.today.by_h["1m"], q = x.q.board.map((v) => v * fxNow());
    $("#fcline").innerHTML = `The board's forecast for ${day(x.T)}: ${money(q[2], state.cur)}, nine in ten between ${money(q[0], state.cur)} and ${money(q[4], state.cur)}. <a href="#forecasts">Forecasts and track record</a>`;
  }
}

function priceChart() {
  $$("#rng button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.r === state.range));
  const S = B.price.series, t = S.t.map(parseT), y = S[state.cur];
  const last = t[t.length - 1];
  const back = { "1M": 31, "6M": 183, "1Y": 366, "5Y": 1827, "10Y": 3653, All: 1e6 }[state.range] * 864e5;
  const i0 = t.findIndex((x) => x >= last - back);
  // sourced projections: futures curve with an implied-volatility band, and bank targets for the end of a period
  const fx = fxNow(), PP = B.projections?.price, TG = B.targets;
  // a little more ahead than behind on short ranges, so that the nearest contract and target dates show
  const until = last + ({ "1M": 92, "6M": 214, "1Y": 396 }[state.range] ?? 1e5) * 864e5;
  let proj = null, marks = [];
  if (PP) {
    const k = PP.t.map((x, i) => (parseT(x) <= until ? i : -1)).filter((i) => i >= 0);
    if (k.length >= 2) proj = {
      t: k.map((i) => parseT(PP.t[i])), y: k.map((i) => PP.usd[i] * fx), label: "futures price",
      bands: [{ lo: k.map((i) => PP.lo[i] * fx), hi: k.map((i) => PP.hi[i] * fx), op: 0.12 }],
    };
  }
  if (TG) marks = TG.groups.filter((g) => g.type === "end" && parseT(g.t) <= until).map((g) => ({
    t: parseT(g.t), y: g.med * fx, lo: g.lo * fx, hi: g.hi * fx, tip: targetTip(g, fx),
  }));
  lineChart($("#c-price"), {
    t: t.slice(i0), y: y.slice(i0), area: true, height: 240, proj, marks,
    fmt: (v) => money(v, state.cur), label: `Gold price in ${state.cur.toUpperCase()}, ${state.range}, with futures prices and bank targets`,
  });
  if (PP) $("#n-proj").innerHTML = `Dotted: prices of COMEX gold futures for later delivery, to ${fmtMonth(parseT(PP.t.at(-1)))}. They exceed today's price by the cost of carry, mostly the interest rate, so they are the market's price for gold delivered later, not its forecast (${refLink("fama1987")}). Shaded: 90% band from gold's implied volatility (Cboe GVZ, ${nf(1).format(PP.gvz)}% on ${day(PP.gvz_date)}), widening with the square root of time. Grey dots: bank targets for the end of a period, median and range across banks; year averages and sources are on the <a href="#forecasts/fc-banks">Forecasts</a> tab.${state.cur === "eur" ? " In euros at today's exchange rate." : ""}`;
}

function targetTip(g, fx = 1, cur = state.cur) {
  const list = (B.targets.list || []).filter((x) => x.type === g.type && x.date === g.t);
  const head = `${esc(g.horizon)} · ${g.n} ${g.n > 1 ? "banks" : "bank"}<br><b>${money(g.med * fx, cur)}</b>${g.n > 1 ? ` median ${GREY(`(${money(g.lo * fx, cur)} to ${money(g.hi * fx, cur)})`)}` : ""}`;
  return `${head}<br>${list.map((x) => GREY(`${esc(x.bank)} ${money(x.usd * fx, cur)}`)).join("<br>")}`;
}

async function live() {
  const el = $("#live");
  try {
    const j = await fetch("https://api.gold-api.com/price/XAU", { cache: "no-store" }).then((r) => r.json());
    if (!j || !j.price) return;
    const f = B.price.eur.last / B.price.usd.last;
    const v = state.cur === "usd" ? j.price : j.price * f;
    const t = new Date(j.updatedAt);
    el.hidden = false;
    el.innerHTML = `<span class="dot"></span>Spot ${money(v, state.cur)} at ${t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}${state.cur === "eur" ? " (converted at the last EURUSD close)" : ""} · gold-api.com`;
  } catch (e) { /* live spot is optional */ }
}

/* ------------------------------------------------------------------ drivers */
const unitFmt = (d) => (v, tick) => {
  if (d.id === "trend") return money(v);
  if (d.unit === "%") return `${num(v, tick ? (Number.isInteger(v) ? 0 : 1) : 2)}%`;
  if (d.unit === "% OI") return `${num(v, 0)}%`;
  return num(v, Math.abs(v) < 10 ? 1 : 0);
};

function renderDrivers() {
  const P = paperById();
  const v = $("#v-drivers");
  v.innerHTML = `
  <div class="block">
    <div class="kicker">Drivers</div>
    <p>Eleven forces that research links to the gold price. Each has one fixed rule that marks it as a tailwind, headwind or neutral for gold right now. The rules come from the literature and were not fitted to past prices.</p>
  </div>
  <div class="block" id="cards">${B.drivers.map((d) => `
    <div class="card" id="d-${d.id}">
      <div class="grp">${esc(d.group)} · ${d.horizon === "near" ? "weeks to months" : "years"}</div>
      <h3>${esc(d.name)}</h3>
      <div class="top"><div><div class="num">${esc(d.value.replace(/^-/, MINUS))}</div><div class="small">${mfix(esc(d.change))}</div></div>
        ${d.spark ? `<svg class="spark" data-id="${d.id}"></svg>` : ""}</div>
      <p class="read">${esc(d.reading)}</p>
      ${sigHTML(d.signal)}
      <details class="more" data-id="${d.id}"><summary>Rule, history and sources</summary>
        <p class="rule" style="margin-top:8px">${esc(d.rule)}</p>
        ${d.hist ? `<div class="chart" id="h-${d.id}"></div>` : ""}
        ${projNote(d)}
        ${d.id === "cb" ? `<p class="small"><a href="#drivers/cbank">Central bank detail below</a></p>` : ""}
        ${d.id === "value" ? `<p class="small"><a href="#value">Valuation detail on the Value tab</a></p>` : ""}
        <div class="refs">Source: ${esc(d.source)}. Data to ${esc(d.date)}.<br>Research: ${d.refs.filter((r) => P[r]).map((r) => `<a href="#research/p-${r}">${esc(shortRef(P[r]))}</a>`).join("")}</div>
      </details>
    </div>`).join("")}
  </div>
  <div class="block" id="sens">
    <div class="chart-head"><h2>How strongly gold reacts to real yields</h2></div>
    <p class="note">Change in the gold price for a 1 percentage point rise in the 10-year real yield, estimated on weekly data over rolling two-year windows. Shaded: 90% interval (Newey-West).</p>
    <div class="stats">${B.sensitivity.eras.map((e) => `<div class="stat"><div class="k">${esc(e.label)}</div><div class="v">${pct(e.b)}</div><div class="s">90% interval ${pct(e.lo)} to ${pct(e.hi)}</div></div>`).join("")}
      <div class="stat"><div class="k">Per 1% stronger dollar (2 years)</div><div class="v">${pct(B.sensitivity.dollar.b)}</div><div class="s">90% interval ${pct(B.sensitivity.dollar.lo)} to ${pct(B.sensitivity.dollar.hi)}</div></div></div>
    <div class="chart" id="c-beta"></div>
    <p class="note">The closer the line sits to zero, the less real yields explain gold. Since 2022 the link weakened as central banks bought regardless of rates; read the latest value with its wide interval.</p>
  </div>
  <div class="block" id="cbank">
    <div class="chart-head"><h2>Central banks</h2></div>
    <p class="note">Net purchases in tonnes, World Gold Council estimates including unreported buying. Line: 2010-2021 average.</p>
    <div class="chart" id="c-cb-y"></div>
    <div class="chart" id="c-cb-q"></div>
    <p class="note">Line in the quarterly chart: five-year quarterly average (${B.central_banks.avg5y_quarter} t). Only ${B.central_banks.latest.reported_t} t of ${num(B.central_banks.quarterly.at(-1).t)} t in ${esc(B.central_banks.latest.q)} was reported by the banks themselves.</p>
    <ul class="dlist">${B.central_banks.latest.buyers.map((b) => `<li><div class="nm">${esc(b.name)}</div><div class="vl">${b.t > 0 ? "+" : MINUS}${num(Math.abs(b.t))} t</div></li>`).join("")}</ul>
    <p class="note">Reported net changes in ${esc(B.central_banks.latest.q)}. Gold ETFs added ${num(B.central_banks.latest.etf_t)} t in the same quarter (${num(B.central_banks.latest.etf_prev_t)} t the quarter before). Sources: ${B.central_banks.sources.map((s) => `<a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a>`).join("; ")}.</p>
  </div>
  <div class="block" id="pos">
    <div class="chart-head"><h2>Speculative positioning</h2><span class="small">${pct(B.positioning.last, 0).replace("+", "")} of open interest</span></div>
    <p class="note">Managed money (hedge funds, CTAs) net long in COMEX gold futures as a share of open interest, weekly since 2006. CFTC Commitments of Traders, report of ${fmtDay(parseT(B.positioning.date))}: ${num(B.positioning.contracts)} contracts net long.</p>
    <div class="chart" id="c-pos"></div>
  </div>`;

  B.drivers.forEach((d) => { const sv = $(`svg.spark[data-id="${d.id}"]`); if (sv) sparkline(sv, d.spark); });
  $$("details.more", v).forEach((det) => det.addEventListener("toggle", () => {
    const d = B.drivers.find((x) => x.id === det.dataset.id);
    if (!det.open || !d.hist) return;
    const o = { t: d.hist.t.map(parseT), y: d.hist.v, height: d.proj ? 200 : 170, fmt: unitFmt(d), zero: d.unit === "% OI", label: `${d.name}, five years` };
    if (d.proj) {
      o.proj = { t: d.proj.t.map(parseT), y: d.proj.v, label: "market-implied", bands: d.proj.lo ? [{ lo: d.proj.lo, hi: d.proj.hi, op: 0.12 }] : [] };
      o.marks = (d.proj.marks || []).map((m) => ({
        t: parseT(m.t), y: m.v, lo: m.lo, hi: m.hi,
        tip: `${esc(m.label)}<br><b>${num(m.v, 2)}%</b> median<br>${GREY(`central tendency ${num(m.ct[0], 1)}% to ${num(m.ct[1], 1)}%`)}<br>${GREY(`range ${num(m.lo, 1)}% to ${num(m.hi, 1)}%`)}`,
      }));
      o.label += ", with the market-implied path";
    }
    lineChart($(`#h-${d.id}`), o);
  }));
  const S = B.sensitivity.real;
  lineChart($("#c-beta"), { t: S.t.map(parseT), y: S.b, band: { lo: S.lo, hi: S.hi }, zero: true, height: 220, fmt: (x) => `${pct(x)}`, label: "Rolling sensitivity of gold to real yields" });
  const cb = B.central_banks;
  barChart($("#c-cb-y"), {
    labels: cb.annual.map((a) => a.y.replace(" Q1-Q3", "*")), values: cb.annual.map((a) => a.t), partial: cb.annual.map((a) => !!a.partial),
    ref: { y: cb.avg_2010_2021, label: `2010-21 avg ${cb.avg_2010_2021} t` }, fmt: (x) => num(x), height: 200,
    tip: (i) => `${esc(cb.annual[i].y)}<br><b>${num(cb.annual[i].t, 1)} t</b><br><span style="color:#767676">${esc(cb.annual[i].vintage)}</span>`,
    label: "Central bank net gold purchases by year",
  });
  barChart($("#c-cb-q"), {
    labels: cb.quarterly.map((q) => q.q.replace(" 20", " ")), values: cb.quarterly.map((q) => q.t),
    ref: { y: cb.avg5y_quarter, label: `5-yr avg ${cb.avg5y_quarter} t` }, fmt: (x) => num(x), height: 180,
    label: "Central bank net gold purchases by quarter",
  });
  lineChart($("#c-pos"), { t: B.positioning.t.map(parseT), y: B.positioning.v, zero: true, height: 200, fmt: (x) => `${num(x, 0)}%`, label: "Managed money net long, share of open interest" });
}

function projNote(d) {
  const p = d.proj;
  if (!p) return d.hist ? `<p class="small">No market or forecaster publishes a projection for this driver.</p>` : "";
  const items = [["line", "History"], ["dots", "Market-implied"]];
  if (p.lo) items.push(["band", "90% band"]);
  if (p.marks) items.push(["mark", "FOMC fed funds projections"]);
  let t = `Dotted: ${esc(p.what)}; ${esc(p.src)}. ${esc(sent(p.band))}`;
  if (p.marks) {
    const M = p.marks_src, LR = M.longer_run;
    t += ` Grey dots: ${esc(M.what)}, released ${day(M.date)} (<a href="${esc(M.url)}" rel="noopener" target="_blank">Federal Reserve</a>), for the end of each year${LR ? `; longer run ${num(LR.med, 1)}%` : ""}. The 2-year yield tracks the expected average policy rate over the next two years.`;
  }
  return `${legend(items)}<p class="small">${t}</p>`;
}

/* ------------------------------------------------------------------ value */
function renderValue() {
  const V = B.valuation, F = V.fit, RR = V.real_return, P = B.portfolio, H = P.haven;
  const v = $("#v-value");
  v.innerHTML = `
  <div class="block">
    <div class="chart-head"><h2>Real price since 1960</h2>
      <span class="seg" id="realseg"><button data-k="1">Today's dollars</button><button data-k="0">Nominal</button></span></div>
    <div class="stats">
      <div class="stat"><div class="k">Today vs 1975-today average</div><div class="v">${nf(1).format(V.ratio)}x</div><div class="s">${money(V.now)} vs ${money(V.mean)}</div></div>
      <div class="stat"><div class="k">Share of months since 1975 cheaper than today</div><div class="v">${nf(0).format(100 * V.pct)}%</div><div class="s">median ${money(V.median)}</div></div>
    </div>
    <div class="chart" id="c-real"></div>
    <p class="note">Monthly averages: World Bank Pink Sheet to ${esc(V.wb_last)}, COMEX closes after; the last point is today's close. Deflated with US CPI (latest ${esc(V.cpi_month)}; later months carry that value). Line: average since January 1975, when Americans could again own gold.</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>What followed past price levels</h2></div>
    <p>Each dot is a month since 1975: its real gold price (across) and the real return per year over the following ten years (up). The vertical line is today's price; the gold bar spans the middle 80% of past outcomes around the fitted line.</p>
    <div class="chart" id="c-scatter"></div>
    <div class="stats">
      <div class="stat"><div class="k">Fitted 10-year real return</div><div class="v">${pct(F.pred)}<small> a year</small></div><div class="s">middle 80% of past errors: ${pct(F.lo)} to ${pct(F.hi)}</div></div>
      <div class="stat"><div class="k">Months that started at 1.5x average or more</div><div class="v">${V.rich.neg} of ${V.rich.n}</div><div class="s">negative ten years later; mean ${pct(V.rich.mean)} a year</div></div>
    </div>
    <p class="note">Read with care. Overlapping ten-year windows leave about ${nf(0).format(F.indep)} independent decades, and the ${V.rich.n} expensive months fall into ${V.rich.episodes.length} episodes (${esc(V.rich.episodes.join(" and "))}). ${F.extrapolated ? `Today's real price lies above every starting point with a ten-year record (top: ${money(F.x_max)}), so the fitted value is an extrapolation.` : ""} Correlation between log price and later return: ${num(F.corr, 2)}. After Erb and Harvey (2013).</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>What gold has earned</h2></div>
    <div class="stats">
      <div class="stat"><div class="k">Average real return, ${RR.since}-${RR.to}</div><div class="v">${pct(RR.mean)}<small> a year</small></div><div class="s">90% interval ${pct(RR.lo)} to ${pct(RR.hi)}</div></div>
      <div class="stat"><div class="k">Compound real return</div><div class="v">${pct(RR.geo)}<small> a year</small></div><div class="s">December to December, ${RR.n} years</div></div>
      <div class="stat"><div class="k">Typical yearly swing</div><div class="v">${nf(0).format(RR.sd)}%</div><div class="s">standard deviation of annual real returns</div></div>
    </div>
    <p class="note">Barro and Misra (2016) find 1.1% a year from 1836 to 2011. The interval shows how little five decades pin down the mean when the yearly swing is this large.</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>In a portfolio</h2></div>
    <div class="stats">
      <div class="stat"><div class="k">Correlation with S&amp;P 500, last 52 weeks</div><div class="v">${nf(2).format(P.corr.last).replace("-", MINUS)}</div><div class="s">weekly returns</div></div>
      <div class="stat"><div class="k">Gold in the worst 5% of stock weeks</div><div class="v">${pct(H.mean, 2)}</div><div class="s">90% interval ${pct(H.lo, 2)} to ${pct(H.hi, 2)}; up in ${nf(0).format(100 * H.pos)}% of ${H.n} weeks since ${H.since}</div></div>
      <div class="stat"><div class="k">Volatility, last year</div><div class="v">${nf(0).format(P.vol.gold)}%</div><div class="s">S&amp;P 500: ${nf(0).format(P.vol.spx)}%</div></div>
      <div class="stat"><div class="k">Deepest fall since 2000</div><div class="v">${pct(P.maxdd.v, 0)}</div><div class="s">trough ${fmtDay(parseT(P.maxdd.date))}</div></div>
    </div>
    <div class="chart" id="c-corr"></div>
    <p class="note">Rolling 52-week correlation of weekly gold and S&amp;P 500 returns. Worst stock weeks: S&amp;P 500 down ${nf(1).format(Math.abs(H.cut))}% or more; all weeks average ${pct(H.all_mean, 2)}. Intervals by bootstrap. Safe-haven test after Baur and Lucey (2010).</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>Gold against other metals</h2></div>
    <div class="stats">
      <div class="stat"><div class="k">Gold/silver ratio</div><div class="v">${nf(1).format(B.ratios.silver.last)}</div><div class="s">higher than ${nf(0).format(100 * B.ratios.silver.pct)}% of days since ${B.ratios.silver.since}; mean ${nf(0).format(B.ratios.silver.mean)}</div></div>
      <div class="stat"><div class="k">Gold/platinum ratio</div><div class="v">${nf(2).format(B.ratios.platinum.last)}</div><div class="s">higher than ${nf(0).format(100 * B.ratios.platinum.pct)}% of days since ${B.ratios.platinum.since}; mean ${nf(2).format(B.ratios.platinum.mean)}</div></div>
    </div>
    <div class="chart" id="c-gp"></div>
    <p class="note">Gold/platinum, weekly. Platinum has industrial uses like gold but no store-of-value role, so a high ratio signals fear of bad times (Huang and Kilic 2019).</p>
  </div>`;
  const realChart = () => {
    $$("#realseg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === (state.real ? "1" : "0"))));
    lineChart($("#c-real"), {
      t: V.real.t.map(parseT), y: state.real ? V.real.real : V.real.nominal, height: 240, area: true, dateFmt: fmtMonth,
      refs: state.real ? [{ y: V.mean, label: `average ${money(V.mean)}` }] : [], fmt: (x) => money(x),
      label: "Gold price since 1960, monthly",
    });
  };
  $("#realseg").addEventListener("click", (e) => { if (e.target.dataset.k) { state.real = e.target.dataset.k === "1"; realChart(); } });
  realChart();
  scatterChart($("#c-scatter"), {
    pts: V.scatter, height: 300, xfmt: (x) => money(x), yfmt: (y) => `${num(y, 0)}%`,
    now: { x: V.now, lo: F.lo, hi: F.hi, pred: F.pred }, fit: { a: F.a, b: F.b, xMax: F.x_max },
    tipFmt: (p) => `${fmtMonth(parseT(p[2]))}<br>start ${money(p[0])}<br><b>${pct(p[1])} a year</b> for ten years`,
    label: "Real gold price against the following ten-year real return",
  });
  lineChart($("#c-corr"), { t: P.corr.t.map(parseT), y: P.corr.v, zero: true, yMin: -1, yMax: 1, height: 180, fmt: (x) => num(x, 2), label: "Rolling correlation of gold and stocks" });
  lineChart($("#c-gp"), { t: B.ratios.platinum.t.map(parseT), y: B.ratios.platinum.v, height: 180, fmt: (x) => nf(2).format(x), label: "Gold to platinum price ratio" });
}

/* ------------------------------------------------------------------ forecasts */
const HZ = ["1w", "1m", "1y"];
const HL = { "1w": "1 week", "1m": "1 month", "1y": "1 year" };
const FCN = [["board", "The board"], ["market", "Market-implied"], ["rw", "Random walk"]];
const share = (x) => `${nf(0).format(100 * x)}%`;

function renderForecasts() {
  const v = $("#v-forecasts"), F = B.forecast, T = B.targets;
  const P = paperById();
  const ref = (id) => (P[id] ? `<a href="#research/p-${id}">${esc(shortRef(P[id]))}</a>` : "");
  const out = [`
  <div class="block">
    <div class="kicker">Forecasts</div>
    <p class="lead">Every trading day the board forecasts the gold price one week, one month and one year ahead, as a range of outcomes with probabilities rather than a single number. Each forecast is logged before its outcome exists and scored once it does, so the record shows what the board knows and what it does not.</p>
    <p class="note">A statistical exercise to learn from, not investment advice.</p>
  </div>`];

  if (F) {
    const TD = F.today, I = TD.inputs;
    const stats = HZ.map((h) => {
      const x = TD.by_h[h], b = x.q.board;
      return `<div class="stat"><div class="k">${x.label}, to ${day(x.T)}</div><div class="v">${money(b[2])}</div>
        <div class="s">half the time ${money(b[1])} to ${money(b[3])}<br>nine in ten ${money(b[0])} to ${money(b[4])}</div></div>`;
    }).join("");
    const rows = FCN.map(([m, l]) => `<tr><td>${l}</td>${HZ.map((h) => {
      const q = TD.by_h[h].q[m];
      return `<td>${money(q[2])}<br><span class="small nw">${money(q[0])}–${nf(0).format(q[4])}</span></td>`;
    }).join("")}</tr>`).join("");
    out.push(`
  <div class="block" id="fc-today">
    <div class="chart-head"><h2>Today's forecast</h2><span class="small">from the close of ${day(TD.o)}, ${money(TD.S)}</span></div>
    <div class="stats">${stats}</div>
    <div class="chart" id="c-fan"></div>
    ${legend([["line", "Price"], ["dots", "Median forecast"], ["band", "50% and 90% ranges"], ["mark", "Bank targets"]])}
    <p class="note">Half of the board's probability lies below the median, half above. The price should land inside the darker range half the time and inside the lighter range nine times in ten. Grey dots: bank targets for the end of a period, for comparison.</p>
    <table class="src fc"><tr><th>Median, 90% range</th><th>1 week</th><th>1 month</th><th>1 year</th></tr>${rows}</table>
    <p class="note">Inputs today: gold implied volatility (GVZ) ${nf(1).format(I.gvz)}%, recent realised volatility ${nf(1).format(I.ewma)}% (one year: ${nf(1).format(I.rv)}%), 3-month Treasury bill ${nf(2).format(I.bill)}%, 12-month trend ${I.trend > 0 ? "above" : "below"} the bill rate. The three forecasters are explained <a href="#forecasts/fc-how">below</a>.</p>
  </div>`);
  }

  if (T) {
    const S = B.price.usd.last;
    const groups = T.groups.slice().sort((a, b) => a.t.localeCompare(b.t) || a.type.localeCompare(b.type));
    const rows = groups.map((g) => `<tr><td>${esc(g.horizon)}</td><td>${money(g.med)}<br><span class="small">${pct(100 * (g.med / S - 1), 0)} from today</span></td><td>${g.n > 1 ? `${money(g.lo)} to ${money(g.hi)}` : "one bank"}</td><td>${g.n}</td></tr>`).join("");
    const all = T.list.map((x) => `<tr><td>${esc(x.bank)}</td><td>${esc(x.horizon)}</td><td>${money(x.usd)}${x.prev ? `<br><span class="small">before ${money(x.prev)}</span>` : ""}</td><td>${day(x.published)}<br><a class="small" href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.via)}</a></td></tr>`).join("");
    const news = (B.news || []).map((n) => `<li><a href="${esc(n.url)}" rel="noopener" target="_blank">${esc(n.title)}</a><span class="small">${esc(n.src)} · ${day(n.date)}</span></li>`).join("");
    out.push(`
  <div class="block" id="fc-banks">
    <div class="chart-head"><h2>What banks expect</h2><span class="small">checked ${day(T.checked)}</span></div>
    <p>Published gold price targets of the large banks, by the date they refer to. Median and range across banks; "average" targets refer to the mean price over the year.</p>
    <table class="src"><tr><th>For</th><th>Median</th><th>Range</th><th>Banks</th></tr>${rows}</table>
    <p class="note">Bank targets are single numbers without stated odds, so the log rule cannot score them; the board shows them next to its own ranges for comparison. ${esc(T.rule)}</p>
    <details class="more"><summary>All ${T.list.length} targets with sources</summary>
      <table class="src"><tr><th>Bank</th><th>For</th><th>Target</th><th>Published</th></tr>${all}</table>
    </details>
    ${news ? `<details class="more"><summary>Headlines on gold forecasts, last three weeks</summary>
      <ul class="news">${news}</ul>
      <p class="note">Collected automatically from Google News at every update: headlines that name a dollar figure for gold. Not checked; a figure enters the table above only after a check against the source.</p>
    </details>` : ""}
  </div>`);
  }

  if (F) {
    const L = F.live, BT = F.backtest;
    // live track record
    let live;
    if (!L.n_made) {
      live = `<p>The log opens with the first scheduled update after ${day(F.model.fixed)}. Scores follow as targets pass: one week, one month and one year after the first forecast.</p>`;
    } else {
      const scored = HZ.reduce((a, h) => a + (L.by_h[h].n || 0), 0);
      const rows = HZ.map((h) => {
        const r = L.by_h[h];
        if (!r.n) return `<tr><td>${HL[h]}</td><td>0 of ${r.open}</td><td colspan="2">first score after the close of ${r.next ? day(r.next) : "n/a"}</td></tr>`;
        const d = r.board_vs_rw;
        return `<tr><td>${HL[h]}</td><td>${r.n} of ${r.n + r.open}</td><td>${dsign(d.d)}<br><span class="small">${dsign(d.lo)} to ${dsign(d.hi)}</span></td><td>${share(r.board.cov90)}</td></tr>`;
      }).join("");
      const recent = L.recent.slice().reverse().slice(0, 30).map((x) => {
        const inside = x.y != null ? (x.y >= x.q[0] && x.y <= x.q[4] ? "inside" : "outside") : "";
        return `<tr><td>${day(x.o)}</td><td>${HL[x.h]}<br><span class="small">to ${day(x.T)}</span></td><td>${money(x.q[2])}<br><span class="small">${money(x.q[0])} to ${money(x.q[4])}</span></td><td>${x.y != null ? `${money(x.y)}<br><span class="small">${inside}, score ${dsign(x.ls.board)}</span>` : `<span class="small">open</span>`}</td></tr>`;
      }).join("");
      live = `<p>Logged since ${day(L.started)}: ${L.n_made} forecasts, ${scored} scored so far.</p>
      <table class="src"><tr><th>Horizon</th><th>Scored</th><th>Board minus random walk, mean and 90% interval</th><th>Inside 90% range</th></tr>${rows}</table>
      <details class="more"><summary>Latest forecasts in the log</summary>
        <table class="src"><tr><th>From close of</th><th>Horizon</th><th>Median, 90% range</th><th>Outcome</th></tr>${recent}</table>
      </details>`;
    }
    out.push(`
  <div class="block" id="fc-live">
    <div class="chart-head"><h2>Track record</h2><span class="small"><a href="data/forecasts.json">full log</a></span></div>
    ${live}
    <p class="note">One forecast per horizon per trading day, from the last settled close. A forecast cannot change once logged; the log is public and only grows. Forecasts made on neighbouring days overlap, so the one-year record will rest on few independent years for a long time.</p>
  </div>`);

    // backtest
    const by = BT.by_h;
    const lsRows = HZ.filter((h) => by[h]).map((h) => `<tr><td>${HL[h]}</td>${FCN.map(([m]) => `<td>${num(by[h][m].ls, 2)}<br><span class="small">${share(by[h][m].cov90)}</span></td>`).join("")}</tr>`).join("");
    const dRows = HZ.filter((h) => by[h]).map((h) => `<tr><td>${HL[h]}</td>${["board_vs_rw", "board_vs_market"].map((k) => `<td>${dsign(by[h][k].d)}<br><span class="small nw">${dsign(by[h][k].lo)} to ${dsign(by[h][k].hi)}</span></td>`).join("")}</tr>`).join("");
    const w = by["1w"]?.board_vs_rw, m = by["1m"]?.board_vs_rw, y = by["1y"]?.board_vs_rw;
    const iv = (d) => `${dsign(d.d)} (90% interval ${dsign(d.lo)} to ${dsign(d.hi)})`;
    out.push(`
  <div class="block" id="fc-bt">
    <div class="chart-head"><h2>Backtest since ${BT.from ? BT.from.slice(0, 4) : "2009"}</h2></div>
    <p>The same three forecasters, run on every trading day from ${day(BT.from)} to ${day(BT.to)} with only the data known on that day. ${w && m && y ? `The board beat the random walk by ${iv(w)} at one week, by ${iv(m)} at one month and by ${iv(y)} at one year. A difference of 0.05 means the board put about 5% more probability on what happened, on average.` : ""}</p>
    <table class="src fc"><tr><th>Mean log score, share inside 90% range</th>${FCN.map(([, l]) => `<th>${l}</th>`).join("")}</tr>${lsRows}</table>
    <table class="src fc"><tr><th>Difference, 90% interval</th><th>Board minus random walk</th><th>Board minus market-implied</th></tr>${dRows}</table>
    <div class="chart-head" style="margin-top:18px"><h2 style="font-size:16px">Running total against the random walk</h2>
      <span class="seg" id="fh">${HZ.map((h) => `<button data-h="${h}">${HL[h]}</button>`).join("")}</span></div>
    <div class="chart" id="c-cum"></div>
    ${legend([["line", "The board"], ["grey", "Market-implied"]])}
    <p class="note">Sum of daily log-score differences against the random walk. A rising line means the forecaster did better than the random walk in that stretch; read the slope, not the level. Steps mark shocks such as April 2013 or March 2020, when the random walk, calibrated on a calm year, treated large moves as near impossible. Most of the one-year edge comes from volatility: the board pulls it back toward its long-run level instead of assuming that this year's calm or turbulence lasts all year. The trend tilt adds about a quarter of the edge (backtest without it, December 2026). The board's long-run volatility (16%) was set with this sample in view, which flatters it a little; the live record above is the clean test (${ref("bailey2014")} on backtests).</p>
  </div>`);

    out.push(`
  <div class="block" id="fc-how">
    <h2 style="font-size:19px">How it works</h2>
    <ul class="plain">
      <li><b style="font-weight:400">Three forecasters.</b> The board: a Student-t distribution, with fatter tails at short horizons. Its volatility blends gold implied volatility (GVZ) with recent realised volatility and drifts back toward a long-run ${nf(0).format(100 * F.model.sigma_lr)}% with a half-life of about three months. Its centre is the Treasury bill rate plus a small tilt in the direction of the 12-month trend (${nf(1).format(F.model.tilt)} times the long-run volatility, after ${ref("moskowitz2012")}). Market-implied: normal, centred on the futures price, with GVZ as volatility. Random walk: normal, centred on today's price, with the past year's volatility.</li>
      <li><b style="font-weight:400">Timing.</b> Each forecast starts from the last settled close and is for the first close on or after the date one week, one month or one year later. It is logged before that close exists.</li>
      <li><b style="font-weight:400">Log score.</b> The natural log of the probability density a forecast put on the outcome (the log return that happened). Higher is better. It rewards sharp forecasts that turn out right and punishes heavily a forecast that called the outcome near impossible. It is proper: no forecaster can raise its expected score by misstating what it believes (${ref("gneiting2007")}). Differences read directly: +0.05 means about 5% more density on what happened.</li>
      <li><b style="font-weight:400">Calibration.</b> The share of outcomes inside the 90% range should be close to 90%, and inside the 50% range close to 50%.</li>
      <li><b style="font-weight:400">Intervals.</b> Forecasts from neighbouring days overlap, so intervals for mean differences use Newey-West standard errors with as many lags as trading days in the horizon.</li>
      <li><b style="font-weight:400">Fixed in advance.</b> All parameters were set on ${day(F.model.fixed)}. Any later change will be dated here and will not rewrite logged forecasts.</li>
    </ul>
  </div>`);
  }
  v.innerHTML = out.join("");

  if (F) {
    // fan chart: last year of prices, the board's quantiles for a year ahead, bank targets
    const S = B.price.series, t = S.t.map(parseT), last = t.at(-1);
    const i0 = t.findIndex((x) => x >= last - 366 * 864e5);
    const TD = F.today, fan = TD.fan, o = parseT(TD.o);
    const ft = [o, ...fan.t.map(parseT)], q = (j) => [TD.S, ...fan.q[j]];
    const end = ft.at(-1) + 31 * 864e5;
    const marks = (T ? T.groups : []).filter((g) => g.type === "end" && parseT(g.t) <= end)
      .map((g) => ({ t: parseT(g.t), y: g.med, lo: g.lo, hi: g.hi, tip: targetTip(g, 1, "usd") }));
    lineChart($("#c-fan"), {
      t: t.slice(i0), y: S.usd.slice(i0), height: 260, fmt: (x) => money(x),
      proj: { t: ft, y: q(2), label: "board median", bands: [{ lo: q(0), hi: q(4), op: 0.10 }, { lo: q(1), hi: q(3), op: 0.14 }] },
      marks, label: "Gold price over the last year and the board's forecast for the next year, with bank targets",
    });
    const cum = () => {
      $$("#fh button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.h === state.fh));
      const c = F.backtest.by_h[state.fh]?.cum;
      if (!c) return;
      lineChart($("#c-cum"), {
        t: c.t.map(parseT), y: c.board, y1label: "The board", y2: { y: c.market, label: "Market-implied" },
        zero: true, height: 200, dateFmt: fmtMonth, fmt: (x) => num(x, 0),
        label: `Cumulative log score against the random walk, ${HL[state.fh]} forecasts`,
      });
    };
    $("#fh").addEventListener("click", (e) => { const h = e.target.dataset.h; if (h) { state.fh = h; cum(); } });
    cum();
  }
}

/* ------------------------------------------------------------------ research */
function renderResearch() {
  const v = $("#v-research");
  const groups = { gold: "Gold", markets: "Markets", trading: "Trading" };
  v.innerHTML = `
  <div class="block">
    <div class="kicker">What the research says</div>
    ${lessons()}
  </div>
  <div class="block">
    <div class="kicker">The papers</div>
    <p>Executive summaries of the ${R.length} pieces of research behind the board: what gold is and what moves it, how markets price information, and what is known about trading on signals. Each says where it shows up on the board.</p>
    <div class="filters seg" id="rf"><button data-g="all">All</button>${Object.entries(groups).map(([k, l]) => `<button data-g="${k}">${l}</button>`).join("")}</div>
  </div>
  <div class="block" id="papers"></div>`;
  const draw = (drawResearch = () => {
    $$("#rf button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.g === state.group)));
    const list = R.filter((p) => state.group === "all" || p.group === state.group);
    $("#papers").innerHTML = list.map((p) => `
      <article class="paper" id="p-${p.id}">
        <div class="meta">${groups[p.group]} · ${p.year} · ${esc(p.venue)}</div>
        <h3><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a></h3>
        <div class="au">${esc(p.authors)}</div>
        <p>${esc(p.finding)}</p>
        <div class="q"><b>Question.</b> ${esc(p.question)}</div>
        <div class="u"><b>On the board.</b> ${esc(p.use)}</div>
      </article>`).join("");
  });
  $("#rf").addEventListener("click", (e) => { if (e.target.dataset.g) { state.group = e.target.dataset.g; draw(); } });
  draw();
}

/* What everyone should take from the literature. Numbers marked "on this board" come from board.json. */
function lessons() {
  const P = paperById();
  const cite = (...ids) => `(${ids.filter((id) => P[id]).map((id) => `<a href="#research/p-${id}">${esc(shortRef(P[id]).replace(/ \((\d{4})\)$/, " $1"))}</a>`).join("; ")})`;
  const words = ["no", "one", "two", "three", "four", "five", "six"];
  const ci = (o, d = 1) => `${pct(o.b ?? o.mean, d)} (90% interval ${pct(o.lo, d)} to ${pct(o.hi, d)})`;
  const [e0, e1] = B.sensitivity.eras, V = B.valuation, H = B.portfolio.haven, C = B.portfolio.corr;
  const cv = C.v.filter((x) => x != null), corrSince = C.t[0].slice(0, 4);
  const r2 = (x) => num(x, 2).replace(/^(\d)/, x > 0 ? "+$1" : "$1");
  const L = [
    ["Gold is priced as an asset, not as a commodity.",
      `Nearly all gold ever mined still exists, and a year's output adds little to it. The price is set by who is willing to hold the stock, not by mining cost, and it moves on expectations about large holders: the mere prospect of official sales held prices down ${cite("salant1978")}. Most of gold's value comes from its role as an investment ${cite("jermann2025")}.`],
    ["Real interest rates and the dollar move it most.",
      `Gold pays no interest, so its real price falls when real yields rise ${cite("barsky1988")}. Since the 1980s the long-term real rate has been the strongest single driver, after inflation expectations dominated in the 1970s ${cite("chicagofed2021", "jermann2025")}, and gold has risen when the dollar weakened ${cite("capie2005")}. Neither link is fixed. On this board a one-point rise in the 10-year real yield went with a change in the gold price of ${ci(e0)} in ${e0.label.replace("-", "–")} and ${ci(e1)} since 2022.`],
    ["It holds its value over centuries, not over years.",
      `Gold's purchasing power was roughly constant from 1560 to 1976, but it sat far from that level for decades at a time ${cite("jastram1977")}. Over horizons that matter to investors it is a poor inflation hedge ${cite("erb2013")}. Its long-run real return is small: about 1.1% a year from 1836 to 2011, with a yearly standard deviation of 13% ${cite("barro2016")}.`],
    ["The starting price matters for the next decade, not the next month.",
      `When gold's real price was high, the following ten years' real returns were low ${cite("erb2013")}, much as stock valuations predict returns over years but not weeks ${cite("campbell1988")}. Prices can stay far from value for a long time, because betting against the crowd is risky ${cite("delong1990", "shiller1981")}. On this board ${V.rich.neg} of ${V.rich.n} months that started at 1.5 times the long-run average or more were followed by negative ten-year real returns, but they fall into only ${words[V.rich.episodes.length] || V.rich.episodes.length} episodes (${esc(V.rich.episodes.join(" and ").replace(/-/g, "–"))}).`],
    ["A safe haven for days, not a hedge for every crisis.",
      `In the US, UK and Germany gold held up when stocks crashed, but the effect faded within about three weeks ${cite("baur2010a")}, and it did not hold in every market ${cite("baur2010b")}. Gold rises more on geopolitical threats than on acts ${cite("baur2020", "caldara2022")}, and its price relative to platinum tracks fear of disaster ${cite("huang2019")}. On this board gold averaged ${pct(H.mean, 1)} (90% interval ${pct(H.lo, 1)} to ${pct(H.hi, 1)}) in the worst 5% of stock-market weeks since ${H.since}.`],
    ["Central banks can override the usual relationships.",
      `Official buyers do not respond to real rates the way private investors do. Emerging-market central banks have raised gold's share of reserves, most where sanctions risk is high ${cite("arslanalp2023")}. Their buying of about 1,000 tonnes a year since 2022 coincided with the weaker link to real yields. Whether this is a lasting break or a phase is the open question ${cite("erb2013", "oconnor2015")}.`],
    ["Judge gold by what it does to a portfolio.",
      `An asset's worth lies in what it adds to a portfolio's return and risk, not in its own return ${cite("markowitz1952")}. Commodity futures as a class earned returns similar to stocks while moving differently from them ${cite("gorton2006")}. Gold's case rests on its correlation with stocks, and that moves: on this board the 52-week correlation is ${r2(C.last)}, and since ${corrSince} it has ranged from ${r2(Math.min(...cv))} to ${r2(Math.max(...cv))}.`],
    ["Prices are hard to predict, and most signals that seem to work do not.",
      `Public information is largely in the price already ${cite("fama1970")}, though never completely, or no one would pay to gather it ${cite("grossman1980")}. The most durable exception is momentum: recent winners keep winning for months, in stocks ${cite("jegadeesh1993")} and in futures, gold included ${cite("moskowitz2012", "asness2013", "hurst2017")}. Hedging pressure also shifts futures returns ${cite("bessembinder1992")}. Most other backtested signals are overfitted ${cite("bailey2014", "harvey2016")}, and investors who trade most earn least ${cite("barber2000")}.`],
  ];
  return `
    <p class="lead">Gold pays nothing and is almost never used up. Its price therefore depends on what holders give up by keeping it, on how much they fear bad times, and on buyers who care about neither. Eight findings recur across the papers below.</p>
    <ol class="lessons">${L.map(([h, t]) => `<li><h3>${h}</h3><p>${t}</p></li>`).join("")}</ol>
    <p class="note">The board follows from these findings: it tracks the drivers research has found to matter, marks each with a fixed rule rather than a fitted model, and reports its own estimates with intervals. Its own price forecasts are stated as ranges with probabilities and scored in the open on the <a href="#forecasts">Forecasts</a> tab. None of it is investment advice.</p>`;
}

/* ------------------------------------------------------------------ about */
const SOURCES = {
  gold_gc: ["Gold, COMEX front-month futures (GC=F)", "Yahoo Finance", "daily"],
  silver_si: ["Silver futures (SI=F)", "Yahoo Finance", "daily"],
  platinum_pl: ["Platinum futures (PL=F)", "Yahoo Finance", "daily"],
  eurusd: ["EUR/USD", "Yahoo Finance", "daily"],
  spx: ["S&P 500 index", "Yahoo Finance", "daily"],
  ust_real10: ["10-year real yield (TIPS)", "US Treasury, daily real yield curve", "daily"],
  ust_nom10: ["10-year Treasury yield (for the breakeven)", "US Treasury, daily par yield curve", "daily"],
  ust_nom2: ["2-year Treasury yield", "US Treasury, daily par yield curve", "daily"],
  nyfed_effr: ["Effective fed funds rate", "Federal Reserve Bank of New York", "daily"],
  fed_broad_dollar: ["Nominal broad dollar index", "Federal Reserve, H.10 release", "weekly release"],
  vix: ["VIX", "Cboe, via Yahoo Finance", "daily"],
  epu_daily: ["Economic policy uncertainty, daily", "Baker, Bloom & Davis (policyuncertainty.com)", "daily"],
  bls_cpi: ["US CPI, all items, seasonally adjusted", "Bureau of Labor Statistics", "monthly"],
  gpr_daily: ["Geopolitical risk index, daily", "Caldara & Iacoviello", "weekly release"],
  cftc_gold: ["Commitments of Traders, gold", "CFTC", "weekly"],
  worldbank_monthly: ["Gold, silver, platinum since 1960", "World Bank Pink Sheet", "monthly"],
  gvz: ["Gold implied volatility (GVZ)", "Cboe, via Yahoo Finance", "daily"],
  ust_3m: ["3-month Treasury bill yield", "US Treasury, daily par yield curve", "daily"],
  proj_gold: ["COMEX gold futures for later delivery, to two years ahead", "CME, via Yahoo Finance", "every update"],
  proj_rates: ["Forward yields; Treasury option-implied volatility (MOVE)", "US Treasury par and real yield curves; ICE, via Yahoo Finance", "every update"],
  fomc_sep: ["FOMC projections of the fed funds rate", "Federal Reserve, Summary of Economic Projections", "four times a year"],
  proj_vix: ["VIX term structure (3-month, 6-month, 1-year) and VVIX", "Cboe, via Yahoo Finance", "every update"],
  news: ["Headlines on gold price forecasts", "Google News", "every update"],
  forecast: ["The board's forecasts and scores", "this board, data/forecasts.json", "daily"],
};

function renderAbout() {
  const v = $("#v-about");
  const rows = Object.entries(SOURCES).map(([k, [what, who, freq]]) => {
    const st = B.status[k] || {};
    const flag = st.ok === false ? ` · last fetch failed, showing data to ${esc(st.last)}` : "";
    return `<tr><td>${esc(what)}</td><td>${esc(who)}</td><td>${freq}<br><span class="small">to ${esc(st.last || "n/a")}${flag}</span></td></tr>`;
  }).join("");
  v.innerHTML = `
  <div class="block">
    <div class="kicker">About</div>
    <p>The Gold Board tracks the gold market and weighs gold as an investment with the forces that research has found to matter. It refreshes itself several times a day from free public sources. It describes the market, and it makes its own price forecasts in the open so that they can be scored. Nothing on it is investment advice.</p>
  </div>
  <div class="block">
    <h2 style="font-size:19px">How to read it</h2>
    <ul class="plain">
      <li><b style="font-weight:400">Drivers</b> carry a fixed rule each. Near-term drivers concern weeks to months; central banks and valuation concern years. Near and long term often disagree.</li>
      <li><b style="font-weight:400">Estimates</b> come with intervals. A wide interval means the data cannot tell, not that the effect is zero.</li>
      <li><b style="font-weight:400">Valuation</b> rests on few independent decades. It speaks to ten-year outcomes and says little about the next month.</li>
      <li><b style="font-weight:400">Dotted lines</b> are projections that markets or forecasters publish, each with its source and, where one exists, a 90% band. The board's own forecasts are on the Forecasts tab, scored as their dates pass.</li>
    </ul>
  </div>
  <div class="block">
    <h2 style="font-size:19px">Rules</h2>
    <table class="src"><tr><th>Driver</th><th>Rule</th></tr>
    ${B.drivers.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.rule)}</td></tr>`).join("")}</table>
  </div>
  <div class="block">
    <h2 style="font-size:19px">Data</h2>
    <table class="src"><tr><th>Series</th><th>Source</th><th>Frequency</th></tr>${rows}
      <tr><td>Central bank purchases, ETF flows</td><td>World Gold Council, Gold Demand Trends</td><td>quarterly, entered by hand</td></tr>
      <tr><td>Bank gold price targets</td><td>bank research as reported by ${esc([...new Set((B.targets?.list || []).map((x) => x.via))].join(", "))}</td><td>entered by hand, checked ${B.targets ? esc(day(B.targets.checked)) : "n/a"}</td></tr>
      <tr><td>Live spot price</td><td>gold-api.com</td><td>every minute in the browser</td></tr></table>
    <p class="note">Daily prices are COMEX front-month futures, which sit slightly above spot. Yields, the dollar and the Fed funds rate come straight from the Treasury and the Federal Reserve, with a lag of one to five days; the 10-year breakeven is the nominal minus the real 10-year yield. All computed values are in <a href="data/board.json">data/board.json</a>.</p>
  </div>
  <div class="block">
    <h2 style="font-size:19px">Methods</h2>
    <ul class="plain">
      <li>Real prices: monthly gold price times latest CPI over CPI of the month.</li>
      <li>Ten-year outcomes: annualised real return from each month since January 1975 to ten years later; least-squares line on the log real price; band from the 10th and 90th percentile of past residuals.</li>
      <li>Sensitivities: weekly log returns on weekly changes, 104-week windows, Newey-West standard errors with four lags, 90% intervals with t = 1.66.</li>
      <li>Safe-haven test: weeks in which the S&amp;P 500 fell by its worst 5%; mean gold return with a bootstrap interval (10,000 draws).</li>
      <li>Trend: 12-month gold return minus the average Fed funds rate over the same year.</li>
      <li>Gold projection: the futures curve; band lognormal with GVZ as volatility, widening with the square root of time.</li>
      <li>Rate projections: forward yields from the Treasury par curves, treating par yields as zero-coupon yields; band normal with the MOVE index (basis points a year), widening with the square root of time. The real-yield band borrows nominal volatility, since no option market prices real yields.</li>
      <li>VIX projection: forward values from the Cboe 3-month, 6-month and 1-year indices; band from VVIX, for the first 30 days only.</li>
      <li>Board forecasts and scoring: see <a href="#forecasts/fc-how">How it works</a> on the Forecasts tab.</li>
    </ul>
  </div>
  <div class="block">
    <p class="note">Not investment advice. Figures can be wrong or late; check the sources before acting. Typeface: Roboto (Apache License 2.0).</p>
  </div>`;
}

init();
