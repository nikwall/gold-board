# The Gold Board: what drives the gold price

Research note behind the board. Started 7 December 2026. Full references with links are in `data/research.json`, which the board shows as executive summaries on its Research tab. Numbers marked *board* are estimated by `pipeline/update.py` and change with every update; the values here are from 7 December 2026.

## 1. What kind of asset gold is

Gold is a durable stock, not a flow. Nearly all gold ever mined still exists, and a year's mine output adds only a small share to it, so the price is set by what holders of the existing stock are willing to keep, not by mining cost. Gold pays no cash flow. Its return is price change plus an unobserved convenience yield (Barro and Misra 2016). Its fair value therefore depends on the return investors give up by holding it, on how much they value it in bad states of the world, and on the size of the buyers who do not care about either, such as central banks.

Two facts discipline every claim about gold:

- Long-run real return is small and uncertain. Barro and Misra find 1.1% a year for 1836-2011. *Board:* since 1975 the arithmetic mean real return is 4.1% a year with a 90% interval of -0.8% to +9.1%; the compound rate is 2.2%; the yearly standard deviation is 21%.
- The real price wanders for decades. Jastram (1977) found purchasing power roughly constant over centuries but far off that level for decades at a time.

## 2. Drivers, evidence and how the board measures them

| Driver | Mechanism | Main evidence | Sign for gold | On the board |
|---|---|---|---|---|
| Real interest rate | Opportunity cost of a non-yielding asset | Barsky and Summers (1988); Erb and Harvey (2013); Barsky et al. (2021); Jermann (2025) | negative | 10-year TIPS yield (US Treasury); rolling sensitivity |
| Policy path | Expected short rates feed real rates | Jermann (2025) | negative | 2-year Treasury yield (US Treasury) |
| US dollar | Gold is priced in dollars | Capie, Mills and Wood (2005) | negative | nominal broad dollar index (Fed H.10) |
| Inflation expectations | Store of value against debasement | Jastram (1977); Barsky et al. (2021); Erb and Harvey (2013) | positive, weak after the 1970s | 10-year breakeven (nominal minus real 10-year yield) |
| Equity stress | Short-lived safe haven | Baur and Lucey (2010); Baur and McDermott (2010) | positive in crashes | VIX; safe-haven test |
| Geopolitical risk | Hedge against threats, less against realised acts | Baur and Smales (2020); Caldara and Iacoviello (2022) | positive | daily GPR index |
| Policy uncertainty | Demand for assets outside the system | O'Connor et al. (2015) | positive | EPU index (Baker, Bloom and Davis) |
| Official sector | Reserve diversification, sanctions risk | Salant and Henderson (1978); Arslanalp, Eichengreen and Simpson-Bell (2023) | positive while buying | WGC quarterly purchases (by hand) |
| Trend | Time-series momentum in futures | Moskowitz, Ooi and Pedersen (2012); Hurst, Ooi and Pedersen (2017) | sign of 12-month excess return | 12-month return over cash |
| Positioning | Crowding and noise-trader risk | De Long et al. (1990); Bessembinder (1992) | crowded longs negative | CFTC managed money, % of open interest |
| Valuation | Mean reversion of the real price | Erb and Harvey (2013); Campbell and Shiller (1988) for the logic | negative when rich, over ten years | real price vs 1975-today mean |
| Tail-risk gauge | Gold/platinum isolates the store-of-value premium | Huang and Kilic (2019) | gauge, not a signal | gold/platinum ratio |

What the board's own estimates add (7 Dec 2026):

