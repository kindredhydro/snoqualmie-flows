# Snoqualmie River basin flows

A static website with one page per stream gauge in the Snoqualmie basin, seeded from
the *Snoq Basin Flow Data* workbook and refreshed every morning with daily mean
discharge from USGS and King County.

## What's here

| Path | What it is |
|---|---|
| `gauges.json` | The 18 gauges: name, owner, site ID, workbook sheet, instream-flow column |
| `scripts/seed_from_workbook.py` | Reads the workbook into `data/seed/<gauge>.json` (monthly means, facts, instream targets) |
| `scripts/update.py` | Downloads daily means, stores them in `data/daily/<gauge>.csv`, writes `site/data/*.json` |
| `scripts/build_pages.py` | Writes `site/index.html` (map home page), `site/streamflow.html`, `site/temperature.html` and `site/gauges/<gauge>.html` |
| `site/` | The website. `site/assets` holds the CSS, page scripts and a vendored copy of Chart.js 4.4.4 (MIT) |
| `.github/workflows/update.yml` | Daily job (6:30 AM Pacific standard time): update, rebuild, commit data, publish to GitHub Pages |
| `tests/` | Offline tests for the USGS and King County parsers |

## Water temperature

`temperature_sites` in `gauges.json` lists the 18 King County water temperature recorders from the
*Snoq Basin Water Temp Data* workbook. Seed them with
`python scripts/seed_from_workbook.py "Snoq Basin Flow Data.xlsx" "Snoq Basin Water Temp Data.xlsx"`.
The daily job downloads King County's daily water temperature (°C, converted to °F) into
`data/daily/temp/`, and pages are written to `site/temperature/`. Recorders are downloaded in the
field a few times a year, so each run looks back 200 days to pick up new batches.

## Data sources

* **USGS gauges** (11): [USGS Water Data OGC API](https://api.waterdata.usgs.gov/), collection
  `daily`, parameter `00060` (discharge, cfs), statistic `00003` (daily mean). An optional
  free API key (`USGS_API_KEY` repository secret) raises the rate limit; the job works without one.
* **King County gauges** (7): the [Hydrologic Information Center](https://green2.kingcounty.gov/hydrology/)
  *Multi-Parameter Data* download, "Stage(ft) and Stream Flow(cfs)", daily interval. King County
  has no API, so the script replays that web form.
* **History**: monthly means from the workbook. Wherever the agency daily record covers a whole
  month (from `daily_start`, 2015-10-01), the month is recomputed from the daily values, so
  revisions by USGS or King County flow through. The current month is shown as month-to-date.

Each run re-downloads the last 60 days, because both agencies revise provisional values. If a
source is down, that gauge keeps its last data and its page shows a notice; the other gauges
still update.

## Run it locally

```bash
pip install -r requirements.txt
python scripts/seed_from_workbook.py "Snoq Basin Flow Data.xlsx"   # only when the workbook changes
python scripts/update.py              # first run downloads everything since 2015-10-01
python scripts/build_pages.py
python -m http.server --directory site 8000   # then open http://localhost:8000
```

## Publish on GitHub Pages

1. Create a repository and push this folder to its `main` branch.
2. Settings → Pages → *Build and deployment* → Source: **GitHub Actions**.
3. Actions → *Daily flow update* → **Run workflow** (tick *backfill* the first time). After that it
   runs by itself every morning.

## Adding or changing a gauge

Add an entry to `gauges.json` (for King County, `kc_gid` is the site's value in the site list on
the King County download page), add a sheet with a `YEAR | Jan … Dec` table to the workbook if
you have history, re-run the seed script, and push.
