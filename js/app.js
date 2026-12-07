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
const state = { cur: localStorage.getItem("gb-cur") === "eur" ? "eur" : "usd", range: "1Y", real: true, group: "all" };
const SIG = { 1: ["t", "Tailwind"], 0: ["n", "Neutral"], "-1": ["h", "Headwind"] };
const sigHTML = (s) => `<span class="sig"><i class="mk ${SIG[s][0]}"></i>${SIG[s][1]}</span>`;
const paperById = () => Object.fromEntries(R.map((p) => [p.id, p]));
const surname = (n) => n.trim().match(/((?:[Dd]e |[Vv]an |[Vv]on )?\S+)$/)[1];
const shortRef = (p) => {
  const names = p.authors.split(/, | and /).map(surname);
  return `${names.length > 2 ? `${names[0]} et al.` : names.join(" & ")} (${p.year})`;
};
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
  stamp(); renderNow(); renderDrivers(); renderValue(); renderResearch(); renderAbout();
  route(); window.addEventListener("hashchange", route);
  live(); setInterval(() => { if (!document.hidden) live(); }, 60000);
}

function stamp() {
  const d = new Date(B.updated);
  $("#stamp").textContent = `updated ${d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}

function route() {
  const id = (location.hash || "#now").slice(1).split("/")[0];
  const view = ["now", "drivers", "value", "research", "about"].includes(id) ? id : "now";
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
    <p class="note" style="margin-top:14px">Lines show the last 12 months; central banks the last five quarters and valuation the last ten years, each against its average (dashed). Each driver is marked by one fixed rule. The count is not a forecast and not a recommendation.</p>
  </div>
  <div class="block">
    <div class="chart-head"><h2>Price</h2>
      <span class="seg" id="rng">${["1M", "6M", "1Y", "5Y", "10Y", "All"].map((r) => `<button data-r="${r}">${r}</button>`).join("")}</span></div>
    <div class="chart" id="c-price"></div>
    <p class="note">${esc(B.price.source)}. Weekly closes before the last three years.</p>
  </div>`;
  $("#cur").addEventListener("click", (e) => { const c = e.target.dataset.c; if (c) { state.cur = c; localStorage.setItem("gb-cur", c); hero(); priceChart(); live(); } });
  $("#rng").addEventListener("click", (e) => { const r = e.target.dataset.r; if (r) { state.range = r; priceChart(); } });
  const refs = { cb: B.central_banks.avg5y_quarter, value: 1 };
  B.drivers.forEach((d) => {
    const host = $(`.ts[data-id="${d.id}"]`);
    if (host && d.spark) tileSpark(host, d.spark, { ref: refs[d.id], bars: d.id === "cb" });
  });
  hero(); priceChart();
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
}

function priceChart() {
  $$("#rng button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.r === state.range));
  const S = B.price.series, t = S.t.map(parseT), y = S[state.cur];
  const last = t[t.length - 1];
  const back = { "1M": 31, "6M": 183, "1Y": 366, "5Y": 1827, "10Y": 3653, All: 1e6 }[state.range] * 864e5;
  const i0 = t.findIndex((x) => x >= last - back);
  lineChart($("#c-price"), {
    t: t.slice(i0), y: y.slice(i0), area: true, height: 240,
    fmt: (v) => money(v, state.cur), label: `Gold price in ${state.cur.toUpperCase()}, ${state.range}`,
  });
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
    if (det.open && d.hist) lineChart($(`#h-${d.id}`), { t: d.hist.t.map(parseT), y: d.hist.v, height: 170, fmt: unitFmt(d), zero: d.unit === "% OI", label: `${d.name}, five years` });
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
    <p class="note">The board follows from these findings: it tracks the drivers research has found to matter, marks each with a fixed rule rather than a fitted model, and reports its own estimates with intervals. It is context, not a forecast, and not investment advice.</p>`;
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
    <p>The Gold Board tracks the gold market and weighs gold as an investment with the forces that research has found to matter. It refreshes itself several times a day from free public sources. It describes; it does not predict prices or give investment advice.</p>
  </div>
  <div class="block">
    <h2 style="font-size:19px">How to read it</h2>
    <ul class="plain">
      <li><b style="font-weight:400">Drivers</b> carry a fixed rule each. Near-term drivers concern weeks to months; central banks and valuation concern years. Near and long term often disagree.</li>
      <li><b style="font-weight:400">Estimates</b> come with intervals. A wide interval means the data cannot tell, not that the effect is zero.</li>
      <li><b style="font-weight:400">Valuation</b> rests on few independent decades. It speaks to ten-year outcomes and says little about the next month.</li>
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
    </ul>
  </div>
  <div class="block">
    <p class="note">Not investment advice. Figures can be wrong or late; check the sources before acting. Typeface: Roboto (Apache License 2.0).</p>
  </div>`;
}

init();
