#!/usr/bin/env python3
"""The Gold Board: data pipeline.

Fetches free public data streams, keeps every series in data/cache/ (so a failed
source falls back to its last good copy), computes the board's indicators and
writes data/board.json for the page.

    python pipeline/update.py            fetch, compute, write
    python pipeline/update.py --offline  rebuild from the cache only
    python pipeline/update.py --record   also add today's forecasts to data/forecasts.json (the
                                         scheduled GitHub run does this; local runs only display them)
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import io
import json
import math
import pathlib
import re
import sys
import time

import numpy as np
import pandas as pd
import requests

import forecast

ROOT = pathlib.Path(__file__).resolve().parents[1]
CACHE = ROOT / "data" / "cache"
STATIC = ROOT / "data" / "static"
OUT = ROOT / "data" / "board.json"
FORECAST_LOG = ROOT / "data" / "forecasts.json"
UA = {"User-Agent": "Mozilla/5.0 (compatible; gold-board/1.0)"}
STATUS: dict[str, dict] = {}
TODAY = pd.Timestamp(dt.date.today())

# --------------------------------------------------------------------------- fetch


def get(url: str, timeout: int = 60, tries: int = 3, json: dict | None = None) -> requests.Response:
    """GET (or POST with a JSON body) with retries and backoff."""
    err = ""
    for i in range(tries):
        try:
            if json is None:
                r = requests.get(url, headers=UA, timeout=timeout)
            else:
                r = requests.post(url, headers=UA, timeout=timeout, json=json)
            if r.status_code == 200:
                return r
            err = f"HTTP {r.status_code}"
        except requests.RequestException as e:  # timeouts, resets
            err = type(e).__name__
        time.sleep(4 * (i + 1))
    raise RuntimeError(err)


def load_cache(name: str) -> pd.DataFrame:
    f = CACHE / f"{name}.csv"
    if not f.exists():
        return pd.DataFrame()
    return pd.read_csv(f, index_col=0, parse_dates=True)


def save_cache(name: str, df: pd.DataFrame) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    df.sort_index().to_csv(CACHE / f"{name}.csv", float_format="%.6g")


def merge(old: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame:
    if old.empty:
        return new.sort_index()
    keep = old[~old.index.isin(new.index)]
    return pd.concat([keep, new]).sort_index()


def cached(name: str, fetch, offline: bool, full: bool = False) -> pd.DataFrame:
    """Return the series `name`, refreshed from `fetch(start)` unless offline.

    fetch gets the date from which new data is needed (None = full history).
    With full=True the fetched frame replaces the cache instead of extending it.
    """
    old = load_cache(name)
    if offline:
        STATUS[name] = {"ok": None, "note": "offline rebuild"}
        df = old
    else:
        start = None if (old.empty or full) else old.index[-1] - pd.Timedelta(days=60)
        try:
            new = fetch(start)
            if new.empty:
                raise RuntimeError("empty response")
            df = new.sort_index() if full else merge(old, new)
            save_cache(name, df)
            STATUS[name] = {"ok": True}
        except Exception as e:  # keep the board alive on the last good copy
            STATUS[name] = {"ok": False, "note": str(e)[:160]}
            df = old
        print(f"  {name}: {'ok' if STATUS[name]['ok'] else 'FAILED ' + STATUS[name]['note']} ({len(df)} rows)", flush=True)
    if not df.empty:
        STATUS[name]["last"] = df.index[-1].strftime("%Y-%m-%d")
    return df


def yahoo(symbol: str):
    def fetch(start):
        p1 = int(pd.Timestamp(start or "2000-01-01").timestamp())
        p2 = int((TODAY + pd.Timedelta(days=2)).timestamp())
        last_err = None
        for host in ("query1", "query2"):
            url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(symbol)}"
                   f"?period1={p1}&period2={p2}&interval=1d")
            try:
                j = get(url).json()["chart"]["result"][0]
                off = j["meta"].get("gmtoffset", 0)
                ts = j["timestamp"]
                close = j["indicators"]["quote"][0]["close"]
                # bars sit at local midnight (futures, FX) or the open (stocks); the live bar of a
                # CME evening session belongs to the next trade date, hence the 6-hour shift
                idx = [pd.Timestamp(dt.datetime.fromtimestamp(t + off + 6 * 3600, dt.timezone.utc).date()) for t in ts]
                s = pd.Series(close, index=idx, dtype="float64").dropna()
                s = s[s > 0]
                s = s[~s.index.duplicated(keep="last")]
                return s.to_frame("v")
            except Exception as e:
                last_err = e
        raise RuntimeError(f"yahoo {symbol}: {last_err}")
    return fetch


# Rates, dollar, uncertainty and CPI come from the primary publishers. FRED republishes the same
# series but resets connections from GitHub's runners, so the scheduled update cannot use it.
def _frame(idx, vals) -> pd.DataFrame:
    df = pd.DataFrame({"v": pd.to_numeric(pd.Series(list(vals)), errors="coerce").values}, index=pd.DatetimeIndex(idx))
    df = df.dropna().sort_index()
    return df[~df.index.duplicated(keep="last")]


def treasury(curve: str, col: str, first_year: int):
    """One maturity from the daily Treasury par yield curve ('nominal') or real yield curve ('real')."""
    typ = {"nominal": "daily_treasury_yield_curve", "real": "daily_treasury_real_yield_curve"}[curve]

    def fetch(start):
        frames = []
        for y in range(first_year if start is None else start.year, TODAY.year + 1):
            url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
                   f"daily-treasury-rates.csv/{y}/all?type={typ}&field_tdr_date_value={y}&page&_format=csv")
            df = pd.read_csv(io.StringIO(get(url).text))
            cols = {c.strip().upper(): c for c in df.columns}
            frames.append(_frame(pd.to_datetime(df[cols["DATE"]], format="%m/%d/%Y"), df[cols[col]]))
        return pd.concat(frames).sort_index()
    return fetch


def nyfed_effr(start):
    """Effective federal funds rate, New York Fed (published there since March 2016)."""
    s = max(start or pd.Timestamp("2016-03-01"), pd.Timestamp("2016-03-01"))
    j = get("https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json"
            f"?startDate={s:%Y-%m-%d}&endDate={TODAY:%Y-%m-%d}").json()
    rows = j.get("refRates", [])
    return _frame(pd.to_datetime([x["effectiveDate"] for x in rows]), [x["percentRate"] for x in rows])


def fed_broad_dollar(start):
    """Nominal broad dollar index, Federal Reserve H.10 (the series FRED calls DTWEXBGS)."""
    s = start or pd.Timestamp("2006-01-01")
    url = ("https://www.federalreserve.gov/datadownload/Output.aspx?rel=H10&series=122e3bcb627e8e53f1bf72a1a09cfb81"
           f"&lastobs=&from={s:%m/%d/%Y}&to={TODAY:%m/%d/%Y}&filetype=csv&label=include&layout=seriescolumn")
    df = pd.read_csv(io.StringIO(get(url, timeout=120).text), skiprows=5)
    return _frame(pd.to_datetime(df["Time Period"]), df["JRXWTFB_N.B"])


def epu_daily(_start):
    """Daily US economic policy uncertainty index, Baker, Bloom and Davis."""
    df = pd.read_csv(io.StringIO(get("https://www.policyuncertainty.com/media/All_Daily_Policy_Data.csv", timeout=90).text))
    df = df[df["year"] >= 2000]
    return _frame(pd.to_datetime(df[["year", "month", "day"]]), df["daily_policy_index"])


def bls_cpi(start):
    """CPI-U all items, seasonally adjusted (BLS CUSR0000SA0, FRED's CPIAUCSL). Keyless API: ten years per call."""
    rows = []
    y0 = 1959 if start is None else start.year
    for a in range(y0, TODAY.year + 1, 10):
        j = get("https://api.bls.gov/publicAPI/v1/timeseries/data/",
                json={"seriesid": ["CUSR0000SA0"], "startyear": str(a), "endyear": str(min(a + 9, TODAY.year))}).json()
        if j.get("status") != "REQUEST_SUCCEEDED":
            raise RuntimeError(f"BLS: {j.get('status')} {j.get('message')}")
        rows += [(f"{d['year']}-{d['period'][1:]}-01", d["value"]) for d in j["Results"]["series"][0]["data"]
                 if d["period"].startswith("M") and d["period"] != "M13"]
    return _frame(pd.to_datetime([x[0] for x in rows]), [x[1] for x in rows])


def gpr_daily(_start):
    r = get("https://www.matteoiacoviello.com/gpr_files/data_gpr_daily_recent.xls", timeout=90)
    df = pd.read_excel(io.BytesIO(r.content))
    df.index = pd.to_datetime(df["date"])
    return df[["GPRD"]].rename(columns={"GPRD": "v"}).dropna()


def cftc(start):
    since = (start or pd.Timestamp("2006-01-01")).strftime("%Y-%m-%dT00:00:00")
    url = ("https://publicreporting.cftc.gov/resource/72hh-3qpy.json?"
           "$select=report_date_as_yyyy_mm_dd,open_interest_all,m_money_positions_long_all,m_money_positions_short_all"
           f"&$where=cftc_contract_market_code='088691' AND report_date_as_yyyy_mm_dd>='{since}'"
           "&$order=report_date_as_yyyy_mm_dd&$limit=5000")
    rows = get(url).json()
    df = pd.DataFrame(rows)
    df.index = pd.to_datetime(df.pop("report_date_as_yyyy_mm_dd"))
    df = df.astype(float)
    df.columns = ["oi", "mm_long", "mm_short"]
    return df


WB_URLS = [
    "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx",
]


def worldbank(_start):
    urls = list(WB_URLS)
    try:  # the document id changes once a year; find the current link
        page = get("https://www.worldbank.org/en/research/commodity-markets", timeout=60).text
        urls = re.findall(r'https://[^"\']*CMO-Historical-Data-Monthly\.xlsx', page)[:1] + urls
    except Exception:
        pass
    last = None
    for u in urls:
        try:
            x = pd.read_excel(io.BytesIO(get(u, timeout=120).content), sheet_name="Monthly Prices", header=None)
            names = x.iloc[4].tolist()
            cols = {"Gold": "gold", "Silver": "silver", "Platinum": "platinum"}
            out = pd.DataFrame({v: pd.to_numeric(x.iloc[6:, names.index(k)], errors="coerce") for k, v in cols.items()})
            out.index = pd.to_datetime(x.iloc[6:, 0].astype(str).str.replace("M", "-") + "-01", errors="coerce")
            return out[out.index.notna()].dropna(how="all")
        except Exception as e:
            last = e
    raise RuntimeError(f"world bank: {last}")


# --------------------------------------------------------------------------- helpers


# --------------------------------------------------------------------------- snapshots for projections
# Read fresh on every run; no history is kept. A failure drops that projection and shows in the status.

def yahoo_last(symbol: str, max_age_days: int = 7):
    """Latest daily close of a Yahoo symbol as (value, ISO date), or None if missing or stale."""
    try:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(symbol)}?interval=1d&range=10d"
        j = get(url, timeout=30, tries=2).json()["chart"]["result"][0]
        pairs = [(t, c) for t, c in zip(j["timestamp"], j["indicators"]["quote"][0]["close"]) if c]
        t, c = pairs[-1]
        day = dt.datetime.fromtimestamp(t + 6 * 3600, dt.timezone.utc).date()
        if (TODAY.date() - day).days > max_age_days:
            return None
        return float(c), day.isoformat()
    except Exception:
        return None


