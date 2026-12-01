"""Generate the static HTML pages: site/index.html (map), site/streamflow.html, and one site/gauges/<slug>.html per gauge.

Pages are thin shells; each loads its numbers from site/data/*.json (written by
update.py), so this only needs re-running when gauges.json changes.
"""
import html
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHART_JS = "../assets/chart.umd.js"  # vendored Chart.js 4.4.4 (MIT), so no CDN dependency


def head(title, prefix):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<link rel="stylesheet" href="{prefix}assets/style.css">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M1 10c2-2 4 2 7 0s5-2 7 0v5H1z' fill='%23257de0'/></svg>">
</head>
<body>
"""


COMBINED = {"Middle Fork": "middle-fork", "North Fork": "north-fork", "South Fork": "south-fork",
            "Mainstem": "mainstem", "Raging River": "raging-river"}


def combined_sites(cfg, grp):
    """Temperature sites on the river itself for a combined page (Raging River: RA_ sites only)."""
    sites = [t for t in cfg.get("temperature_sites", []) if t["group"] == grp]
    if grp == "Raging River":
        sites = [t for t in sites if t["code"].startswith("RA_")]
    # paired side-channel/bank recorders are left off the combined chart
    return [t for t in sites if t["code"] not in ("MS_07A", "MS_04A")]


def nav(cfg, prefix, current=None):
    groups = {}
    for g in cfg["gauges"]:
        groups.setdefault(g["group"], []).append(g)
    items = []
    for grp, gs in groups.items():
        links = "".join(
            f'<a href="{prefix}gauges/{g["slug"]}.html"{" aria-current=page" if g["slug"] == current else ""}>{html.escape(g["short"])}</a>'
            for g in gs)
        items.append(f'<div class="nav-group"><span>{html.escape(grp)}</span>{links}</div>')
    tgroups = {}
    for t in cfg.get("temperature_sites", []):
        tgroups.setdefault(t["group"], []).append(t)
    titems = []
    for grp, ts in tgroups.items():
        links = "".join(
            f'<a href="{prefix}temperature/{t["slug"]}.html"{" aria-current=page" if t["slug"] == current else ""}>{html.escape(t["short"])}</a>'
            for t in ts)
        comb = (f' <a class="combined-link" href="{prefix}temperature/combined-{COMBINED[grp]}.html"'
                f'{" aria-current=page" if current == "combined-" + COMBINED[grp] else ""}>Combined Data</a>') if grp in COMBINED else ""
        titems.append(f'<div class="nav-group"><span>{html.escape(grp)}{comb}</span>{links}</div>')
    return f"""<header class="site-header">
  <a class="brand" href="{prefix}index.html">{html.escape(cfg["basin"])} River Flows and Temperatures</a>
  <div class="header-links"><a href="{prefix}index.html">Map</a><a href="{prefix}streamflow.html">Streamflow Summary</a><a href="{prefix}temperature.html">Water Temperature Summary</a>
  <details class="gauge-menu" name="navmenu"><summary>All Flow Gauges</summary><nav>{''.join(items)}</nav></details>
  <details class="gauge-menu" name="navmenu"><summary>All Temperature Gauges</summary><nav class="wide-menu">{''.join(titems)}</nav></details></div>
</header>
"""


FOOT = """<footer class="site-footer">
  Daily mean discharge from the <a href="https://waterdata.usgs.gov/">USGS Water Data</a> APIs and
  <a href="https://green2.kingcounty.gov/hydrology/">King County Hydrologic Information Center</a>.
  Historical monthly means from the Snoqualmie basin flow workbook. Recent values are provisional
  and may be revised by the agencies.
  <span id="generated"></span>
</footer>
"""


FOOT_TEMP = """<footer class="site-footer">
  Daily mean water temperature from the
  <a href="https://green2.kingcounty.gov/hydrology/">King County Hydrologic Information Center</a>, converted from °C to °F.
  Historical monthly means from the Snoqualmie basin water temperature workbook. Recent values are provisional.
  <span id="generated"></span>
</footer>
"""


def index_page(cfg):
    return head("Snoqualmie River Basin Stream Flow Gauges", "") + nav(cfg, "") + """<main>
  <h1>Snoqualmie River Basin Stream Flow Gauges</h1>
  <p class="lede">Latest daily mean flow at each gauge, compared with the long-term median for this month.
  Updated every morning from USGS and King County.</p>
  <p class="map-link"><a href="index.html">Map Showing Locations of Each Gauge and the Basin Boundaries &rarr;</a></p>
  <p class="map-link"><a href="temperature.html">River Water Temperature Gauges &rarr;</a></p>
  <div id="cards" class="cards" aria-live="polite"><p>Loading…</p></div>