- **Real yields still matter, but less.** A 1 pp rise in the 10-year real yield went with a 6.8% fall in gold in 2006-2021 (90% interval 4.4% to 9.3%) and a 4.6% fall since 2022 (2.1% to 7.1%). The rolling two-year estimate sits near zero with a wide interval. This is the "decoupling" commentators describe, and it coincides with official buying of more than 1,000 t a year in 2022-2024.
- **The dollar link is intact.** About -2.0% for each 1% rise in the broad dollar over the past two years (90% interval -2.7% to -1.3%).
- **The safe-haven role is weak in weekly data.** In the worst 5% of S&P 500 weeks since 2000, gold averaged -0.5% (90% interval -1.2% to +0.2%) and rose in half of them. The 52-week correlation with stocks is +0.48, high by historical standards. Baur and Lucey's haven was a matter of days, and forced selling in liquidity crises (2008, March 2020) works against it.
- **Valuation is stretched.** At $3,792 the real price is 2.7 times its post-1975 mean and higher than in 98% of months. Of 37 months that started at 1.5 times the mean or more (two episodes, 1980-81 and 2011-13), 34 were followed by negative ten-year real returns, mean -3.5% a year. The fitted line gives -8.7% a year, but today's price lies beyond every starting point with a ten-year record, so this is extrapolation from about four independent decades.

## 3. What matters for the future level

By horizon:

- **Weeks to months.** Close to unpredictable (Fama 1970). Changes in real yields and the dollar explain much of what happens but are themselves unforecastable; trend and positioning carry weak, noisy information. The board shows these as context, with fixed rules, not as forecasts.
- **Years.** The balance between official demand and the opportunity cost of holding. If central banks keep buying near 1,000 t a year, the historical sensitivity to real rates understates support; if their buying slows, the pre-2022 relationship with real yields and the mean reversion in the real price reassert themselves. Erb and Harvey's dilemma is exactly this: mean reversion versus a structural break.
- **Decades.** Gold has preserved purchasing power with a small real return and large swings. Its portfolio value depends on its correlation with stocks, which is not stable.

Current reading (7 Dec 2026): near term, five headwinds (rising real yields, a firmer dollar, a tighter Fed path, falling inflation expectations, a negative 12-month trend), one tailwind (policy uncertainty) and three neutral; long term, central bank buying (321 t in Q3 2026, 41% above the five-year quarterly average) against a stretched valuation.

## 4. Data streams

Chosen (all free, no key):

| Stream | Endpoint | Why |
|---|---|---|
| Gold, silver, platinum futures, EURUSD, S&P 500 | Yahoo Finance chart API | daily history since 2000, intraday-fresh |
| Real and nominal Treasury yields (breakeven = nominal minus real) | US Treasury daily yield curve CSV | primary source; fetched by year, incrementally |
| Fed funds rate | New York Fed markets API | primary source, since 2016 |
| Broad dollar index | Federal Reserve H.10 data download | primary source |
| VIX | Yahoo Finance (^VIX) | daily |
| Economic policy uncertainty, daily | policyuncertainty.com | the measure used in the literature |
| US CPI | BLS public API (keyless, ten years per call) | primary source |
| Geopolitical risk, daily | matteoiacoviello.com | the measure used in the literature |
| Commitments of Traders, gold | CFTC Socrata API (`72hh-3qpy`, code 088691) | public domain, weekly |
| Gold, silver, platinum monthly since 1960 | World Bank Pink Sheet | long history for the real price |
| Central bank purchases, ETF flows | WGC Gold Demand Trends | entered by hand each quarter |
| Live spot | gold-api.com | CORS-enabled, read in the browser |
| Gold implied volatility (GVZ), 3-month bill | Yahoo Finance (^GVZ); US Treasury curve | inputs of the forecasts |
| COMEX gold futures curve | Yahoo Finance (`GCG27.CMX` etc., even months, two years) | sourced projection for the price |
| Forward yields; MOVE index | Treasury par and real curves; Yahoo Finance (^MOVE) | sourced projections for the 2-year, real and breakeven yields |
| FOMC projections of the fed funds rate | federalreserve.gov, Summary of Economic Projections table | the Fed's own path, median and range |
| VIX term structure, VVIX | Yahoo Finance (^VIX3M, ^VIX6M, ^VIX1Y, ^VVIX) | sourced projection for the VIX |
| Bank gold price targets | bank research as reported by Kitco, investingLive, Newsquawk; entered by hand in `data/static/targets.json` | what forecasters expect |
| Headlines on gold forecasts | Google News RSS | automatic feed of new targets, unchecked |

Rejected or postponed:

