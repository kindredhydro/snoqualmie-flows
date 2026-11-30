"""Daily update: pull daily mean discharge for every gauge and rebuild site data.

Usage:
  python scripts/update.py                 # refresh the last 60 days for every gauge
  python scripts/update.py --backfill      # (re)download everything since daily_start
  python scripts/update.py --only tolt-river --days 10
  python scripts/update.py --offline       # skip downloads, just rebuild site/data

Sources
  USGS gauges   USGS Water Data OGC API, collection "daily", parameter 00060
                (discharge), statistic 00003 (daily mean).
  King County   green2.kingcounty.gov/hydrology DataDownload.aspx, "Stage and
                Stream Flow" or "Water Temperature", daily interval (an ASP.NET form,
                so we replay it). Water temperature is converted from deg C to deg F.

Stored data
  data/daily/<slug>.csv        date,cfs,flag  (flag: A approved, P provisional, E estimate, ...)
  data/daily/temp/<slug>.csv   date,degf,flag (water temperature sites)
  site/data/<slug>.json        what each flow gauge page loads; site/data/temp/ for temperature
  site/data/index.json         what the home page loads; site/data/temp/index.json for temperature

A failure on one gauge is logged and skipped; the rest still update. The script
exits non-zero only if every gauge failed, so one flaky source can't block the site.
"""
import argparse
import csv
import io
import json
import os
import sys
import time
from calendar import monthrange
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
TZ = ZoneInfo("America/Los_Angeles")
UA = "snoq-gauge-site/1.0 (daily flow summary; github actions)"
USGS_URL = "https://api.waterdata.usgs.gov/ogcapi/v1/collections/daily/items"
KC_URL = "https://green2.kingcounty.gov/hydrology/DataDownload.aspx"
KC_PREFIX = "ctl00$kcMasterPagePlaceHolder$"


# ----------------------------------------------------------------------------- fetch
def http(session, method, url, **kw):
    """Request with a few retries and backoff (USGS returns 429 when busy)."""
    for attempt in range(5):
        try:
            r = session.request(method, url, timeout=120, **kw)
            if r.status_code in (429, 500, 502, 503, 504):
                raise requests.HTTPError(f"HTTP {r.status_code}", response=r)
            r.raise_for_status()
            return r
        except (requests.ConnectionError, requests.Timeout, requests.HTTPError) as e:
            if attempt == 4:
                raise
            wait = 5 * (2 ** attempt)
            print(f"    retry in {wait}s ({e})")
            time.sleep(wait)


def fetch_usgs(session, site_id, start, end):
    params = {
        "f": "json",
        "monitoring_location_id": f"USGS-{site_id}",
        "parameter_code": "00060",
        "statistic_id": "00003",
        "time": f"{start.isoformat()}/{end.isoformat()}",
        "limit": "10000",
    }
    headers = {}
    if os.environ.get("USGS_API_KEY"):
        headers["X-Api-Key"] = os.environ["USGS_API_KEY"]
    rows = {}
    url, first = USGS_URL, True
    while url:
        r = http(session, "GET", url, params=params if first else None, headers=headers)
        j = r.json()
        first = False
        for f in j.get("features", []):
            p = f["properties"]
            if p.get("value") in (None, ""):
                continue
            flag = "A" if (p.get("approval_status") or "").lower().startswith("approved") else "P"
            q = p.get("qualifier")
            if q:
                flag += ";" + ",".join(q) if isinstance(q, list) else ";" + str(q)
            rows[p["time"][:10]] = (float(p["value"]), flag)
        url = next((l["href"] for l in j.get("links", []) if l.get("rel") == "next"), None)
    return rows


def _form_fields(html):
    soup = BeautifulSoup(html, "html.parser")
    form = next(f for f in soup.find_all("form") if (f.get("action") or "").endswith("DataDownload.aspx"))
    fields = {}
    for el in form.find_all(["input", "select"]):
        name = el.get("name")
        if not name or el.get("type") in ("submit", "checkbox", "button", "image"):
            continue
        if el.name == "select":
            opt = el.find("option", selected=True) or el.find("option")
            fields[name] = opt.get("value") if opt else ""
        else:
            fields[name] = el.get("value", "")
    return soup, fields


KC_PARAMS = {  # kind -> (checkbox label match, value column in the CSV, flag column)
    "flow": ("stream flow", 3, 4),
    "temp": ("water temperature", 2, 3),
}


