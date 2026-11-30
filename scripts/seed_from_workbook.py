"""Seed monthly flow history for each gauge from the Snoqualmie basin workbook.

Usage:  python scripts/seed_from_workbook.py "Snoq Basin Flow Data.xlsx" ["Snoq Basin Water Temp Data.xlsx"]

Writes data/seed/<slug>.json with the monthly mean flows (cfs) from each gauge's
sheet, plus gauge facts from the Summary sheet and instream flow targets from the
Instream sheet. Run it again whenever the workbook changes; the daily update job
never edits these files.
"""
import json
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent


def clean(v):
    if isinstance(v, float):
        return round(v, 3)
    return v


def monthly_table(ws):
    """Return {"YYYY-MM": cfs} from the first Year/Jan..Dec table on a sheet."""
    rows = list(ws.iter_rows(values_only=True))
    start = None
    for i, r in enumerate(rows):
        if r and isinstance(r[0], str) and r[0].strip().upper() == "YEAR" and len(r) > 12 \
                and str(r[1]).strip().lower().startswith("jan"):
            start = i + 1
            break
    if start is None:
        raise ValueError(f"No YEAR table on sheet {ws.title}")
    out = {}
    for r in rows[start:]:
        first = r[0] if r else None
        if isinstance(first, str):          # Median / Average / ... ends the table
            break
        if not isinstance(first, (int, float)) or not (1900 < first < 2100):
            continue                        # blank or note row (e.g. "Switch to station")
        year = int(first)
        for m in range(1, 13):
            v = r[m] if len(r) > m else None
            if isinstance(v, (int, float)) and v > 0:
                out[f"{year}-{m:02d}"] = clean(float(v))   # later rows win (NF Tolt 2016)
    return out


def summary_facts(wb):
    ws = wb["Summary"]
    facts = {}
    header_seen = False
    for r in ws.iter_rows(values_only=True):
        if r and r[0] == "Flow Gauge":
            header_seen = True
            continue
        if header_seen and r and isinstance(r[0], str):
            facts[r[0].strip()] = {
                "owner": r[1],
                "install_year": r[6],
                "elevation_ft_navd88": r[7],
            }
    return facts


def instream_targets(wb):
    ws = wb["Instream"]
    rows = [r for r in ws.iter_rows(values_only=True) if any(v is not None for v in r)]
    head, sub = rows[0], rows[1]
    cols = {}
    for i, h in enumerate(head):
        if isinstance(h, str) and h != "Date":
            label = (sub[i] or "").strip().lower() if isinstance(sub[i], str) else ""
            cols[h.strip()] = {"normal": i}
            nxt = i + 1
            if label == "normal" and nxt < len(sub) and isinstance(sub[nxt], str) \
                    and sub[nxt].strip().lower() == "critical":
                cols[h.strip()]["critical"] = nxt
    out = {}
    for name, idx in cols.items():
        steps = []
        for r in rows[2:]:
            d = r[0]
            if d is None or not hasattr(d, "month"):
                continue
            step = {"from": f"{d.month:02d}-{d.day:02d}", "normal": r[idx["normal"]]}
            if "critical" in idx:
                step["critical"] = r[idx["critical"]]
            steps.append(step)
        out[name] = steps
    return out


def main(xlsx):
    cfg = json.loads((ROOT / "gauges.json").read_text())
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    facts = summary_facts(wb)
    instream = instream_targets(wb)
    out_dir = ROOT / "data" / "seed"
    out_dir.mkdir(parents=True, exist_ok=True)
    for g in cfg["gauges"]:
        monthly = monthly_table(wb[g["sheet"]])
        seed = {
            "slug": g["slug"],
            "source_sheet": g["sheet"],
            "facts": facts.get(g.get("summary_key", ""), {}),
            "instream": instream.get(g.get("instream", ""), []),
            "monthly": dict(sorted(monthly.items())),
        }
        (out_dir / f"{g['slug']}.json").write_text(json.dumps(seed, indent=1, default=str))
        keys = sorted(monthly)
        print(f"{g['slug']:28s} {len(keys):4d} months  {keys[0] if keys else '-'} .. {keys[-1] if keys else '-'}")


def temp_facts(wb):
    """Site facts from the temperature workbook's Summary sheet."""
    facts, seen = {}, False
    for r in wb["Summary"].iter_rows(values_only=True):
        if r and r[0] == "Site":
            seen = True
            continue
        if seen and r and isinstance(r[0], str) and r[1]:
            facts[r[0].strip()] = {
                "tributary": r[1],
                "elevation_ft": r[2] if isinstance(r[2], (int, float)) else None,
                "headwater_elevation_ft": r[3] if isinstance(r[3], (int, float)) else None,
                "confluence": r[4],
            }
    return facts


def main_temperature(xlsx):
    cfg = json.loads((ROOT / "gauges.json").read_text())
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    facts = temp_facts(wb)
    out_dir = ROOT / "data" / "seed" / "temp"
    out_dir.mkdir(parents=True, exist_ok=True)
    for t in cfg["temperature_sites"]:
        monthly = monthly_table(wb[t["sheet"]])   # monthly mean water temperature, deg F
        seed = {"slug": t["slug"], "source_sheet": t["sheet"], "facts": facts.get(t["code"], {}),
                "instream": [], "monthly": dict(sorted(monthly.items()))}
        (out_dir / f"{t['slug']}.json").write_text(json.dumps(seed, indent=1, default=str))
        keys = sorted(monthly)
        print(f"{t['slug']:20s} {len(keys):4d} months  {keys[0] if keys else '-'} .. {keys[-1] if keys else '-'}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ROOT / "Snoq Basin Flow Data.xlsx")
    if len(sys.argv) > 2:
        main_temperature(sys.argv[2])
