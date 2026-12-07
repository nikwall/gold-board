// Small SVG chart kit for the board: one series colour, hairline grid, crosshair + tooltip.
const NS = "http://www.w3.org/2000/svg";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const C = { gold: "#9a7520", ink: "#5f5f5f", ink2: "#767676", line: "#ececec", line2: "#d9d9d9", white: "#ffffff" };

function s(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

export const parseT = (d) => {
  const [y, m, dd] = d.split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, dd || 1);
};
export const fmtDay = (t) => { const d = new Date(t); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const fmtMonth = (t) => { const d = new Date(t); return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const step0 = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const e = step0 / mag;
  const step = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

function timeTicks(t0, t1, width) {
  const maxN = Math.max(2, Math.floor(width / 64));
  const days = (t1 - t0) / 864e5;
  const out = [];
  const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
  if (days > 730) {
    const step = [1, 2, 5, 10, 20, 25, 50].find((k) => (y1 - y0) / k <= maxN) || 50;
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
      const t = Date.UTC(y, 0, 1);
      if (t >= t0 && t <= t1) out.push([t, String(y)]);
    }
  } else if (days > 62) {
    const step = [1, 2, 3, 6].find((k) => days / 30.4 / k <= maxN) || 6;
    let d = new Date(t0); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    while (d.getTime() <= t1) {
      if (d.getUTCMonth() % step === 0) out.push([d.getTime(), d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MON[d.getUTCMonth()]]);
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    }
  } else {
    const step = days / 7 <= maxN ? 7 : 14;
    for (let t = t0 + 864e5; t <= t1; t += 864e5) {
      const d = new Date(t);
      if (d.getUTCDay() === 1 && Math.round((t - t0) / 864e5) % step < 7) out.push([t, `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`]);
    }
  }
  return out;
}

// Render `draw(width)` now and whenever the host's width changes (incl. becoming visible).
function mount(host, draw) {
  let w = 0;
  const run = () => {
    const nw = Math.round(host.clientWidth);
    if (nw > 0 && nw !== w) { w = nw; host.querySelector("svg")?.remove(); draw(nw); }
  };
  if (host._ro) host._ro.disconnect();
  host._ro = new ResizeObserver(run);
  host._ro.observe(host);
  host.querySelector("svg")?.remove();
  w = 0; run();
}

function tipFor(host) {
  let tip = host.querySelector(".tip");
  if (!tip) { tip = document.createElement("div"); tip.className = "tip"; host.appendChild(tip); }
  return tip;
}

function placeTip(host, tip, x, y) {
  const hw = tip.offsetWidth / 2, W = host.clientWidth;
  const cx = Math.min(Math.max(x, hw), W - hw);
  tip.style.left = `${cx}px`;
  tip.style.top = `${Math.max(y - 10, tip.offsetHeight)}px`;
}

function bisect(ts, t) {
  let lo = 0, hi = ts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] < t) lo = m; else hi = m; }
  return t - ts[lo] < ts[hi] - t ? lo : hi;
}

/**
 * Line chart over time.
 * o = { t:[ms], y:[num|null], band:{lo:[],hi:[]}, refs:[{y,label}], fmt, dateFmt, height, area, zero, yMin, yMax, label }
 */