def gc_curve() -> list[dict]:
    """COMEX gold futures for the even contract months of the next two years (CME data via Yahoo)."""
    codes = {2: "G", 4: "J", 6: "M", 8: "Q", 10: "V", 12: "Z"}
    out = []
    for k in range(26):
        m = TODAY + pd.DateOffset(months=k)
        if m.month not in codes:
            continue
        expiry = pd.Timestamp(m.year, m.month, 1) + pd.offsets.BMonthEnd(0) - pd.offsets.BDay(2)  # third-last business day
        if expiry <= TODAY + pd.Timedelta(days=35):  # the delivery-month contract trades thinly; GC=F has rolled past it
            continue
        sym = f"GC{codes[m.month]}{m.year % 100:02d}.CMX"
        last = yahoo_last(sym)
        if last:
            out.append({"sym": sym, "t": expiry.strftime("%Y-%m-%d"), "usd": round(last[0], 1), "asof": last[1]})
    newest = max((x["asof"] for x in out), default=None)
    # drop stale quotes: a contract without trades for days would bend the curve
    return [x for x in out if (pd.Timestamp(newest) - pd.Timestamp(x["asof"])).days <= 3]


TSY_MAT = {"1 MO": 1 / 12, "1.5 MONTH": 1.5 / 12, "2 MO": 2 / 12, "3 MO": 0.25, "4 MO": 4 / 12, "6 MO": 0.5, "1 YR": 1,
           "2 YR": 2, "3 YR": 3, "5 YR": 5, "7 YR": 7, "10 YR": 10, "20 YR": 20, "30 YR": 30}


def treasury_curve_latest(curve: str) -> dict | None:
    """Latest daily Treasury par curve (nominal or real) as maturities in years and yields in %."""
    typ = {"nominal": "daily_treasury_yield_curve", "real": "daily_treasury_real_yield_curve"}[curve]
    for y in (TODAY.year, TODAY.year - 1):
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
               f"daily-treasury-rates.csv/{y}/all?type={typ}&field_tdr_date_value={y}&page&_format=csv")
        df = pd.read_csv(io.StringIO(get(url).text))
        if df.empty:
            continue
        df.columns = [c.strip().upper() for c in df.columns]
        df["DATE"] = pd.to_datetime(df["DATE"], format="%m/%d/%Y")
        row = df.sort_values("DATE").iloc[-1]
        pts = sorted((TSY_MAT[c], float(row[c])) for c in df.columns if c in TSY_MAT and pd.notna(row[c]))
        return {"date": row["DATE"].strftime("%Y-%m-%d"), "m": [p[0] for p in pts], "y": [p[1] for p in pts]}
    return None


def fwd(c: dict, t: float, m: float) -> float:
    """Forward m-year yield starting in t years, treating par yields as zero rates (small error at these levels)."""
    Y = lambda x: float(np.interp(x, c["m"], c["y"]))  # noqa: E731
    return ((t + m) * Y(t + m) - t * Y(t)) / m