def fetch_kc(session, gid, start, end, kind="flow"):
    """Replay the King County Multi-Parameter Data form and parse the CSV it returns."""
    label_match, vcol, fcol = KC_PARAMS[kind]
    r = http(session, "GET", KC_URL)
    _, fields = _form_fields(r.text)
    # 1) pick the site (autopostback fills the parameter list)
    fields[KC_PREFIX + "SiteDropDownList"] = gid
    fields["__EVENTTARGET"] = KC_PREFIX + "SiteDropDownList"
    r = http(session, "POST", KC_URL, data=fields)
    soup, fields = _form_fields(r.text)
    flow_box = None
    for cb in soup.find_all("input", type="checkbox"):
        label = soup.find("label", attrs={"for": cb.get("id")})
        if label and label_match in label.get_text().lower():
            flow_box = cb.get("name")
    if not flow_box:
        raise RuntimeError(f"King County site {gid} has no '{label_match}' parameter")
    # 2) tick the parameter checkbox (autopostback)
    fields[flow_box] = "on"
    fields["__EVENTTARGET"] = flow_box
    r = http(session, "POST", KC_URL, data=fields)
    _, fields = _form_fields(r.text)
    # 3) download daily values
    fields.update({
        flow_box: "on",
        "__EVENTTARGET": "",
        KC_PREFIX + "IntervalDropDownList": "daily",
        KC_PREFIX + "startDate": start.isoformat(),
        KC_PREFIX + "endDate": end.isoformat(),
        KC_PREFIX + "DownloadContinuousDataUI": "Download Data",
    })
    r = http(session, "POST", KC_URL, data=fields)
    if "html" in r.headers.get("content-type", ""):
        soup = BeautifulSoup(r.text, "html.parser")
        info = soup.find(id="ctl00_kcMasterPagePlaceHolder_InfoLabel")
        msg = info.get_text(strip=True) if info else "no CSV returned"
        if "no data" in msg.lower():
            return {}
        raise RuntimeError(f"King County download failed: {msg}")
    rows = {}
    reader = csv.reader(io.StringIO(r.content.decode("cp1252", errors="replace")))
    next(reader, None)  # header
    for rec in reader:
        if len(rec) <= vcol or not rec[vcol].strip():
            continue
        try:
            d = datetime.strptime(rec[1].strip().split(" ")[0], "%m/%d/%Y").date()
            v = float(rec[vcol])
        except ValueError:
            continue
        if kind == "temp":
            v = round(v * 9 / 5 + 32, 2)
        flag = (rec[fcol].strip() if len(rec) > fcol else "") or "A"
        rows[d.isoformat()] = (v, flag)
    return rows


# ----------------------------------------------------------------------------- storage
VALUE_COL = {"": "cfs", "temp": "degf"}


def read_daily(slug, sub=""):
    p = ROOT / "data" / "daily" / sub / f"{slug}.csv"
    rows = {}
    if p.exists():
        with p.open() as f:
            for rec in csv.DictReader(f):
                rows[rec["date"]] = (float(rec[VALUE_COL[sub]]), rec["flag"])
    return rows


def write_daily(slug, rows, sub=""):
    p = ROOT / "data" / "daily" / sub / f"{slug}.csv"
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", VALUE_COL[sub], "flag"])
        for d in sorted(rows):
            v, flag = rows[d]
            w.writerow([d, f"{v:g}", flag])


# ----------------------------------------------------------------------------- build
def monthly_from_daily(daily, today):
    """Monthly means from daily values. Returns {YYYY-MM: (mean, n_days, complete)}."""
    by_month = {}
    for d, (v, _) in daily.items():
        by_month.setdefault(d[:7], []).append(v)
    out = {}
    for ym, vals in by_month.items():
        y, m = int(ym[:4]), int(ym[5:])
        days = monthrange(y, m)[1]
        ended = date(y, m, days) < today
        complete = ended and len(vals) >= 0.9 * days
        out[ym] = (round(sum(vals) / len(vals), 3), len(vals), complete)
    return out


