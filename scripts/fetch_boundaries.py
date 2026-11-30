"""Download watershed boundaries for the map from the USGS Watershed Boundary Dataset (WBD).

Writes
  site/data/snoqualmie-basin.geojson      HUC-8 17110010 (Snoqualmie)
  site/data/snoqualmie-subbasins.geojson  the 23 HUC-12 subwatersheds inside it
                                          (Tokul, Raging, Griffin, Cherry, Taylor, Pratt, Tolt forks, ...)

Boundaries rarely change, so the daily job only runs this when a file is missing
(--if-missing). Run it by hand to refresh them.
"""
import argparse
import json
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
WBD = "https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/{layer}/query"
HUC8 = "17110010"
LAYERS = {  # file name -> (WBD layer id, HUC field)
    "snoqualmie-basin.geojson": (4, "huc8"),
    "snoqualmie-subbasins.geojson": (6, "huc12"),
}


def fetch(layer, field):
    params = {
        "where": f"{field} LIKE '{HUC8}%'",
        "outFields": f"{field},name,areasqkm",
        "returnGeometry": "true",
        "outSR": "4326",
        "maxAllowableOffset": "0.0015",   # ~100 m simplification keeps files small
        "geometryPrecision": "5",
        "f": "geojson",
    }
    r = requests.get(WBD.format(layer=layer), params=params, timeout=120,
                     headers={"User-Agent": "snoq-gauge-site/1.0"})
    r.raise_for_status()
    gj = r.json()
    if not gj.get("features"):
        raise RuntimeError(f"WBD layer {layer} returned no features: {str(gj)[:200]}")
    for f in gj["features"]:
        p = f["properties"]
        p["area_sq_mi"] = round(p.pop("areasqkm", 0) * 0.386102, 1)
        p["huc"] = p.pop(field)
    gj["features"].sort(key=lambda f: f["properties"]["huc"])
    return gj


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--if-missing", action="store_true", help="only fetch files that don't exist yet")
    a = ap.parse_args()
    out = ROOT / "site" / "data"
    out.mkdir(parents=True, exist_ok=True)
    for name, (layer, field) in LAYERS.items():
        path = out / name
        if a.if_missing and path.exists():
            print(f"{name}: present, skipped")
            continue
        gj = fetch(layer, field)
        path.write_text(json.dumps(gj, separators=(",", ":")))
        print(f"{name}: {len(gj['features'])} features, {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
