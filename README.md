# The Gold Board

A lean, mobile-first dashboard that tracks the gold market and weighs gold as an investment against the drivers research has found to matter. One typeface (Roboto Light), three colours (white, grey, gold).

Live: https://nikwall.github.io/gold-board/

- `index.html`, `css/`, `js/`: the page (no build step; ES modules, hand-rolled SVG charts).
- `pipeline/update.py`: fetches the data streams, caches them in `data/cache/`, computes indicators, writes `data/board.json`.
- `data/research.json`: executive summaries of 30 papers shown on the Research tab.
- `data/static/central_banks.json`: World Gold Council figures, updated by hand each quarter.
- `RESEARCH.md`: the research note (drivers, evidence, data streams, rules).
- `.github/workflows/update.yml`: refreshes the data every three hours on weekdays. Raw series stay in the Actions cache; only the derived `data/board.json` is committed.

Run locally:

```
pip install -r pipeline/requirements.txt
python pipeline/update.py
python -m http.server 8812
```

Roboto is used under the Apache License 2.0. Not investment advice.
