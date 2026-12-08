# The Gold Board

A lean, mobile-first dashboard that tracks the gold market and weighs gold as an investment against the drivers research has found to matter. One typeface (Roboto Light), three colours (white, grey, gold).

Live: https://nikwall.github.io/gold-board/

- `index.html`, `css/`, `js/`: the page (no build step; ES modules, hand-rolled SVG charts).
- `pipeline/update.py`: fetches the data streams, caches them in `data/cache/`, computes indicators and sourced projections, writes `data/board.json`.
- `pipeline/forecast.py`: the board's daily forecasts (1 week, 1 month, 1 year), their log scores and the backtest.
- `data/forecasts.json`: the public, append-only forecast log; the scheduled run adds each day's forecasts and scores those whose date has passed.
- `data/research.json`: executive summaries of 32 papers shown on the Research tab.
- `data/static/central_banks.json`: World Gold Council figures, updated by hand each quarter.
- `data/static/targets.json`: bank gold price targets, checked by hand against the cited article.
- `RESEARCH.md`: the research note (drivers, evidence, data streams, rules).
- `.github/workflows/update.yml`: refreshes the data every three hours on weekdays. Raw series stay in the Actions cache; only the derived `data/board.json` and the forecast log are committed.

Run locally:

```
pip install -r pipeline/requirements.txt
python pipeline/update.py            # add --record to log today's forecasts
python -m http.server 8812
```

Roboto is used under the Apache License 2.0. Not investment advice.