def fomc_sep() -> dict | None:
    """Latest FOMC Summary of Economic Projections: fed funds median, central tendency and range by year."""
    page = get("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm").text
    ds = sorted(set(re.findall(r"fomcprojtabl(\d{8})\.htm", page)))
    if not ds:
        return None
    d = ds[-1]
    url = f"https://www.federalreserve.gov/monetarypolicy/fomcprojtabl{d}.htm"
    resp = get(url)
    resp.encoding = "utf-8"
    t = resp.text
    tab = t[t.find("<table"): t.find("</table>")]
    rows = [[html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", rw, re.S)]
            for rw in re.findall(r"<tr[^>]*>(.*?)</tr>", tab, re.S)]
    years = next(rw for rw in rows if rw and rw[0][:2] == "20")
    k = years.index(years[0], 1) if years.count(years[0]) > 1 else len(years)  # median, central tendency, range blocks
    years = years[:k]
    ff = next(rw for rw in rows if rw and rw[0].startswith("Federal funds rate"))

    def rng(x):
        p = [float(v) for v in re.split(r"[\u2013\u2014-]", x) if v.strip()]
        return [p[0], p[-1]] if p else None

    out = []
    for i, yr in enumerate(years):
        med = ff[1 + i]
        if not med:
            continue
        out.append({"year": yr, "med": float(med), "ct": rng(ff[1 + k + i]), "range": rng(ff[1 + 2 * k + i])})
    return {"date": f"{d[:4]}-{d[4:6]}-{d[6:]}", "url": url, "ffr": out}


BANKS = (r"(Goldman|UBS|J\.?\s?P\.?\s?Morgan|JPMorgan|Morgan Stanley|BofA|Bank of America|Citi(?:group)?|HSBC|Deutsche|"
         r"Commerzbank|Soci[e\u00e9]t[e\u00e9] G[e\u00e9]n[e\u00e9]rale|SocGen|Macquarie|Standard Chartered|ANZ|Wells Fargo|CIBC|BNP|"
         r"Barclays|ING|Julius Baer|Saxo|Reuters poll|World Gold Council|WGC|LBMA|Heraeus|Metals Focus)")


def news_feed() -> list[dict]:
    """Recent headlines about gold price forecasts (Google News search feed), tagged with bank and dollar figures."""
    x = get("https://news.google.com/rss/search?q=gold+price+(forecast+OR+target)+when:21d&hl=en-US&gl=US&ceid=US:en",
            timeout=30, tries=2).text
    items = []
    for it in re.findall(r"<item>(.*?)</item>", x, re.S):
        g = lambda tag: (re.search(rf"<{tag}[^>]*>(.*?)</{tag}>", it, re.S) or [None, ""])[1]  # noqa: E731
        src = html.unescape(g("source")).strip()
        title = html.unescape(g("title")).strip()
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        try:
            day = pd.to_datetime(g("pubDate")).strftime("%Y-%m-%d")
        except Exception:
            continue
        if not re.search(r"\bgold\b", title, re.I):
            continue
        bank = re.search(rf"\b{BANKS}\b", title)
        usd_ = [int(a.replace(",", "")) for a in re.findall(r"\$\s?(\d{1,2},?\d{3})(?!\d)", title)]
        usd_ = [a for a in usd_ if 1500 <= a <= 20000]
        horizon = re.search(r"\b20(2[6-9]|3\d)\b|year-end|end of|next year|\bby\b|target|forecast", title, re.I)
        if not (usd_ and (bank or horizon)):
            continue
        items.append({"title": title, "src": src, "url": html.unescape(g("link")).strip(), "date": day,
                      "bank": bank.group(1) if bank else None, "usd": usd_[:3]})
    items.sort(key=lambda z: z["date"], reverse=True)
    seen, out = set(), []
    for z in items:
        key = z["title"].lower()[:60]
        if key not in seen:
            seen.add(key)
            out.append(z)
    return out[:20]


def s_of(df: pd.DataFrame, col: str = "v") -> pd.Series:
    return df[col].dropna() if not df.empty else pd.Series(dtype=float)


def asof(s: pd.Series, when: pd.Timestamp) -> float:
    s = s[s.index <= when]
    return float(s.iloc[-1]) if len(s) else float("nan")


def r(x, n=2):
    return None if x is None or (isinstance(x, float) and not math.isfinite(x)) else round(float(x), n)


def dates(idx) -> list[str]:
    return [d.strftime("%Y-%m-%d") for d in idx]


def months(idx) -> list[str]:
    return [d.strftime("%Y-%m") for d in idx]


def pctile(s: pd.Series, x: float) -> float:
    return float((s < x).mean()) if len(s) else float("nan")


def since_text(s: pd.Series, high: bool) -> str:
    """'highest since Mar 2008' style context for the last value."""
    last, prior = s.iloc[-1], s.iloc[:-1]
    hit = prior[prior >= last] if high else prior[prior <= last]
    if hit.empty:
        return f"{'highest' if high else 'lowest'} since the series began ({s.index[0].year})"
    d = hit.index[-1]
    if (s.index[-1] - d).days < 120:
        return ""
    return f"{'highest' if high else 'lowest'} since {d.strftime('%b %Y')}"


def ols_nw(y: np.ndarray, x: np.ndarray, lags: int = 4):
    """OLS slope with Newey-West (Bartlett) standard error, small-sample scaled."""
    n = len(y)
    X = np.column_stack([np.ones(n), x])
    b, *_ = np.linalg.lstsq(X, y, rcond=None)
    e = y - X @ b
    xinv = np.linalg.inv(X.T @ X)
    Xe = X * e[:, None]
    S = Xe.T @ Xe
    for l in range(1, lags + 1):
        w = 1 - l / (lags + 1)
        G = Xe[l:].T @ Xe[:-l]
        S += w * (G + G.T)
    V = xinv @ S @ xinv * n / (n - 2)
    return float(b[1]), float(math.sqrt(V[1, 1])), n


T90 = 1.66  # two-sided 90% critical value for ~100 df; conservative vs 1.645


def bootstrap_mean_ci(x: np.ndarray, B: int = 10000, seed: int = 7):
    rng = np.random.default_rng(seed)
    means = rng.choice(x, size=(B, len(x)), replace=True).mean(axis=1)
    return float(np.percentile(means, 5)), float(np.percentile(means, 95))


def usd(x, d=0):
    return f"${x:,.{d}f}"


def eur(x, d=0):
    return f"€{x:,.{d}f}"


def fmt_date(ts: pd.Timestamp) -> str:
    return f"{ts.day} {ts.strftime('%b %Y')}"


def mixed_series(g: pd.Series, ge: pd.Series) -> dict:
    """Weekly closes before the last three years, daily closes after: enough for every range."""
    cut = g.index[-1] - pd.DateOffset(years=3)
    old = g[g.index < cut].resample("W-FRI").last().dropna()
    old.index = [g[g.index <= d].index[-1] for d in old.index]
    s = pd.concat([old, g[g.index >= cut]])
    s = s[~s.index.duplicated(keep="last")]
    e = ge.reindex(s.index)
    return {"t": dates(s.index), "usd": [r(v, 1) for v in s.values], "eur": [r(v, 1) for v in e.values]}


def episodes(month_labels: list[str], gap: int = 24) -> list[str]:
    """Runs of months separated by more than `gap` months, labelled by their years."""
    ps = sorted(pd.Period(m, "M") for m in month_labels)
    runs: list[list] = []
    for q in ps:
        if runs and q.ordinal - runs[-1][-1].ordinal <= gap:
            runs[-1].append(q)
        else:
            runs.append([q])
    return [str(r[0].year) if r[0].year == r[-1].year else f"{r[0].year}-{str(r[-1].year)[-2:]}" for r in runs]


# --------------------------------------------------------------------------- build


def build(offline: bool, record: bool = False) -> dict:
    prev = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    # Yahoo series are refetched whole on every run (one call each): an earlier date shift left
    # misdated rows in the cache, and a full refetch also picks up Yahoo's own revisions.
    gold = s_of(cached("gold_gc", yahoo("GC=F"), offline, full=True))
    silver = s_of(cached("silver_si", yahoo("SI=F"), offline, full=True))
    plat = s_of(cached("platinum_pl", yahoo("PL=F"), offline, full=True))
    eurusd = s_of(cached("eurusd", yahoo("EURUSD=X"), offline, full=True))
    spx = s_of(cached("spx", yahoo("^GSPC"), offline, full=True))
    real10 = s_of(cached("ust_real10", treasury("real", "10 YR", 2003), offline))
    nom10 = s_of(cached("ust_nom10", treasury("nominal", "10 YR", 2003), offline))
    be10 = (nom10 - real10).dropna()  # 10-year breakeven, as FRED's T10YIE defines it
    y2 = s_of(cached("ust_nom2", treasury("nominal", "2 YR", 2000), offline))
    ff = s_of(cached("nyfed_effr", nyfed_effr, offline))
    dollar = s_of(cached("fed_broad_dollar", fed_broad_dollar, offline))
    vix = s_of(cached("vix", yahoo("^VIX"), offline, full=True))
    epu = s_of(cached("epu_daily", epu_daily, offline, full=True))
    cpi = s_of(cached("bls_cpi", bls_cpi, offline))
    gvz = s_of(cached("gvz", yahoo("^GVZ"), offline, full=True))
    bill = s_of(cached("ust_3m", treasury("nominal", "3 MO", 2008), offline))
    gpr = s_of(cached("gpr_daily", gpr_daily, offline, full=True))
    cot = cached("cftc_gold", cftc, offline)
    wb = cached("worldbank_monthly", worldbank, offline, full=True)
    cb = json.loads((STATIC / "central_banks.json").read_text(encoding="utf-8"))

    if gold.empty:
        raise SystemExit("no gold price data at all; refusing to write an empty board")

    out: dict = {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}

    # ---------------------------------------------------------------- price
    last_d = gold.index[-1]
    fx = eurusd.reindex(gold.index.union(eurusd.index)).ffill().reindex(gold.index)
    gold_eur = (gold / fx).dropna()

    def price_block(s: pd.Series):
        last = float(s.iloc[-1])
        ref = {
            "d1": float(s.iloc[-2]),
            "w1": asof(s, s.index[-1] - pd.Timedelta(days=7)),
            "m1": asof(s, s.index[-1] - pd.DateOffset(months=1)),
            "ytd": asof(s, pd.Timestamp(year=s.index[-1].year, month=1, day=1) - pd.Timedelta(days=1)),
            "y1": asof(s, s.index[-1] - pd.DateOffset(years=1)),
            "y5": asof(s, s.index[-1] - pd.DateOffset(years=5)),
        }
        ath_d = s.idxmax()
        return {
            "last": r(last, 1), "date": s.index[-1].strftime("%Y-%m-%d"),
            "chg": {k: r(100 * (last / v - 1), 1) for k, v in ref.items()},
            "ath": r(s.max(), 1), "ath_date": ath_d.strftime("%Y-%m-%d"),
            "dd": r(100 * (last / s.max() - 1), 1),
        }

    p_usd, p_eur = price_block(gold), price_block(gold_eur)
    out["price"] = {
        "usd": p_usd, "eur": p_eur,
        "source": "COMEX front-month gold futures, daily close (Yahoo Finance); EUR via EURUSD",
        "series": mixed_series(gold, gold_eur),
    }

    # ---------------------------------------------------------------- real price & valuation
    wb_gold = s_of(wb, "gold") if not wb.empty else pd.Series(dtype=float)
    gm = gold.resample("MS").mean()
    nominal_m = pd.concat([wb_gold, gm[gm.index > (wb_gold.index[-1] if len(wb_gold) else pd.Timestamp("1900-01-01"))]])
    cpi_m = cpi.copy()
    cpi_m.index = cpi_m.index.to_period("M").to_timestamp()
    cpi_x = cpi_m.reindex(nominal_m.index.union(cpi_m.index)).ffill().reindex(nominal_m.index)
    real_m = (nominal_m * float(cpi_m.iloc[-1]) / cpi_x).dropna()
    # the current month uses today's close, not the month-to-date mean
    real_now = float(gold.iloc[-1])
    cur_m = last_d.to_period("M").to_timestamp()
    if len(real_m) and real_m.index[-1] == cur_m:
        real_m.iloc[-1] = real_now
        nominal_m.loc[cur_m] = real_now
    lr = real_m["1975-01":]
    lr_mean, lr_med = float(lr.mean()), float(lr.median())
    ratio = real_now / lr_mean

    pts, xs, ys = [], [], []
    vals, idx = lr.values, lr.index
    for i in range(len(vals) - 120):
        g = (vals[i + 120] / vals[i]) ** 0.1 - 1
        pts.append([round(vals[i]), round(100 * g, 2), idx[i].strftime("%Y-%m")])
        xs.append(math.log(vals[i]))
        ys.append(100 * g)
    xs, ys = np.array(xs), np.array(ys)
    A = np.column_stack([np.ones(len(xs)), xs])
    (a, b), *_ = np.linalg.lstsq(A, ys, rcond=None)
    resid = ys - A @ np.array([a, b])
    pred = a + b * math.log(real_now)
    hi_val = [p for p in pts if p[0] >= 1.5 * lr_mean]
    out["valuation"] = {
        "real": {"t": months(real_m.index), "real": [r(v, 0) for v in real_m.values],
                 "nominal": [r(v, 0) for v in nominal_m.reindex(real_m.index).values]},
        "cpi_month": cpi_m.index[-1].strftime("%Y-%m"),
        "wb_last": wb_gold.index[-1].strftime("%Y-%m") if len(wb_gold) else None,
        "since": "1975-01", "mean": r(lr_mean, 0), "median": r(lr_med, 0), "now": r(real_now, 0),
        "ratio": r(ratio, 2), "pct": r(pctile(lr, real_now), 3),
        "scatter": pts,
        "fit": {"a": r(a, 4), "b": r(b, 4), "pred": r(pred, 1),
                "lo": r(pred + np.percentile(resid, 10), 1), "hi": r(pred + np.percentile(resid, 90), 1),
                "corr": r(np.corrcoef(xs, ys)[0, 1], 2), "n": len(xs), "indep": r(len(xs) / 120, 1),
                "x_max": r(math.exp(xs.max()), 0), "extrapolated": bool(real_now > math.exp(xs.max()))},
        "rich": {"n": len(hi_val), "neg": sum(1 for p in hi_val if p[1] < 0),
                 "episodes": episodes([p[2] for p in hi_val]) if hi_val else [],
                 "mean": r(np.mean([p[1] for p in hi_val]), 1) if hi_val else None,
                 "max": r(max(p[1] for p in hi_val), 1) if hi_val else None},
    }

    # long-run real return, Barro-Misra style (Dec-to-Dec, real)
    dec = real_m[real_m.index.month == 12]["1974-12":]
    ann = 100 * dec.pct_change().dropna()
    n_ann = len(ann)
    se = ann.std(ddof=1) / math.sqrt(n_ann)
    out["valuation"]["real_return"] = {
        "since": int(ann.index[0].year), "to": int(ann.index[-1].year), "n": n_ann,
        "mean": r(ann.mean(), 1), "lo": r(ann.mean() - 1.68 * se, 1), "hi": r(ann.mean() + 1.68 * se, 1),
        "sd": r(ann.std(ddof=1), 1),
        "geo": r(100 * ((dec.iloc[-1] / dec.iloc[0]) ** (1 / n_ann) - 1), 1),
    }

    # ---------------------------------------------------------------- drivers
    drivers = []

    def hist(s: pd.Series, years=5, nd=2):
        h = s[s.index >= s.index[-1] - pd.DateOffset(years=years)]
        w = h.resample("W-FRI").last().dropna()
        if len(w) and w.index[-1] < h.index[-1]:
            w = pd.concat([w, h.iloc[-1:]])
        w.index = w.index.where(w.index <= h.index[-1], h.index[-1])
        return {"t": dates(w.index), "v": [r(v, nd) for v in w.values]}

    def spark(s: pd.Series, nd=2):
        h = s[s.index >= s.index[-1] - pd.DateOffset(years=1)]
        step = max(1, len(h) // 120)
        return [r(v, nd) for v in h.values[::step]] + ([r(h.values[-1], nd)] if (len(h) - 1) % step else [])

    def add(**k):
        drivers.append(k)

    # 1 real yields
    if len(real10):
        last = real10.iloc[-1]
        d3 = last - asof(real10, real10.index[-1] - pd.DateOffset(months=3))
        sig = -1 if d3 > 0.25 else (1 if d3 < -0.25 else 0)
        ctx = since_text(real10, high=d3 >= 0)
        add(id="real10", group="Opportunity cost", horizon="near", name="10-year real yield",
            value=f"{last:.2f}%", date=real10.index[-1].strftime("%Y-%m-%d"),
            change=f"{d3:+.2f} pp in 3 months", signal=sig,
            reading=(f"Real yields at {last:.2f}%{', ' + ctx if ctx else ''}. Gold pays no coupon, so a higher real yield raises the cost of holding it."),
            rule="Headwind if the 10-year TIPS yield rose more than 0.25 pp over three months; tailwind if it fell more than 0.25 pp.",
            phrase={1: f"falling real yields ({last:.2f}%)", -1: f"rising real yields ({last:.2f}%{', ' + ctx if ctx else ''})", 0: f"real yields ({last:.2f}%)"}[sig],
            refs=["barsky1988", "erb2013", "jermann2025", "chicagofed2021"], unit="%",
            spark=spark(real10), hist=hist(real10), source="US Treasury, daily real yield curve (10 years)")

    # 2 dollar
    if len(dollar):
        last = dollar.iloc[-1]
        c3 = 100 * (last / asof(dollar, dollar.index[-1] - pd.DateOffset(months=3)) - 1)
        sig = -1 if c3 > 2 else (1 if c3 < -2 else 0)
        add(id="dollar", group="Currency", horizon="near", name="Broad US dollar index",
            value=f"{last:.1f}", date=dollar.index[-1].strftime("%Y-%m-%d"),
            change=f"{c3:+.1f}% in 3 months", signal=sig,
            reading="Gold is priced in dollars; a stronger dollar makes it dearer for everyone else and has tended to push the dollar price down.",
            rule="Headwind if the trade-weighted dollar rose more than 2% over three months; tailwind if it fell more than 2%.",
            phrase={1: "a weaker dollar", -1: "a firmer dollar", 0: "the dollar"}[sig],
            refs=["capie2005"], unit="index", spark=spark(dollar), hist=hist(dollar), source="Federal Reserve H.10, nominal broad dollar index")

    # 3 policy path (2-year yield)
    if len(y2):
        last = y2.iloc[-1]
        d3 = last - asof(y2, y2.index[-1] - pd.DateOffset(months=3))
        sig = -1 if d3 > 0.25 else (1 if d3 < -0.25 else 0)
        add(id="y2", group="Opportunity cost", horizon="near", name="2-year Treasury yield",
            value=f"{last:.2f}%", date=y2.index[-1].strftime("%Y-%m-%d"),
            change=f"{d3:+.2f} pp in 3 months", signal=sig,
            reading="The two-year yield prices the Fed's next moves. Expected hikes lift the cost of carry for gold.",
            rule="Headwind if the 2-year yield rose more than 0.25 pp over three months; tailwind if it fell more than 0.25 pp.",
            phrase={1: "markets pricing rate cuts", -1: "markets pricing tighter Fed policy", 0: "the Fed path"}[sig],
            refs=["barsky1988", "jermann2025"], unit="%", spark=spark(y2), hist=hist(y2), source="US Treasury, daily par yield curve (2 years)")

    # 4 inflation expectations
    if len(be10):
        last = be10.iloc[-1]
        d3 = last - asof(be10, be10.index[-1] - pd.DateOffset(months=3))
        sig = 1 if d3 > 0.15 else (-1 if d3 < -0.15 else 0)
        add(id="be10", group="Inflation", horizon="near", name="10-year breakeven inflation",
            value=f"{last:.2f}%", date=be10.index[-1].strftime("%Y-%m-%d"),
            change=f"{d3:+.2f} pp in 3 months", signal=sig,
            reading="Rising inflation expectations drove gold in the 1970s; since then the real yield has mattered more, and gold hedges inflation only over very long horizons.",
            rule="Tailwind if the 10-year breakeven rose more than 0.15 pp over three months; headwind if it fell more than 0.15 pp.",
            phrase={1: "rising inflation expectations", -1: "falling inflation expectations", 0: "inflation expectations"}[sig],
            refs=["chicagofed2021", "erb2013", "jastram1977"], unit="%", spark=spark(be10), hist=hist(be10), source="US Treasury: 10-year nominal minus 10-year real yield")

    # 5 market stress
    if len(vix):
        last = vix.iloc[-1]
        sig = 1 if last > 25 else 0
        add(id="vix", group="Risk & uncertainty", horizon="near", name="Equity volatility (VIX)",
            value=f"{last:.1f}", date=vix.index[-1].strftime("%Y-%m-%d"),
            change=f"5-year percentile {100 * pctile(vix[vix.index >= vix.index[-1] - pd.DateOffset(years=5)], last):.0f}", signal=sig,
            reading="In stock-market stress gold has acted as a short-lived safe haven; calm markets offer no such bid.",
            rule="Tailwind if the VIX is above 25 (stress); otherwise neutral.",
            phrase={1: "equity-market stress", 0: "calm equity markets"}[sig],
            refs=["baur2010a", "baur2010b"], unit="index", spark=spark(vix, 1), hist=hist(vix, nd=1), source="Cboe VIX via Yahoo Finance")

    # 6 geopolitical risk
    if len(gpr):
        m30 = gpr.rolling(30, min_periods=20).mean().dropna()
        base = gpr[gpr.index >= gpr.index[-1] - pd.DateOffset(years=3)].median()
        rel = m30.iloc[-1] / base
        sig = 1 if rel > 1.25 else (-1 if rel < 0.8 else 0)
        add(id="gpr", group="Risk & uncertainty", horizon="near", name="Geopolitical risk index",
            value=f"{m30.iloc[-1]:.0f}", date=gpr.index[-1].strftime("%Y-%m-%d"),
            change=f"30-day mean, {100 * (rel - 1):+.0f}% vs 3-year median", signal=sig,
            reading="Newspaper-based index of wars, terror and threats. Gold reacts to threats more than to realised events.",
            rule="Tailwind if the 30-day mean is more than 25% above its 3-year median; headwind if more than 20% below.",
            phrase={1: "elevated geopolitical risk", -1: "fading geopolitical risk", 0: "geopolitical risk"}[sig],
            refs=["caldara2022", "baur2020"], unit="index", spark=spark(m30, 0), hist=hist(m30, nd=0),
            source="Caldara & Iacoviello GPR (daily)")

    # 7 policy uncertainty
    if len(epu):
        m30 = epu.rolling(30, min_periods=20).mean().dropna()
        base = epu[epu.index >= epu.index[-1] - pd.DateOffset(years=3)].median()
        rel = m30.iloc[-1] / base
        sig = 1 if rel > 1.25 else (-1 if rel < 0.8 else 0)
        add(id="epu", group="Risk & uncertainty", horizon="near", name="US economic policy uncertainty",
            value=f"{m30.iloc[-1]:.0f}", date=epu.index[-1].strftime("%Y-%m-%d"),
            change=f"30-day mean, {100 * (rel - 1):+.0f}% vs 3-year median", signal=sig,
            reading="Uncertainty about fiscal, monetary and trade policy feeds demand for assets outside the system.",
            rule="Tailwind if the 30-day mean is more than 25% above its 3-year median; headwind if more than 20% below.",
            phrase={1: "high policy uncertainty", -1: "receding policy uncertainty", 0: "policy uncertainty"}[sig],
            refs=["oconnor2015", "chicagofed2021"], unit="index", spark=spark(m30, 0), hist=hist(m30, nd=0),
            source="policyuncertainty.com (Baker, Bloom & Davis)")

    # 8 trend (time-series momentum)
    last = float(gold.iloc[-1])
    g12 = last / asof(gold, gold.index[-1] - pd.DateOffset(years=1)) - 1
    cash = ff[ff.index >= ff.index[-1] - pd.DateOffset(years=1)].mean() / 100 if len(ff) else 0.0
    exc = 100 * (g12 - cash)
    ma200 = gold.rolling(200).mean()
    dist = 100 * (last / ma200.iloc[-1] - 1)
    sig = 1 if exc > 0 else -1
    add(id="trend", group="Trend & positioning", horizon="near", name="12-month trend",
        value=f"{exc:+.1f}%", date=last_d.strftime("%Y-%m-%d"),
        change=f"{dist:+.1f}% vs 200-day average", signal=sig,
        reading="Excess return over cash in the past 12 months. Across a century of futures data, the sign of this number has predicted the next month's direction more often than not.",
        rule="Tailwind if gold beat cash over the past 12 months; headwind if it lagged (time-series momentum).",
        phrase={1: "a positive 12-month trend", -1: "a negative 12-month trend"}[sig],
        refs=["moskowitz2012", "hurst2017"], unit="%",
        spark=spark(gold, 0), hist=hist(gold, nd=1), source="Derived from gold price and Fed funds rate")

    # 9 positioning
    if not cot.empty:
        net = 100 * (cot["mm_long"] - cot["mm_short"]) / cot["oi"]
        win = net[net.index >= net.index[-1] - pd.DateOffset(years=5)]
        pc = pctile(win, net.iloc[-1])
        sig = -1 if pc > 0.8 else (1 if pc < 0.2 else 0)
        add(id="cot", group="Trend & positioning", horizon="near", name="Hedge-fund net long (COMEX)",
            value=f"{net.iloc[-1]:.0f}% of OI", date=net.index[-1].strftime("%Y-%m-%d"),
            change=f"5-year percentile {100 * pc:.0f}", signal=sig,
            reading="Managed-money net position as a share of open interest. Crowded longs leave room for forced selling; washed-out positioning leaves room for buyers.",
            rule="Headwind above the 80th percentile of the past five years (crowded); tailwind below the 20th (washed out).",
            phrase={1: "washed-out speculative positioning", -1: "crowded speculative longs", 0: "speculative positioning"}[sig],
            refs=["bessembinder1992", "delong1990"], unit="% OI", spark=spark(net, 1), hist=hist(net, years=20, nd=1),
            source="CFTC Commitments of Traders, disaggregated, gold 088691")

    # 10 central banks (quarterly, curated)
    q = cb["quarterly"]
    lq = q[-1]
    rel = lq["t"] / cb["avg5y_quarter"]
    sig = 1 if rel > 1.1 else (-1 if rel < 0.9 else 0)
    add(id="cb", group="Official demand", horizon="long", name="Central bank net buying",
        value=f"{lq['t']:,.0f} t", date=lq["q"], change=f"{100 * (rel - 1):+.0f}% vs 5-year quarterly average", signal=sig,
        reading="Official buying has run near 1,000 tonnes a year since 2022, about double the 2010-21 pace. Emerging-market central banks diversify away from reserves that can be sanctioned.",
        rule="Tailwind if the latest quarter is more than 10% above the WGC five-year quarterly average; headwind if more than 10% below.",
        phrase={1: f"central bank buying ({lq['t']:,.0f} t in {lq['q']})", -1: "slower central bank buying", 0: "steady central bank buying"}[sig],
        refs=["arslanalp2023", "salant1978"], unit="t", spark=[x["t"] for x in q], hist=None,
        source="World Gold Council, Gold Demand Trends (entered by hand)")

    # 11 valuation
    sig = -1 if ratio > 1.5 else (1 if ratio < 0.8 else 0)
    add(id="value", group="Valuation", horizon="long", name="Real price vs long-run average",
        value=f"{ratio:.1f}x", date=last_d.strftime("%Y-%m-%d"),
        change=f"{usd(real_now)} vs {usd(lr_mean)} (1975-today, today's dollars)", signal=sig,
        reading="The real gold price has mean-reverted: high starting levels were followed by low ten-year real returns.",
        rule="Headwind for the 10-year horizon if the real price exceeds 1.5x its post-1975 average; tailwind below 0.8x.",
        phrase={1: "a cheap real price", -1: f"a real price {ratio:.1f} times its long-run average", 0: "a fair real price"}[sig],
        refs=["erb2013", "barro2016", "jastram1977"], unit="x",
        spark=[r(v / lr_mean, 2) for v in real_m.iloc[-121:].values], hist=None, source="World Bank, BLS CPI, own calculation")

    out["drivers"] = drivers

    def tally(h):
        ds = [d for d in drivers if d["horizon"] == h]
        return {"tail": sum(d["signal"] > 0 for d in ds), "head": sum(d["signal"] < 0 for d in ds),
                "neutral": sum(d["signal"] == 0 for d in ds), "n": len(ds)}

    out["balance"] = {"near": tally("near"), "long": tally("long")}

    # ---------------------------------------------------------------- sensitivity to real yields
    gw = gold.resample("W-FRI").last()
    rg = 100 * np.log(gw).diff()
    rw = real10.resample("W-FRI").last().diff()
    dw = 100 * np.log(dollar.resample("W-FRI").last()).diff() if len(dollar) else pd.Series(dtype=float)
    j = pd.concat([rg.rename("g"), rw.rename("r")], axis=1).dropna()
    t_out, b_out, lo_out, hi_out = [], [], [], []
    W = 104
    for i in range(W, len(j) + 1):
        win = j.iloc[i - W:i]
        bb, se_, _ = ols_nw(win["g"].values, win["r"].values)
        t_out.append(win.index[-1].strftime("%Y-%m-%d"))
        b_out.append(r(bb, 2)); lo_out.append(r(bb - T90 * se_, 2)); hi_out.append(r(bb + T90 * se_, 2))
    eras = []
    for label, a0, a1 in (("2006-2021", "2006-01-01", "2021-12-31"), ("2022-today", "2022-01-01", None)):
        e = j[a0:a1] if a1 else j[a0:]
        bb, se_, n_ = ols_nw(e["g"].values, e["r"].values)
        eras.append({"label": label, "b": r(bb, 1), "lo": r(bb - T90 * se_, 1), "hi": r(bb + T90 * se_, 1), "n": n_})
    jd = pd.concat([rg.rename("g"), dw.rename("d")], axis=1).dropna().iloc[-W:]
    bd, sd_, _ = ols_nw(jd["g"].values, jd["d"].values)
    out["sensitivity"] = {
        "window_weeks": W,
        "real": {"t": t_out, "b": b_out, "lo": lo_out, "hi": hi_out},
        "eras": eras,
        "dollar": {"b": r(bd, 2), "lo": r(bd - T90 * sd_, 2), "hi": r(bd + T90 * sd_, 2)},
    }

    # ---------------------------------------------------------------- portfolio role
    sw = spx.resample("W-FRI").last()
    rs = 100 * np.log(sw).diff()
    k = pd.concat([rg.rename("g"), rs.rename("s")], axis=1).dropna()
    corr = k["g"].rolling(52).corr(k["s"]).dropna()
    cut = k["s"].quantile(0.05)
    bad = k[k["s"] <= cut]["g"].values
    lo_b, hi_b = bootstrap_mean_ci(bad)
    lo_a, hi_a = bootstrap_mean_ci(k["g"].values)
    vol_g = float(np.log(gold).diff().iloc[-252:].std() * math.sqrt(252) * 100)
    vol_s = float(np.log(spx).diff().iloc[-252:].std() * math.sqrt(252) * 100)
    dd = gold / gold.cummax() - 1
    out["portfolio"] = {
        "corr": {"t": dates(corr.index), "v": [r(v, 2) for v in corr.values], "last": r(corr.iloc[-1], 2)},
        "haven": {"since": k.index[0].strftime("%Y"), "n": int(len(bad)), "cut": r(cut, 1),
                  "mean": r(bad.mean(), 2), "lo": r(lo_b, 2), "hi": r(hi_b, 2),
                  "pos": r(float((bad > 0).mean()), 2),
                  "all_mean": r(k["g"].mean(), 2), "all_lo": r(lo_a, 2), "all_hi": r(hi_a, 2)},
        "vol": {"gold": r(vol_g, 1), "spx": r(vol_s, 1)},
        "maxdd": {"v": r(100 * dd.min(), 1), "date": dd.idxmin().strftime("%Y-%m-%d")},
    }

    # ---------------------------------------------------------------- ratios
    def ratio_block(other: pd.Series):
        x = (gold / other.reindex(gold.index)).dropna()
        x = x[(x > x.quantile(0.001)) & (x < x.quantile(0.999))]  # drop roll-day misprints
        w = x.resample("W-FRI").last().dropna()
        return {"t": dates(w.index), "v": [r(v, 2) for v in w.values], "last": r(x.iloc[-1], 2),
                "pct": r(pctile(x, x.iloc[-1]), 2), "mean": r(x.mean(), 2), "since": x.index[0].strftime("%Y")}

    out["ratios"] = {"silver": ratio_block(silver), "platinum": ratio_block(plat)}

    # ---------------------------------------------------------------- positioning + central banks
    if not cot.empty:
        net = 100 * (cot["mm_long"] - cot["mm_short"]) / cot["oi"]
        out["positioning"] = {"t": dates(net.index), "v": [r(v, 1) for v in net.values],
                              "last": r(net.iloc[-1], 1), "date": net.index[-1].strftime("%Y-%m-%d"),
                              "contracts": int(cot["mm_long"].iloc[-1] - cot["mm_short"].iloc[-1])}
    out["central_banks"] = cb

    # ---------------------------------------------------------------- summary sentences
    heads = [d for d in drivers if d["signal"] < 0 and d["id"] != "value"]
    tails = [d for d in drivers if d["signal"] > 0 and d["id"] != "value"]

    def join(xs):
        xs = [x["phrase"] for x in xs]
        return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]

    y1 = p_usd["chg"]["y1"]
    updown = "higher" if y1 >= 0 else "lower"
    if p_usd["dd"] > -1:
        s1 = (f"Gold closed at a record {usd(p_usd['last'])} an ounce ({eur(p_eur['last'])}) on {fmt_date(last_d)}, "
              f"{abs(y1):.0f}% {updown} than a year ago.")
    else:
        s1 = (f"Gold closed at {usd(p_usd['last'])} an ounce ({eur(p_eur['last'])}) on {fmt_date(last_d)}, "
              f"{abs(p_usd['dd']):.0f}% below its record of {usd(p_usd['ath'])} from {fmt_date(pd.Timestamp(p_usd['ath_date']))} "
              f"and {abs(y1):.0f}% {updown} than a year ago.")
    summary = [s1]
    if heads:
        summary.append(f"Near-term headwinds: {join(heads)}.")
    if tails:
        summary.append(f"Tailwinds: {join(tails)}.")
    rich = out["valuation"]["rich"]
    s4 = f"In today's dollars gold costs {ratio:.1f} times its 1975-{last_d.year} average of {usd(lr_mean)}."
    if ratio >= 1.5 and rich["n"]:
        s4 += (f" Of the {rich['n']} months since 1975 that started at 1.5 times the average or more"
               f" ({len(rich['episodes'])} episodes: {', '.join(rich['episodes'])}), {rich['neg']} were followed by a negative ten-year real return;"
               f" the mean was {rich['mean']:+.1f}% a year.")
    summary.append(s4)
    out["summary"] = summary

    # ---------------------------------------------------------------- projections from sources
    out["projections"] = projections(offline, prev, gold, gvz, real10, be10, y2, vix, last_d)
    proj_d = out["projections"].get("drivers", {})
    for d in drivers:
        if d["id"] in proj_d:
            d["proj"] = proj_d[d["id"]]

    # ---------------------------------------------------------------- forecasters' targets + headline feed
    out["targets"] = targets_block()
    if offline:
        out["news"] = prev.get("news", [])
    else:
        try:
            out["news"] = news_feed()
            STATUS["news"] = {"ok": True, "last": TODAY.strftime("%Y-%m-%d")}
        except Exception as e:
            out["news"] = prev.get("news", [])
            STATUS["news"] = {"ok": False, "note": str(e)[:160]}

    # ---------------------------------------------------------------- the board's own forecasts, logged and scored
    try:
        out["forecast"] = forecast.build(gold, gvz, bill, FORECAST_LOG, record and not offline)
        STATUS["forecast"] = {"ok": True, "last": out["forecast"]["today"]["o"]}
    except Exception as e:
        import traceback
        traceback.print_exc()
        out["forecast"] = prev.get("forecast")
        STATUS["forecast"] = {"ok": False, "note": str(e)[:160]}

    out["status"] = STATUS
    return out


def projections(offline, prev, gold, gvz, real10, be10, y2, vix, last_d) -> dict:
    """Projections published by markets and forecasters, with their intervals. Nothing here is the board's own."""
    if offline:
        return prev.get("projections", {})
    P: dict = {"drivers": {}}
    Z90 = 1.645

    def note(key, ok, msg=""):
        STATUS[key] = {"ok": ok, "last": TODAY.strftime("%Y-%m-%d")} if ok else {"ok": False, "note": msg[:160]}

    # gold: futures curve as the centre, Cboe gold implied volatility (GVZ) for the 90% band
    try:
        curve = gc_curve()
        sig = float(gvz.iloc[-1]) / 100
        S0 = float(gold.iloc[-1])
        pts = [{"t": last_d.strftime("%Y-%m-%d"), "usd": round(S0, 1)}] + curve
        lo, hi = [], []
        for p in pts:
            tau = max((pd.Timestamp(p["t"]) - last_d).days, 0) / 365.25
            lo.append(round(p["usd"] * math.exp(-sig ** 2 * tau / 2 - Z90 * sig * math.sqrt(tau)), 1))
            hi.append(round(p["usd"] * math.exp(-sig ** 2 * tau / 2 + Z90 * sig * math.sqrt(tau)), 1))
        if len(curve) < 3:
            raise RuntimeError(f"only {len(curve)} futures contracts")
        P["price"] = {"t": [p["t"] for p in pts], "usd": [p["usd"] for p in pts], "lo": lo, "hi": hi,
                      "gvz": round(100 * sig, 1), "gvz_date": gvz.index[-1].strftime("%Y-%m-%d"),
                      "contracts": [p["sym"] for p in curve]}
        note("proj_gold", True)
    except Exception as e:
        P["price"] = prev.get("projections", {}).get("price")
        note("proj_gold", False, str(e))

    # rates: forwards from the Treasury par curves, 90% band from Treasury option-implied volatility (MOVE)
    try:
        nomc, realc = treasury_curve_latest("nominal"), treasury_curve_latest("real")
        move = yahoo_last("^MOVE")
        mv = move[0] / 100 if move else None  # MOVE is in basis points a year; /100 gives percentage points
        base = pd.Timestamp(nomc["date"])
        ts = np.arange(0, 3.0001, 1 / 12)
        v = [fwd(nomc, t, 2) for t in ts]
        y2p = {"t": [(base + pd.Timedelta(days=round(t * 365.25))).strftime("%Y-%m-%d") for t in ts], "v": [r(x, 2) for x in v],
               "what": "market-implied 2-year yield (forward rates from the Treasury curve)",
               "src": f"US Treasury par yield curve, {base:%d %b %Y}"}
        if mv:
            y2p["lo"] = [r(x - Z90 * mv * math.sqrt(t), 2) for x, t in zip(v, ts)]
            y2p["hi"] = [r(x + Z90 * mv * math.sqrt(t), 2) for x, t in zip(v, ts)]
            y2p["band"] = f"90% band from the MOVE index ({move[0]:.0f} bp a year, {move[1]}), widening with the square root of time"
        try:
            sep = fomc_sep()
            if sep:
                y2p["marks"] = [{"t": f"{x['year']}-12-31", "v": x["med"], "lo": x["range"][0], "hi": x["range"][1],
                                 "ct": x["ct"], "label": f"FOMC fed funds, end-{x['year']}"}
                                for x in sep["ffr"] if x["year"][:2] == "20" and x["range"]]
                y2p["marks_src"] = {"what": "FOMC projections of the fed funds rate: median and range of participants",
                                    "date": sep["date"], "url": sep["url"],
                                    "longer_run": next((x for x in sep["ffr"] if not x["year"][:2] == "20"), None)}
                note("fomc_sep", True)
        except Exception as e:
            note("fomc_sep", False, str(e))
        P["drivers"]["y2"] = y2p
        h5 = (base + pd.DateOffset(years=5)).strftime("%Y-%m-%d")
        Y = lambda c, x: float(np.interp(x, c["m"], c["y"]))  # noqa: E731
        f_real = fwd(realc, 5, 10)
        rp = {"t": [realc["date"], h5], "v": [r(Y(realc, 10), 2), r(f_real, 2)],
              "what": "market-implied 10-year real yield in five years (forward from the TIPS curve)",
              "src": f"US Treasury real yield curve, {pd.Timestamp(realc['date']):%d %b %Y}"}
        if mv:
            rp["lo"] = [rp["v"][0], r(f_real - Z90 * mv * math.sqrt(5), 2)]
            rp["hi"] = [rp["v"][0], r(f_real + Z90 * mv * math.sqrt(5), 2)]
            rp["band"] = "90% band from the MOVE index (nominal Treasury options), widening with the square root of time"
        P["drivers"]["real10"] = rp
        be_f = fwd(nomc, 5, 10) - f_real
        P["drivers"]["be10"] = {"t": [realc["date"], h5], "v": [r(Y(nomc, 10) - Y(realc, 10), 2), r(be_f, 2)],
                                "what": "market-implied 10-year breakeven in five years (nominal minus real forward)",
                                "src": "US Treasury nominal and real yield curves",
                                "band": "No option-implied volatility is published for breakevens, so there is no band."}
        note("proj_rates", True)
    except Exception as e:
        for k in ("y2", "real10", "be10"):
            old = prev.get("projections", {}).get("drivers", {}).get(k)
            if old:
                P["drivers"][k] = old
        note("proj_rates", False, str(e))

    # VIX: forward implied volatility from the Cboe term structure, 90% band from VVIX
    try:
        q = {k: yahoo_last(sym) for k, sym in (("vix", "^VIX"), ("m3", "^VIX3M"), ("m6", "^VIX6M"), ("y1", "^VIX1Y"), ("vvix", "^VVIX"))}
        if any(v is None for v in q.values()):
            raise RuntimeError("missing " + ", ".join(k for k, v in q.items() if v is None))
        T = [30, 93, 182, 365]
        sv = [q[k][0] / 100 for k in ("vix", "m3", "m6", "y1")]
        days, vals = [0], [q["vix"][0]]
        for (t1, s1), (t2, s2) in zip(zip(T, sv), zip(T[1:], sv[1:])):
            fv = max(s2 ** 2 * t2 - s1 ** 2 * t1, 0) / (t2 - t1)
            days.append((t1 + t2) / 2 - 15)
            vals.append(100 * math.sqrt(fv))
        vv = q["vvix"][0] / 100
        b0 = pd.Timestamp(q["vix"][1])
        P["drivers"]["vix"] = {
            "t": [(b0 + pd.Timedelta(days=round(x))).strftime("%Y-%m-%d") for x in days], "v": [r(x, 1) for x in vals],
            "lo": [r(x * math.exp(-Z90 * vv * math.sqrt(dd / 365)), 1) if dd <= 60 else None for x, dd in zip(vals, days)],
            "hi": [r(x * math.exp(Z90 * vv * math.sqrt(dd / 365)), 1) if dd <= 60 else None for x, dd in zip(vals, days)],
            "what": "market-implied VIX (forward volatility from the Cboe 3-month, 6-month and 1-year indices)",
            "src": f"Cboe VIX term structure via Yahoo, {b0:%d %b %Y}",
            "band": f"90% band from VVIX ({q['vvix'][0]:.0f}), the implied volatility of the VIX; it covers the next 30 days, so the band stops at the first point"}
        note("proj_vix", True)
    except Exception as e:
        old = prev.get("projections", {}).get("drivers", {}).get("vix")
        if old:
            P["drivers"]["vix"] = old
        note("proj_vix", False, str(e))
    return P


def targets_block() -> dict:
    """Forecasters' gold targets, checked by hand (data/static/targets.json), grouped for the price chart."""
    tg = json.loads((STATIC / "targets.json").read_text(encoding="utf-8"))
    cutoff = TODAY - pd.DateOffset(months=6)
    keep = [x for x in tg["targets"] if pd.Timestamp(x["published"]) >= cutoff and pd.Timestamp(x["date"]) >= TODAY]
    groups = []
    for kind in ("end", "avg"):
        for day in sorted({x["date"] for x in keep if x["type"] == kind}):
            g = [x for x in keep if x["type"] == kind and x["date"] == day]
            v = sorted(x["usd"] for x in g)
            label = (f"{day[:4]} average" if kind == "avg" else f"end-{day[:4]}" if day.endswith("12-31")
                     else f"mid-{day[:4]}" if day.endswith("06-30") else g[0]["horizon"])
            groups.append({"type": kind, "t": day, "horizon": label,
                           "med": float(np.median(v)), "lo": v[0], "hi": v[-1], "n": len(v),
                           "banks": [f"{x['bank']} {usd(x['usd'])}" for x in sorted(g, key=lambda z: z["usd"])]})
    return {"checked": tg["checked"], "rule": tg["rule"], "groups": groups,
            "list": sorted(keep, key=lambda x: (x["date"], x["type"], x["usd"]))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--record", action="store_true", help="append today's forecasts to data/forecasts.json")
    args = ap.parse_args()
    board = build(args.offline, args.record)
    OUT.write_text(json.dumps(board, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    bad = {k: v for k, v in STATUS.items() if v.get("ok") is False}
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB); failed sources: {list(bad) or 'none'}")
    for k, v in bad.items():
        print(f"  {k}: {v.get('note')}")


if __name__ == "__main__":
    sys.exit(main())