</main>
""" + FOOT + """<script src="assets/home.js"></script>
</body></html>
"""


def map_page(cfg):
    return head(f"Stream flow gauge and water temperature recorder locations | {cfg['basin']}", "").replace(
        '<link rel="stylesheet" href="assets/style.css">',
        '<link rel="stylesheet" href="assets/leaflet/leaflet.css">\n<link rel="stylesheet" href="assets/style.css">'
    ) + nav(cfg, "") + """<main class="wide">
  <h1>Locations of Stream Flow Gauges and Water Temperature Recorder Locations</h1>
  <p class="lede">All stream flow gauges and water temperature recorders in the basin. Click a marker for the latest flow and a link to the gauge page. The black outline is the Snoqualmie watershed (USGS HUC 17110010); red lines are its tributary subwatersheds (HUC-12). Hover over one for its name.</p>
  <div class="map-wrap">
    <div id="map" role="application" aria-label="Map of stream gauges"></div>
    <aside class="map-list" aria-label="Gauge list">
      <div class="map-legend">
        <label class="toggle-row"><input type="checkbox" id="toggle-flow" checked> Stream flow gauges</label>
        <div class="key-row"><span><i class="dot usgs"></i> USGS gauge</span><span><i class="dot kc"></i> King County gauge</span></div>
        <div class="key-row"><span><i class="dot combo"></i> King County flow and temperature</span></div>
        <label class="toggle-row"><input type="checkbox" id="toggle-temp" checked> <i class="sq"></i> Water temperature recorders</label>
        <label class="toggle-row"><input type="checkbox" id="toggle-basin" checked> <i class="basin-key"></i> Basin boundary</label>
        <label class="toggle-row"><input type="checkbox" id="toggle-sub" checked> <i class="basin-key sub"></i> Tributary subwatersheds</label>
      </div>
      <ol id="map-list"></ol>
    </aside>
  </div>
</main>
""" + FOOT + """<script src="assets/leaflet/leaflet.js"></script>
<script src="assets/map.js"></script>
</body></html>
"""


def temperature_index_page(cfg):
    return head("Snoqualmie River Basin Water Temperature Recorders", "") + nav(cfg, "") + """<main>
  <h1>Snoqualmie River Basin Water Temperature Recorders</h1>
  <p class="lede">Latest daily mean water temperature at each King County recorder, compared with the long-term median
  for this month. Temperature recorders are downloaded in the field a few times a year, so many sites update in batches. The three gauges that update daily are 21A Griffin Creek, 22A Harris Creek, and 05A Cherry Creek.</p>
  <p class="map-link"><a href="index.html">Map Showing Locations of Each Gauge and the Basin Boundaries &rarr;</a></p>
  <p class="map-link"><a href="streamflow.html">River Stream Flow Gauges &rarr;</a></p>
  <div id="cards" class="cards" data-kind="temp" data-src="data/temp/index.json" data-combined='""" + html.escape(json.dumps(COMBINED)) + """' aria-live="polite"><p>Loading…</p></div>
</main>
""" + FOOT_TEMP + """<script src="assets/home.js"></script>
</body></html>
"""


def combined_page(cfg, grp):
    slug = COMBINED[grp]
    sites = [{"slug": t["slug"], "code": t["code"], "short": t["short"]} for t in combined_sites(cfg, grp)]
    names = ", ".join(t["code"] for t in sites)
    return head(f"{grp} combined water temperature | {cfg['basin']}", "../") + nav(cfg, "../", "combined-" + slug) + f"""<main id="combined" data-sites='{html.escape(json.dumps(sites))}'>
  <p class="crumb"><a href="../temperature.html">All temperature gauges</a> / {html.escape(grp)}</p>
  <h1>{html.escape(grp)}: combined water temperature</h1>
  <p class="lede">Daily or monthly mean water temperature at every King County recorder on the {html.escape(grp)}, listed upstream to downstream ({html.escape(names)}). Click a name in the legend to hide or show that recorder.</p>
  <p id="error" class="note warn" hidden></p>

  <section class="panel">
    <div class="panel-head">
      <h2>Water temperature</h2>
      <div class="controls">
        <span role="group" aria-label="Values"><button data-view="daily" aria-pressed="true">Daily mean</button><button data-view="monthly">Monthly mean</button></span>
        <span role="group" aria-label="Time range"><button data-range="31">1 month</button><button data-range="365" aria-pressed="true">1 year</button><button data-range="1095">3 years</button><button data-range="all">All</button><button data-range="custom">Pick dates</button></span>
      </div>
    </div>
    <div class="controls custom-range" id="custom-range" hidden>
      <label>Start <input type="date" id="range-from"></label>
      <label>End <input type="date" id="range-to"></label>
    </div>
    <div class="chart-box tall"><canvas id="combined-chart" aria-label="Combined water temperature chart for the {html.escape(grp)}"></canvas></div>
    <p class="hint" id="combined-hint"></p>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Recorders</h2></div>
    <div class="table-wrap"><table id="site-table"></table></div>
  </section>