export function lineChart(host, o) {
  host.setAttribute("role", "img");
  if (o.label) host.setAttribute("aria-label", o.label);
  const H = o.height || 220, M = { t: 12, r: 46, b: 24, l: 2 };
  const fmt = o.fmt || ((v) => v.toLocaleString("en-US"));
  const dateFmt = o.dateFmt || fmtDay;
  mount(host, (W) => {
    const idx = o.t.map((_, i) => i).filter((i) => o.y[i] != null);
    if (!idx.length) return;
    const ts = idx.map((i) => o.t[i]), ys = idx.map((i) => o.y[i]);
    const lo = o.band ? idx.map((i) => o.band.lo[i]) : null, hi = o.band ? idx.map((i) => o.band.hi[i]) : null;
    let mn = Math.min(...ys, ...(lo || []).filter((v) => v != null)), mx = Math.max(...ys, ...(hi || []).filter((v) => v != null));
    (o.refs || []).forEach((r) => { mn = Math.min(mn, r.y); mx = Math.max(mx, r.y); });
    if (o.zero) { mn = Math.min(mn, 0); mx = Math.max(mx, 0); }
    if (o.yMin != null) mn = o.yMin; if (o.yMax != null) mx = o.yMax;
    const yt = niceTicks(mn, mx, H < 160 ? 3 : 4);
    const t0 = ts[0], t1 = ts[ts.length - 1];
    const X = (t) => M.l + ((t - t0) / (t1 - t0 || 1)) * (W - M.l - M.r);
    const Y = (v) => M.t + (1 - (v - yt.lo) / (yt.hi - yt.lo)) * (H - M.t - M.b);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
    host.prepend(svg);
    // grid + y labels (right)
    yt.ticks.forEach((v) => {
      s("line", { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), stroke: v === 0 && o.zero ? C.line2 : C.line, "stroke-width": 1 }, svg);
      const tx = s("text", { x: W - M.r + 8, y: Y(v) + 4, class: "tick-lbl" }, svg); tx.textContent = fmt(v, true);
    });
    timeTicks(t0, t1, W - M.r).forEach(([t, l]) => {
      const tx = s("text", { x: X(t), y: H - 6, "text-anchor": "middle" }, svg); tx.textContent = l;
    });
    // band
    if (lo) {
      let d = "";
      ts.forEach((t, i) => { if (hi[i] != null) d += `${d ? "L" : "M"}${X(t).toFixed(1)},${Y(hi[i]).toFixed(1)}`; });
      for (let i = ts.length - 1; i >= 0; i--) if (lo[i] != null) d += `L${X(ts[i]).toFixed(1)},${Y(lo[i]).toFixed(1)}`;
      s("path", { d: d + "Z", fill: "rgba(154,117,32,0.13)", stroke: "none" }, svg);
    }
    let d = "";
    ts.forEach((t, i) => { d += `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(ys[i]).toFixed(1)}`; });
    if (o.area) s("path", { d: `${d}L${X(t1).toFixed(1)},${Y(yt.lo)}L${X(t0).toFixed(1)},${Y(yt.lo)}Z`, fill: "rgba(154,117,32,0.08)" }, svg);
    (o.refs || []).forEach((r) => {
      s("line", { x1: M.l, x2: W - M.r, y1: Y(r.y), y2: Y(r.y), stroke: C.ink2, "stroke-width": 1 }, svg);
      if (r.label) { const tx = s("text", { x: M.l + 2, y: Y(r.y) - 5 }, svg); tx.textContent = r.label; }
    });
    s("path", { d, fill: "none", stroke: C.gold, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    s("circle", { cx: X(t1), cy: Y(ys[ys.length - 1]), r: 4, fill: C.gold, stroke: C.white, "stroke-width": 2 }, svg);
    // crosshair
    const g = s("g", { opacity: 0 }, svg);
    const vl = s("line", { y1: M.t, y2: H - M.b, stroke: C.line2, "stroke-width": 1 }, g);
    const dot = s("circle", { r: 4.5, fill: C.gold, stroke: C.white, "stroke-width": 2 }, g);
    const tip = tipFor(host);
    const hit = s("rect", { x: 0, y: 0, width: W - M.r + 8, height: H, fill: "transparent" }, svg);
    const move = (ev) => {
      const box = svg.getBoundingClientRect();
      const px = (ev.clientX - box.left) * (W / box.width);
      const t = t0 + ((px - M.l) / (W - M.l - M.r)) * (t1 - t0);
      const i = bisect(ts, t);
      const x = X(ts[i]), y = Y(ys[i]);
      vl.setAttribute("x1", x); vl.setAttribute("x2", x); dot.setAttribute("cx", x); dot.setAttribute("cy", y);
      g.setAttribute("opacity", 1);
      let html = `${dateFmt(ts[i])}<br><b>${fmt(ys[i])}</b>`;
      if (lo && lo[i] != null) html += ` <span style="color:${C.ink2}">(${fmt(lo[i])} to ${fmt(hi[i])})</span>`;
      tip.innerHTML = html; tip.classList.add("on");
      placeTip(host, tip, x * (box.width / W), y * (box.height / H));
    };
    const off = () => { g.setAttribute("opacity", 0); tip.classList.remove("on"); };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", off);
  });
}

/** Column chart. o = { labels, values, fmt, ref:{y,label}, height, partial:[bool], tip:(i)=>html } */
export function barChart(host, o) {
  host.setAttribute("role", "img");
  if (o.label) host.setAttribute("aria-label", o.label);
  const H = o.height || 200, M = { t: 22, r: 4, b: 26, l: 4 };
  const fmt = o.fmt || ((v) => v.toLocaleString("en-US"));
  mount(host, (W) => {
    const n = o.values.length;
    const mx = Math.max(...o.values, o.ref ? o.ref.y : 0);
    const Y = (v) => M.t + (1 - v / mx) * (H - M.t - M.b);
    const slot = (W - M.l - M.r) / n, bw = Math.min(24, slot * 0.55);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
    host.prepend(svg);
    s("line", { x1: M.l, x2: W - M.r, y1: Y(0), y2: Y(0), stroke: C.line2, "stroke-width": 1 }, svg);
    const tip = tipFor(host);
    o.values.forEach((v, i) => {
      const cx = M.l + slot * (i + 0.5), x = cx - bw / 2, y = Y(v), h = Y(0) - y, r = Math.min(4, h);
      const p = `M${x},${Y(0)}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${Y(0)}Z`;
      s("path", { d: p, fill: C.gold, opacity: o.partial && o.partial[i] ? 0.45 : 1 }, svg);
      const tv = s("text", { x: cx, y: y - 6, "text-anchor": "middle" }, svg); tv.textContent = fmt(v);
      const tl = s("text", { x: cx, y: H - 8, "text-anchor": "middle" }, svg); tl.textContent = o.labels[i];
      const hit = s("rect", { x: cx - slot / 2, y: 0, width: slot, height: H, fill: "transparent" }, svg);
      const show = () => {
        const box = svg.getBoundingClientRect();
        tip.innerHTML = o.tip ? o.tip(i) : `${o.labels[i]}<br><b>${fmt(v)}</b>`; tip.classList.add("on");
        placeTip(host, tip, cx * (box.width / W), y * (box.height / H));
      };
      hit.addEventListener("pointerenter", show); hit.addEventListener("pointerdown", show);
      hit.addEventListener("pointerleave", () => tip.classList.remove("on"));
    });
    if (o.ref) {
      s("line", { x1: M.l, x2: W - M.r, y1: Y(o.ref.y), y2: Y(o.ref.y), stroke: C.ink2, "stroke-width": 1 }, svg);
      const t = s("text", { x: W - M.r, y: Y(o.ref.y) - 5, "text-anchor": "end" }, svg); t.textContent = o.ref.label;
    }
  });
}

/**
 * Scatter with log x. o = { pts:[[x,y,label]], xfmt, yfmt, now:{x, lo, hi, pred}, fit:{a,b,xMax}, height, label }
 */
export function scatterChart(host, o) {
  host.setAttribute("role", "img");
  if (o.label) host.setAttribute("aria-label", o.label);
  const H = o.height || 280, M = { t: 14, r: 46, b: 28, l: 4 };
  mount(host, (W) => {
    const xs = o.pts.map((p) => p[0]).concat(o.now ? [o.now.x] : []);
    const ys = o.pts.map((p) => p[1]).concat(o.now ? [o.now.lo, o.now.hi] : []);
    const lx0 = Math.log(Math.min(...xs) * 0.9), lx1 = Math.log(Math.max(...xs) * 1.1);
    const yt = niceTicks(Math.min(...ys, 0), Math.max(...ys, 0), 5);
    const X = (x) => M.l + ((Math.log(x) - lx0) / (lx1 - lx0)) * (W - M.l - M.r);
    const Y = (v) => M.t + (1 - (v - yt.lo) / (yt.hi - yt.lo)) * (H - M.t - M.b);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
    host.prepend(svg);
    yt.ticks.forEach((v) => {
      s("line", { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? C.line2 : C.line, "stroke-width": 1 }, svg);
      const t = s("text", { x: W - M.r + 8, y: Y(v) + 4 }, svg); t.textContent = o.yfmt(v);
    });
    [250, 500, 1000, 2000, 4000, 8000].forEach((x) => {
      if (Math.log(x) < lx0 || Math.log(x) > lx1) return;
      const t = s("text", { x: X(x), y: H - 8, "text-anchor": "middle" }, svg); t.textContent = o.xfmt(x);
      s("line", { x1: X(x), x2: X(x), y1: H - M.b, y2: H - M.b + 4, stroke: C.line2 }, svg);
    });
    if (o.fit) {
      const F = (x) => o.fit.a + o.fit.b * Math.log(x);
      const xa = Math.min(...o.pts.map((p) => p[0])), xb = o.fit.xMax;
      s("line", { x1: X(xa), y1: Y(F(xa)), x2: X(xb), y2: Y(F(xb)), stroke: C.ink2, "stroke-width": 1 }, svg);
      if (o.now && o.now.x > xb) s("line", { x1: X(xb), y1: Y(F(xb)), x2: X(o.now.x), y2: Y(F(o.now.x)), stroke: C.ink2, "stroke-width": 1, "stroke-dasharray": "2 3" }, svg);
    }
    o.pts.forEach((p) => s("circle", { cx: X(p[0]), cy: Y(p[1]), r: 2.6, fill: C.gold, "fill-opacity": 0.45 }, svg));
    if (o.now) {
      const x = X(o.now.x);
      s("line", { x1: x, x2: x, y1: M.t, y2: H - M.b, stroke: C.line2, "stroke-width": 1 }, svg);
      s("line", { x1: x, x2: x, y1: Y(o.now.lo), y2: Y(o.now.hi), stroke: C.gold, "stroke-width": 2, "stroke-linecap": "round" }, svg);
      s("circle", { cx: x, cy: Y(o.now.pred), r: 4.5, fill: C.gold, stroke: C.white, "stroke-width": 2 }, svg);
      const t = s("text", { x: x - 6, y: M.t + 8, "text-anchor": "end" }, svg); t.textContent = "today";
    }
    const tip = tipFor(host);
    const hit = s("rect", { x: 0, y: 0, width: W - M.r, height: H, fill: "transparent" }, svg);
    const ring = s("circle", { r: 4.5, fill: C.gold, stroke: C.white, "stroke-width": 2, opacity: 0 }, svg);
    hit.addEventListener("pointermove", (ev) => pick(ev));
    hit.addEventListener("pointerdown", (ev) => pick(ev));
    hit.addEventListener("pointerleave", () => { tip.classList.remove("on"); ring.setAttribute("opacity", 0); });
    function pick(ev) {
      const box = svg.getBoundingClientRect(), k = W / box.width;
      const px = (ev.clientX - box.left) * k, py = (ev.clientY - box.top) * k;
      let best = null, bd = 1e9;
      o.pts.forEach((p) => { const d = (X(p[0]) - px) ** 2 + (Y(p[1]) - py) ** 2; if (d < bd) { bd = d; best = p; } });
      if (!best || bd > 900) { tip.classList.remove("on"); ring.setAttribute("opacity", 0); return; }
      ring.setAttribute("cx", X(best[0])); ring.setAttribute("cy", Y(best[1])); ring.setAttribute("opacity", 1);
      tip.innerHTML = o.tipFmt(best); tip.classList.add("on");
      placeTip(host, tip, X(best[0]) / k, Y(best[1]) / k);
    }
  });
}

/** Static sparkline into an <svg class="spark"> element. */
export function sparkline(svg, vals) {
  const v = vals.filter((x) => x != null);
  if (v.length < 2) return;
  const W = 120, H = 34, p = 4;
  const mn = Math.min(...v), mx = Math.max(...v);
  const X = (i) => p + (i / (v.length - 1)) * (W - 2 * p);
  const Y = (x) => p + (1 - (x - mn) / (mx - mn || 1)) * (H - 2 * p);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("aria-hidden", "true");
  s("path", { d: v.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(""), fill: "none", stroke: C.gold, "stroke-width": 1.5, "stroke-linejoin": "round" }, svg);
  s("circle", { cx: X(v.length - 1), cy: Y(v[v.length - 1]), r: 2.6, fill: C.gold }, svg);
}

/* Full-width sparkline for a driver tile: line with end dot, or small bars; optional dashed reference. */
export function tileSpark(host, vals, o = {}) {
  const v = vals.filter((x) => x != null);
  if (v.length < 2) return;
  mount(host, (W) => {
    const H = o.height || 36, p = 3;
    const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }, host);
    let mn = Math.min(...v), mx = Math.max(...v);
    if (o.ref != null) { mn = Math.min(mn, o.ref); mx = Math.max(mx, o.ref); }
    if (o.bars) mn = Math.min(mn, 0);
    const Y = (x) => p + (1 - (x - mn) / (mx - mn || 1)) * (H - 2 * p);
    const refLine = () => { if (o.ref != null) s("line", { x1: 0, x2: W, y1: Y(o.ref), y2: Y(o.ref), stroke: C.line2, "stroke-width": 1, "stroke-dasharray": "3 3" }, svg); };
    if (o.bars) {
      const step = W / v.length, bw = Math.min(16, step * 0.6), y0 = Y(0);
      v.forEach((x, i) => {
        const cx = step * (i + 0.5), x0 = cx - bw / 2, top = Y(Math.max(x, 0)), r = Math.min(3, bw / 2, y0 - top);
        s("path", { d: `M${x0},${y0}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${y0}Z`, fill: C.gold }, svg);
      });
      refLine();
      return;
    }
    refLine();
    const X = (i) => p + (i / (v.length - 1)) * (W - 2 * p);
    s("path", { d: v.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(""), fill: "none", stroke: C.gold, "stroke-width": 1.5, "stroke-linejoin": "round" }, svg);
    s("circle", { cx: X(v.length - 1), cy: Y(v[v.length - 1]), r: 2.6, fill: C.gold }, svg);
  });
}