def build_site_data(cfg, today, status, sub=""):
    gauges = cfg["temperature_sites"] if sub == "temp" else cfg["gauges"]
    out_dir = ROOT / "site" / "data" / sub
    out_dir.mkdir(parents=True, exist_ok=True)
    index = []
    for g in gauges:
        seed = json.loads((ROOT / "data" / "seed" / sub / f"{g['slug']}.json").read_text())
        daily = read_daily(g["slug"], sub)
        monthly = {k: {"v": v, "src": "workbook"} for k, v in seed["monthly"].items()}
        partial = None
        for ym, (mean, n, complete) in monthly_from_daily(daily, today).items():
            if complete:
                monthly[ym] = {"v": mean, "src": g["owner"]}
            elif ym == today.strftime("%Y-%m"):
                partial = {"month": ym, "v": mean, "days": n}
            elif ym not in monthly:
                monthly[ym] = {"v": mean, "src": g["owner"], "days": n, "incomplete": True}
        daily_list = [[d, daily[d][0], daily[d][1]] for d in sorted(daily)]
        latest = daily_list[-1] if daily_list else None
        page = {
            "kind": "temp" if sub == "temp" else "flow",
            "gauge": g,
            "facts": seed.get("facts", {}),
            "instream": seed.get("instream", []),
            "monthly": dict(sorted(monthly.items())),
            "current_month_partial": partial,
            "daily": daily_list,
            "updated": status.get(g["slug"], {}).get("updated"),
            "last_error": status.get(g["slug"], {}).get("error"),
        }
        (out_dir / f"{g['slug']}.json").write_text(json.dumps(page, separators=(",", ":")))
        src_csv = ROOT / "data" / "daily" / sub / f"{g['slug']}.csv"
        if src_csv.exists():   # downloadable copy for the page's CSV link
            (out_dir / "daily").mkdir(exist_ok=True)
            (out_dir / "daily" / src_csv.name).write_bytes(src_csv.read_bytes())
        # median of this calendar month across all years, for the home-page "% of normal"
        mm = today.strftime("%m")
        hist = sorted(x["v"] for k, x in monthly.items() if k[5:] == mm and k[:4] != str(today.year))
        median = hist[len(hist) // 2] if len(hist) % 2 else (sum(hist[len(hist)//2-1:len(hist)//2+1]) / 2 if hist else None)
        recent = [r[1] for r in daily_list[-7:]]
        index.append({
            "slug": g["slug"], "name": g["name"], "short": g["short"], "owner": g["owner"], "flow_slug": g.get("flow_slug"),
            "site_id": g["site_id"], "group": g["group"], "intermittent": g.get("intermittent", False),
            "lat": g.get("lat"), "lon": g.get("lon"), "drainage_sq_mi": g.get("drainage_sq_mi"),
            "latest": latest, "avg7": round(sum(recent) / len(recent), 2) if recent else None,
            "month_median": median,
            "latest_month": next(([k, x["v"]] for k, x in sorted(monthly.items(), reverse=True) if not x.get("incomplete")), None),
            "spark": [[r[0], r[1]] for r in daily_list[-90:]],
            "error": page["last_error"],
        })
    (out_dir / "index.json").write_text(json.dumps({
        "basin": cfg["basin"], "generated": datetime.now(TZ).isoformat(timespec="minutes"),
        "gauges": index}, separators=(",", ":")))


# ----------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true", help="download from daily_start")
    ap.add_argument("--days", type=int, default=60, help="days to refresh (default 60)")
    ap.add_argument("--only", nargs="*", help="gauge slugs to update")
    ap.add_argument("--offline", action="store_true", help="rebuild site data only")
    a = ap.parse_args()

    cfg = json.loads((ROOT / "gauges.json").read_text())
    today = datetime.now(TZ).date()
    end = today - timedelta(days=1)          # only whole days
    status_path = ROOT / "data" / "status.json"
    status = json.loads(status_path.read_text()) if status_path.exists() else {}

    ok = failed = 0
    datasets = [("", cfg["gauges"], cfg["daily_start"], a.days),
                # temperature recorders are downloaded in the field a few times a year,
                # so look further back on each run to pick up new batches
                ("temp", cfg.get("temperature_sites", []), cfg.get("temperature_daily_start", cfg["daily_start"]), max(a.days, 200))]
    if not a.offline:
        session = requests.Session()
        session.headers["User-Agent"] = UA
        for sub, gauges, daily_start, days in datasets:
          for g in gauges:
            if a.only and g["slug"] not in a.only:
                continue
            daily = read_daily(g["slug"], sub)
            if a.backfill or not daily:
                start = date.fromisoformat(daily_start)
            else:
                start = end - timedelta(days=days)
            print(f"{g['slug']}: {g['owner']} {g['site_id']} {start}..{end}")
            try:
                if sub == "temp":
                    new = fetch_kc(session, g["kc_gid"], start, end, kind="temp")
                elif g["owner"] == "USGS":
                    new = fetch_usgs(session, g["site_id"], start, end)
                else:
                    new = fetch_kc(session, g["kc_gid"], start, end)
                new = {d: v for d, v in new.items() if d <= end.isoformat()}
                daily.update(new)
                write_daily(g["slug"], daily, sub)
                status[g["slug"]] = {"updated": datetime.now(TZ).isoformat(timespec="minutes"),
                                     "error": None, "rows_fetched": len(new),
                                     "last_date": max(daily) if daily else None}
                print(f"    {len(new)} days fetched, latest {max(new) if new else '-'}")
                ok += 1
            except Exception as e:  # keep going; record the problem on the page
                status.setdefault(g["slug"], {})["error"] = f"{datetime.now(TZ):%Y-%m-%d}: {e}"
                print(f"    FAILED: {e}", file=sys.stderr)
                failed += 1
        status_path.write_text(json.dumps(status, indent=1, sort_keys=True))

    build_site_data(cfg, today, status)
    if cfg.get("temperature_sites"):
        build_site_data(cfg, today, status, "temp")
    print(f"done: {ok} updated, {failed} failed")
    if failed and not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