</main>
""" + FOOT_TEMP + f"""<script src="{CHART_JS}"></script>
<script src="../assets/combined.js"></script>
</body></html>
"""


def temp_page(cfg, t):
    return head(f"{t['short']} water temperature | {cfg['basin']}", "../") + nav(cfg, "../", t["slug"]) + f"""<main id="gauge" data-slug="{t['slug']}">
  <p class="crumb"><a href="../temperature.html">All temperature gauges</a> / {html.escape(t['group'])}</p>
  <h1>{html.escape(t['name'])}: water temperature</h1>
  <p class="lede">King County site {html.escape(t['code'])} <span id="source-link"></span></p>
  <p id="note" class="note" hidden></p>
  <p id="error" class="note warn" hidden></p>

  <section class="tiles" id="tiles"></section>

  <section class="panel">
    <div class="panel-head">
      <h2>Water temperature</h2>
      <div class="controls">
        <span role="group" aria-label="Values"><button data-view="daily" aria-pressed="true">Daily mean</button><button data-view="monthly">Monthly mean</button></span>
        <span role="group" aria-label="Time range"><button data-range="31">1 month</button><button data-range="365" aria-pressed="true">1 year</button><button data-range="1095">3 years</button><button data-range="all">All</button><button data-range="custom">Pick dates</button></span>
      </div>
    </div>
    <div class="controls custom-range" id="custom-range" hidden>
      <label>Start <input type="date" id="range-from"></label>
      <label>End <input type="date" id="range-to"></label>
    </div>
    <div class="chart-box"><canvas id="daily-chart" aria-label="Water temperature chart"></canvas></div>
    <p class="hint" id="daily-hint"></p>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Seasonal pattern: monthly mean temperature</h2>
      <div class="controls"><label>Year <select id="year-pick"></select></label></div></div>
    <div class="chart-box"><canvas id="monthly-chart" aria-label="Monthly mean temperature by month chart"></canvas></div>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>January, annual and August mean temperature by year</h2></div>
    <div class="chart-box short"><canvas id="annual-chart" aria-label="January, annual and August mean temperature chart"></canvas></div>
    <p class="hint">Annual mean is shown only for years with all 12 months of data.</p>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Monthly statistics</h2></div>
    <div class="table-wrap"><table id="stats-table"></table></div>
  </section>

  <details class="panel">
    <summary><h2>Monthly mean temperature table (°F)</h2></summary>
    <p class="hint">{"Values from the temperature workbook, replaced by King County daily data where a full month is available." if not t.get("added") else "Calculated from King County daily data; months with fewer than 90% of days recorded are shown in grey italics."} <a id="csv-link" download>Download daily values (CSV)</a></p>
    <div class="table-wrap"><table id="monthly-table"></table></div>
  </details>

  <details class="panel" id="daily-table-panel">
    <summary><h2>Daily mean temperature table (°F)</h2></summary>
    <div class="panel-head"><p class="hint">Daily mean water temperature for one year, by day of month. Provisional values are shown in grey italics. <a id="csv-link-2" download>Download all daily values (CSV)</a></p>
      <div class="controls"><label>Year <select id="daily-year"></select></label></div></div>
    <div class="table-wrap"><table id="daily-table" class="daily-table"></table></div>
  </details>
