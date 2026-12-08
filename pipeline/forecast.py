"""Daily probabilistic forecasts of the gold price, logged in data/forecasts.json and scored by the log score.

Every forecast is a full distribution for the log return from the origin close to the first close on or
after the target date (1 week, 1 month and 1 year ahead). Three forecasters run side by side:

- board:  the board's own model. Student-t with fatter tails at short horizons. Volatility blends Cboe gold
          implied volatility (GVZ) with an exponentially weighted average of realised volatility and reverts
          to a long-run 16% over longer horizons. Drift: 3-month Treasury bill plus a small tilt in the
          direction of the 12-month trend (time-series momentum, Moskowitz, Ooi and Pedersen 2012).
- market: what markets price. Normal, drift = T-bill carry (the futures forward), volatility = GVZ.
- rw:     a random walk. Normal, zero drift, volatility = realised volatility over the past year.

The parameters below were fixed from the literature on 8 December 2026, before the backtest was run,
and are not tuned on it. Scores are natural-log densities of the realised log return; higher is better.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import pathlib

import numpy as np
import pandas as pd
from scipy import stats

SIGMA_LR = 0.16      # long-run annualised volatility of gold since 2000
HALF_LIFE = 63       # trading days for a volatility shock to halve (about three months)
TILT = 0.20          # expected excess return in the direction of the 12-month trend, in Sharpe units
EWMA_LAMBDA = 0.94   # RiskMetrics decay for realised volatility
HORIZONS = {"1w": ("1 week", {"days": 7}), "1m": ("1 month", {"months": 1}), "1y": ("1 year", {"years": 1})}
QS = [0.05, 0.25, 0.5, 0.75, 0.95]
MODELS = ("board", "market", "rw")
BACKTEST_FROM = "2009-01-01"   # GVZ starts in June 2008; one year of warm-up for realised volatility


def inputs(gold: pd.Series, gvz: pd.Series, bill: pd.Series) -> pd.DataFrame:
    """Point-in-time inputs for every gold trading day; each row uses data up to that day only."""
    gold = gold.sort_index()
    lr = np.log(gold).diff()
    d = pd.DataFrame({"S": gold})
    d["ewma"] = np.sqrt((lr ** 2).ewm(alpha=1 - EWMA_LAMBDA, adjust=False).mean() * 252)
    d["rv"] = lr.rolling(252).std() * math.sqrt(252)
    d["gvz"] = gvz.sort_index().reindex(d.index, method="ffill", limit=5) / 100
    d["r"] = bill.sort_index().reindex(d.index, method="ffill", limit=10) / 100
    d["trend"] = np.sign(np.log(gold / gold.shift(252)) - d["r"])
    return d.dropna()


def params(d: pd.DataFrame, n) -> dict:
    """Parameters of the log-return distribution over n trading days for each forecaster.

    Returns {model: (location, scale, df)}; df is None for normal distributions.
    """
    n = np.asarray(n, dtype=float)
    tau = n / 252
    k = math.log(2) / HALF_LIFE
    w = (1 - np.exp(-k * n)) / (k * n)
    g, e, r, tr, rv = (d[c].to_numpy(dtype=float) for c in ("gvz", "ewma", "r", "trend", "rv"))
    short2 = 0.5 * g ** 2 + 0.5 * e ** 2
    s2 = SIGMA_LR ** 2 + (short2 - SIGMA_LR ** 2) * w
    nu = 4 + n / 5
    mu = r + TILT * SIGMA_LR * tr
    return {
        "board": ((mu - s2 / 2) * tau, np.sqrt(s2 * tau * (nu - 2) / nu), nu),
        "market": ((r - g ** 2 / 2) * tau, g * np.sqrt(tau), None),
        "rw": (np.zeros_like(rv * tau), rv * np.sqrt(tau), None),
    }


def _dist(p):
    m, s, nu = p
    return stats.norm(loc=m, scale=s) if nu is None else stats.t(df=nu, loc=m, scale=s)


def logscore(p, y):
    return _dist(p).logpdf(y)


def pit(p, y):
    return _dist(p).cdf(y)


def quantiles(p, S):
    """Price quantiles (QS) for an origin price S."""
    return [float(S * math.exp(float(np.asarray(_dist(p).ppf(q)).ravel()[0]))) for q in QS]


def nw_mean(x: np.ndarray, lags: int):
    """Mean and Newey-West standard error (Bartlett weights) for overlapping forecast errors."""
    x = np.asarray(x, dtype=float)
    n = len(x)
    u = x - x.mean()
    v = u @ u / n
    for L in range(1, min(lags, n - 1) + 1):
        v += 2 * (1 - L / (lags + 1)) * (u[L:] @ u[:-L]) / n
    return float(x.mean()), float(math.sqrt(max(v, 0) / n))


def _row(d: pd.DataFrame, o: pd.Timestamp) -> pd.DataFrame:
    return d.loc[[o]]


def _flat(p):
    m, s, nu = p
    out = [round(float(np.ravel(m)[0]), 6), round(float(np.ravel(s)[0]), 6)]
    if nu is not None:
        out.append(round(float(np.ravel(nu)[0]), 2))
    return out


def _unflat(a):
    return (a[0], a[1], a[2] if len(a) > 2 else None)


def target_date(o: pd.Timestamp, h: str) -> pd.Timestamp:
    return o + pd.DateOffset(**HORIZONS[h][1])


def bdays(o, T) -> int:
    return int(np.busday_count(pd.Timestamp(o).date(), pd.Timestamp(T).date()))


# ------------------------------------------------------------------ live log

def update_log(path: pathlib.Path, final: pd.Series, d: pd.DataFrame, record: bool) -> dict:
    """Resolve open forecasts against final closes and, if `record`, add today's forecasts.

    `final` holds only settled daily closes (bars dated before today in UTC), so a forecast is always
    made from a close that can no longer change and before anything about its target is known.
    """
    log = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"started": None, "records": []}
    recs = log["records"]
    last = final.index[-1]
    for rec in recs:
        if rec.get("y") is not None:
            continue
        T = pd.Timestamp(rec["T"])
        if T > last:
            continue
        i = final.index.searchsorted(T)
        y = float(final.iloc[i])
        lr = math.log(y / rec["S"])
        rec["y"], rec["yd"] = round(y, 2), final.index[i].strftime("%Y-%m-%d")
        rec["ls"] = {m: round(float(logscore(_unflat(rec["f"][m]), lr)), 4) for m in MODELS}
        rec["pit"] = {m: round(float(pit(_unflat(rec["f"][m]), lr)), 4) for m in MODELS}
    o = last
    have = {(x["o"], x["h"]) for x in recs}
    if record and o in d.index:
        made = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        for h in HORIZONS:
            if (o.strftime("%Y-%m-%d"), h) in have:
                continue
            T = target_date(o, h)
            n = bdays(o, T)
            P = params(_row(d, o), [n])
            S = float(d.at[o, "S"])
            recs.append({
                "o": o.strftime("%Y-%m-%d"), "made": made, "S": round(S, 2), "h": h, "T": T.strftime("%Y-%m-%d"), "n": n,
                "f": {m: _flat(P[m]) for m in MODELS},
                "q": {m: [round(v, 1) for v in quantiles(P[m], S)] for m in MODELS},
                "y": None, "yd": None, "ls": None, "pit": None,
            })
        log["started"] = log["started"] or o.strftime("%Y-%m-%d")
        recs.sort(key=lambda x: (x["o"], list(HORIZONS).index(x["h"])))
    if record:
        path.write_text(json.dumps(log, ensure_ascii=False, indent=1), encoding="utf-8")
    return log


def live_summary(log: dict) -> dict:
    out = {"started": log.get("started"), "n_made": len(log["records"]), "by_h": {}}
    for h in HORIZONS:
        done = [x for x in log["records"] if x["h"] == h and x.get("ls")]
        open_ = [x for x in log["records"] if x["h"] == h and not x.get("ls")]
        row = {"n": len(done), "open": len(open_), "next": min((x["T"] for x in open_), default=None)}
        if done:
            for m in MODELS:
                ls = np.array([x["ls"][m] for x in done])
                pits = np.array([x["pit"][m] for x in done])
                row[m] = {"ls": round(float(ls.mean()), 3), "cov90": round(float(np.mean(np.abs(pits - 0.5) <= 0.45)), 2)}
            for m in ("board", "market"):
                dif = np.array([x["ls"][m] - x["ls"]["rw"] for x in done])
                mean, se = nw_mean(dif, max(1, done[0]["n"] - 1))
                row[f"{m}_vs_rw"] = {"d": round(mean, 3), "lo": round(mean - 1.645 * se, 3), "hi": round(mean + 1.645 * se, 3)}
        out["by_h"][h] = row
    out["recent"] = [
        {k: x.get(k) for k in ("o", "S", "h", "T", "y", "yd")} | {"q": x["q"]["board"], "ls": x.get("ls")}
        for x in log["records"][-45:]
    ]
    return out


# ------------------------------------------------------------------ today's forecast and fan

def today(d: pd.DataFrame) -> dict:
    o = d.index[-1]
    S = float(d.at[o, "S"])
    by = {}
    for h, (label, _) in HORIZONS.items():
        T = target_date(o, h)
        n = bdays(o, T)
        P = params(_row(d, o), [n])
        by[h] = {"label": label, "T": T.strftime("%Y-%m-%d"), "n": n,
                 "q": {m: [round(v, 0) for v in quantiles(P[m], S)] for m in MODELS}}
    # fan: board quantiles for every fifth trading day up to the one-year target date
    n1y = by["1y"]["n"]
    ns = np.unique(np.r_[np.arange(5, n1y, 5), n1y])
    rows = d.loc[[o] * len(ns)]
    P = params(rows, ns)
    m, s, nu = P["board"]
    fan = {"t": [], "q": [[] for _ in QS]}
    for i, n in enumerate(ns):
        day = (np.busday_offset(o.date(), int(n), roll="forward")).astype(object)
        fan["t"].append(day.strftime("%Y-%m-%d"))
        for j, q in enumerate(QS):
            fan["q"][j].append(round(S * math.exp(float(stats.t.ppf(q, df=nu[i], loc=m[i], scale=s[i]))), 0))
    inp = d.loc[o]
    return {"o": o.strftime("%Y-%m-%d"), "S": round(S, 1), "by_h": by, "fan": fan,
            "inputs": {"gvz": round(100 * float(inp["gvz"]), 1), "ewma": round(100 * float(inp["ewma"]), 1),
                       "rv": round(100 * float(inp["rv"]), 1), "bill": round(100 * float(inp["r"]), 2),
                       "trend": int(inp["trend"])}}


# ------------------------------------------------------------------ backtest

def backtest(d: pd.DataFrame, final: pd.Series) -> dict:
    """Score all three forecasters on every trading day since 2009 whose target has passed."""
    out = {"from": None, "to": None, "by_h": {}}
    idx = final.index
    base = d[d.index >= BACKTEST_FROM]
    for h, (label, off) in HORIZONS.items():
        o = base.index
        T = pd.DatetimeIndex([x + pd.DateOffset(**off) for x in o])
        ok = T <= idx[-1]
        o, T = o[ok], T[ok]
        if len(o) < 50:
            continue
        j = idx.searchsorted(T)
        y = np.log(final.to_numpy()[j] / base.loc[o, "S"].to_numpy())
        n = np.busday_count(o.to_numpy().astype("datetime64[D]"), T.to_numpy().astype("datetime64[D]"))
        P = params(base.loc[o], n)
        ls = {m: logscore(P[m], y) for m in MODELS}
        pits = {m: pit(P[m], y) for m in MODELS}
        lags = int(np.median(n))
        row = {"n": int(len(o)), "lags": lags, "label": label}
        for m in MODELS:
            row[m] = {"ls": round(float(ls[m].mean()), 3),
                      "cov50": round(float(np.mean(np.abs(pits[m] - 0.5) <= 0.25)), 3),
                      "cov90": round(float(np.mean(np.abs(pits[m] - 0.5) <= 0.45)), 3)}
        for a, b in (("board", "rw"), ("market", "rw"), ("board", "market")):
            mean, se = nw_mean(ls[a] - ls[b], lags)
            row[f"{a}_vs_{b}"] = {"d": round(mean, 4), "lo": round(mean - 1.645 * se, 4), "hi": round(mean + 1.645 * se, 4)}
        cum = pd.DataFrame({"board": np.cumsum(ls["board"] - ls["rw"]), "market": np.cumsum(ls["market"] - ls["rw"])}, index=o)
        cm = cum.resample("ME").last().dropna()
        row["cum"] = {"t": [x.strftime("%Y-%m-%d") for x in cm.index],
                      "board": [round(float(v), 2) for v in cm["board"]], "market": [round(float(v), 2) for v in cm["market"]]}
        out["by_h"][h] = row
        out["from"] = out["from"] or o[0].strftime("%Y-%m-%d")
        out["to"] = o[-1].strftime("%Y-%m-%d")
    return out


def build(gold: pd.Series, gvz: pd.Series, bill: pd.Series, path: pathlib.Path, record: bool) -> dict:
    run_day = pd.Timestamp(dt.datetime.now(dt.timezone.utc).date())
    final = gold[gold.index < run_day].dropna()
    d = inputs(final, gvz, bill)
    log = update_log(path, final, d, record)
    return {
        "model": {"sigma_lr": SIGMA_LR, "half_life": HALF_LIFE, "tilt": TILT, "ewma": EWMA_LAMBDA, "fixed": "2026-12-08"},
        "today": today(d),
        "live": live_summary(log),
        "backtest": backtest(d, final),
    }