- LBMA price JSON (`prices.lbma.org.uk`): returns 403 to scripts.
- Stooq CSV: now behind a JavaScript challenge.
- SPDR GLD holdings archive: works, but its terms forbid redistribution, so ETF holdings are not on the public board.
- FRED's LBMA gold series: discontinued in 2022.
- FRED itself: worked locally but resets connections from GitHub's runners (found 7 Dec 2026), so every series it carried is now read from its primary publisher.
- WGC ETF and central bank tables: behind a login; quarterly figures are entered by hand in `data/static/central_banks.json`.
- Candidates for later: IMF reserve data (monthly central bank holdings by country), gold lease rates or forward rates (the carry in Jermann's model), Shanghai premium over London (Chinese physical demand), euro real yields for a euro-based investor.

## 5. Rules and why they are fixed

Each driver has one threshold rule (About tab). The thresholds are round numbers chosen from the economics (for example a quarter-point move in real yields over three months), not tuned on past gold prices, because tuning a handful of rules on one price series is how backtests overfit (Bailey et al. 2014; Harvey, Liu and Zhu 2016). The tally of tailwinds and headwinds is a summary of the evidence, not a forecast or a recommendation.

## 6. Projections from sources

Every dotted line on the board is a projection someone else publishes; the board adds only the band, and says how.

- **Gold.** The COMEX futures curve. For gold it is not a forecast: futures exceed spot by the cost of carry, almost entirely the interest rate, and have little power to predict later spot prices (Fama and French 1987). Band: lognormal with Cboe gold implied volatility (GVZ), widening with the square root of time. Holding a short-dated implied volatility over two years likely overstates the long end, since gold's volatility reverts toward about 16%.
- **2-year yield.** Forward rates from the Treasury par curve (par yields treated as zero-coupon yields). Band: MOVE index in basis points a year, normal, square root of time. The FOMC's year-end fed funds medians and ranges sit beside it as grey dots; the 2-year yield tracks the expected average policy rate.
- **10-year real yield and breakeven.** Five-year-forward 10-year yields from the real and nominal curves. The real-yield band borrows nominal volatility (no option market prices real yields), and the breakeven has none.
- **VIX.** Forward values from the 3-month, 6-month and 1-year VIX indices. Band from VVIX for the first 30 days only, because VVIX prices one month.
- **Bank targets.** Latest published figure per bank and horizon, checked against the cited article, kept six months. They are point forecasts without odds, so they are shown, not scored.

## 7. The board's own forecasts

Every trading day the board forecasts the gold price one week, one month and one year ahead as a full distribution, logs the forecast before its outcome exists (`data/forecasts.json`, append-only, written by the scheduled workflow with `--record`), and scores it by the log rule once the target close has settled (Gneiting and Raftery 2007).

- **Forecasters.** The board: Student-t (degrees of freedom 4 + n/5, so fat tails at one week and near-normal at one year); variance blends GVZ and RiskMetrics realised volatility and reverts to 16% a year with a 63-day half-life; centre = 3-month bill plus 0.2 × 16% in the direction of the 12-month trend over the bill (time-series momentum, Moskowitz, Ooi and Pedersen 2012). Yardsticks: market-implied (normal, centre = carry, volatility = GVZ) and a random walk (normal, zero drift, past-year volatility).
- **Timing.** Origin = last settled close (bars dated before the run's UTC date); target = first close on or after the origin plus one week, one month or one year.
- **Scores.** Log density of the realised log return (nats); PIT for coverage of the 50% and 90% ranges; differences with Newey-West intervals (lags = trading days in the horizon), because daily forecasts overlap.
- **Backtest, 2 Jan 2009 to 5 Dec 2025, as of 8 Dec 2026.** Board minus random walk: +0.05 at one week (90% interval +0.02 to +0.08), +0.01 at one month (−0.01 to +0.03), +0.22 at one year (+0.04 to +0.40). Board minus market-implied: +0.02, +0.02 and +0.12. Board 90% coverage 0.91, 0.91, 0.89; random walk at one year 0.79. Without the trend tilt the one-year edge is +0.17, so most of it comes from volatility reverting toward its long-run level. The 16% was set with this sample in view, which flatters the backtest slightly; the live log is the clean test.
- **Fixed.** Parameters set 8 Dec 2026. Any change gets a date and leaves logged forecasts untouched.