</main>
""" + FOOT_TEMP + f"""<script src="{CHART_JS}"></script>
<script src="../assets/temp.js"></script>
</body></html>
"""


def gauge_page(cfg, g):
    sub = f"{g['owner']} gauge {g['site_id']}"
    return head(f"{g['short']} | {cfg['basin']} flows", "../") + nav(cfg, "../", g["slug"]) + f"""<main id="gauge" data-slug="{g['slug']}">
  <p class="crumb"><a href="../streamflow.html">All gauges</a> / {html.escape(g['group'])}</p>
  <h1>{html.escape(g['name'])}</h1>
  <p class="lede">{html.escape(sub)} <span id="source-link"></span></p>
  <p id="note" class="note" hidden></p>
  <p id="error" class="note warn" hidden></p>

  <section class="tiles" id="tiles"></section>

  <section class="panel">
    <div class="panel-head">
      <h2>Daily mean flow</h2>
      <div class="controls" role="group" aria-label="Time range">
        <button data-range="90">90 days</button><button data-range="365" aria-pressed="true">1 year</button><button data-range="1095">3 years</button><button data-range="all">All daily</button>
        <label class="toggle"><input type="checkbox" id="logscale"> Log scale</label>
      </div>
    </div>
    <div class="chart-box"><canvas id="daily-chart" aria-label="Daily mean flow chart"></canvas></div>
    <p class="hint" id="daily-hint"></p>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Monthly mean flow by month</h2>
      <div class="controls"><label>Compare year <select id="year-pick"></select></label></div></div>
    <div class="chart-box"><canvas id="monthly-chart" aria-label="Monthly mean flow by month chart"></canvas></div>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Annual mean flow</h2></div>
    <div class="chart-box short"><canvas id="annual-chart" aria-label="Annual mean flow chart"></canvas></div>
    <p class="hint">Calendar years with all 12 months of data.</p>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Monthly statistics</h2></div>
    <div class="table-wrap"><table id="stats-table"></table></div>
  </section>

  <details class="panel">
    <summary><h2>Monthly mean flow table (cfs)</h2></summary>
    <p class="hint">Values from the workbook, replaced by agency daily data where a full month is available. <a id="csv-link" download>Download daily values (CSV)</a></p>
    <div class="table-wrap"><table id="monthly-table"></table></div>
  </details>
</main>
""" + FOOT + f"""<script src="{CHART_JS}"></script>
<script src="../assets/gauge.js"></script>
</body></html>
"""


def bust_cache(html_text, site):
    """Add ?v=<content hash> to local CSS/JS links so browsers pick up changes right away."""
    import hashlib, re
    def repl(m):
        attr, path = m.group(1), m.group(2)
        f = site / re.sub(r"^(\.\./)+", "", path)
        if not f.exists():
            return m.group(0)
        h = hashlib.sha1(f.read_bytes()).hexdigest()[:8]
        return f'{attr}="{path}?v={h}"'
    return re.sub(r'(src|href)="((?:\.\./)?assets/[^"?]+\.(?:js|css))"', repl, html_text)


def main():
    cfg = json.loads((ROOT / "gauges.json").read_text())
    site = ROOT / "site"
    (site / "gauges").mkdir(parents=True, exist_ok=True)
    (site / "streamflow.html").write_text(bust_cache(index_page(cfg), site))
    (site / "index.html").write_text(bust_cache(map_page(cfg), site))
    # Old map address forwards to the new home page.
    (site / "map.html").write_text('<!DOCTYPE html><meta charset="utf-8"><title>Map</title>'
                                   '<meta http-equiv="refresh" content="0; url=index.html">'
                                   '<link rel="canonical" href="index.html"><a href="index.html">Map</a>\n')
    (site / "temperature.html").write_text(bust_cache(temperature_index_page(cfg), site))
    (site / "temperature").mkdir(exist_ok=True)
    for t in cfg.get("temperature_sites", []):
        (site / "temperature" / f"{t['slug']}.html").write_text(bust_cache(temp_page(cfg, t), site))
    for grp in COMBINED:
        if combined_sites(cfg, grp):
            (site / "temperature" / f"combined-{COMBINED[grp]}.html").write_text(bust_cache(combined_page(cfg, grp), site))
    for g in cfg["gauges"]:
        (site / "gauges" / f"{g['slug']}.html").write_text(bust_cache(gauge_page(cfg, g), site))
    print(f"wrote index, map + {len(cfg['gauges'])} gauge pages")


if __name__ == "__main__":
    main()
