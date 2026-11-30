"""Offline tests for the fetch/parse logic (no network). Run: python -m pytest tests -q"""
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import update  # noqa: E402


class Resp:
    def __init__(self, json=None, text="", content=b"", ctype="text/html"):
        self._json, self.text, self.content = json, text, content or text.encode()
        self.headers = {"content-type": ctype}
        self.status_code = 200

    def json(self):
        return self._json

    def raise_for_status(self):
        pass


class FakeSession:
    def __init__(self, responses):
        self.responses, self.calls = list(responses), []

    def request(self, method, url, **kw):
        self.calls.append((method, url, kw))
        return self.responses.pop(0)


def feat(t, v, status="Provisional", q=None):
    return {"properties": {"time": t, "value": v, "approval_status": status, "qualifier": q}}


def test_usgs_pagination_and_flags():
    page1 = {"features": [feat("2026-11-02", "12.5"), feat("2026-11-01", "10", "Approved", ["ICE"])],
             "links": [{"rel": "next", "href": "https://next"}]}
    page2 = {"features": [feat("2026-11-03", "9.1"), feat("2026-11-04", None)], "links": []}
    s = FakeSession([Resp(json=page1), Resp(json=page2)])
    rows = update.fetch_usgs(s, "12149000", date(2026, 11, 1), date(2026, 11, 4))
    assert rows == {"2026-11-01": (10.0, "A;ICE"), "2026-11-02": (12.5, "P"), "2026-11-03": (9.1, "P")}
    assert s.calls[0][2]["params"]["monitoring_location_id"] == "USGS-12149000"
    assert s.calls[1][1] == "https://next" and s.calls[1][2]["params"] is None


FORM = """<html><body><form action="//www.kingcounty.gov/search"><input name="q"></form>
<form method="post" action="DataDownload.aspx">
<input type="hidden" name="__VIEWSTATE" value="vs{n}"><input type="hidden" name="__EVENTVALIDATION" value="ev{n}">
<input type="hidden" name="__EVENTTARGET" value="">
<select name="ctl00$kcMasterPagePlaceHolder$SiteDropDownList"><option value="0">--</option><option value="340" {sel}>05A</option></select>
{boxes}
<select name="ctl00$kcMasterPagePlaceHolder$IntervalDropDownList"><option value="monthly">Monthly</option><option value="daily" selected>Daily</option></select>
<input type="text" name="ctl00$kcMasterPagePlaceHolder$startDate"><input type="text" name="ctl00$kcMasterPagePlaceHolder$endDate">
<input type="submit" name="ctl00$kcMasterPagePlaceHolder$DownloadContinuousDataUI" value="Download Data">
</form></body></html>"""
BOXES = """<input id="p0" type="checkbox" name="ctl00$kcMasterPagePlaceHolder$ParameterDropDownList$ParameterDropDownList_0"><label for="p0">Air Temperature</label>
<input id="p1" type="checkbox" name="ctl00$kcMasterPagePlaceHolder$ParameterDropDownList$ParameterDropDownList_1"><label for="p1">Stage(ft) and Stream Flow(cfs)</label>"""
CSV = ("Site_Code,Collect Date (local),Stage (ft),Discharge (cfs),E = Estimate; W = Warning; P = Provisional\r\n"
       "05A,11/1/2026,2.61,6.91,\r\n05A,11/2/2026,2.61,11.60,P\r\n05A,11/3/2026,2.55,,P\r\n")


def test_king_county_form_replay():
    s = FakeSession([
        Resp(text=FORM.format(n=0, sel="", boxes="")),
        Resp(text=FORM.format(n=1, sel="selected", boxes=BOXES)),
        Resp(text=FORM.format(n=2, sel="selected", boxes=BOXES)),
        Resp(content=CSV.encode("cp1252"), ctype="application/x-msdownload; charset=Windows-1252"),
    ])
    rows = update.fetch_kc(s, "340", date(2026, 11, 1), date(2026, 11, 3))
    assert rows == {"2026-11-01": (6.91, "A"), "2026-11-02": (11.6, "P")}
    site_post, box_post, dl_post = (c[2]["data"] for c in s.calls[1:])
    assert site_post["__EVENTTARGET"].endswith("SiteDropDownList") and site_post["__VIEWSTATE"] == "vs0"
    assert box_post["__EVENTTARGET"].endswith("ParameterDropDownList_1") and box_post["__VIEWSTATE"] == "vs1"
    assert dl_post["ctl00$kcMasterPagePlaceHolder$startDate"] == "2026-11-01"
    assert dl_post["ctl00$kcMasterPagePlaceHolder$ParameterDropDownList$ParameterDropDownList_1"] == "on"
    assert "ctl00$kcMasterPagePlaceHolder$ParameterDropDownList$ParameterDropDownList_0" not in dl_post
    assert dl_post["__VIEWSTATE"] == "vs2" and "q" not in dl_post


def test_monthly_from_daily_completeness():
    daily = {f"2026-10-{d:02d}": (10.0, "P") for d in range(1, 32)}
    daily.update({f"2026-09-{d:02d}": (5.0, "P") for d in range(1, 20)})   # only 19 of 30 days
    daily.update({f"2026-11-{d:02d}": (20.0, "P") for d in range(1, 27)})
    m = update.monthly_from_daily(daily, date(2026, 11, 27))
    assert m["2026-10"] == (10.0, 31, True)
    assert m["2026-09"][2] is False
    assert m["2026-11"][2] is False       # current month never complete


TEMP_BOXES = """<input id="p0" type="checkbox" name="ctl00$kcMasterPagePlaceHolder$ParameterDropDownList$ParameterDropDownList_0"><label for="p0">Water Temperature (C)</label>"""
TEMP_CSV = ("Site_Code,Collect Date (local),Water Temperature (\xb0C),E = Estimate; W = Warning; P = Provisional\r\n"
            "MS_01,1/1/2026,4.77,W,\r\nMS_01,1/2/2026,10.00,\r\n")


def test_king_county_temperature_converts_to_fahrenheit():
    s = FakeSession([
        Resp(text=FORM.format(n=0, sel="", boxes="")),
        Resp(text=FORM.format(n=1, sel="selected", boxes=TEMP_BOXES)),
        Resp(text=FORM.format(n=2, sel="selected", boxes=TEMP_BOXES)),
        Resp(content=TEMP_CSV.encode("cp1252"), ctype="application/x-msdownload; charset=Windows-1252"),
    ])
    rows = update.fetch_kc(s, "2003", date(2026, 1, 1), date(2026, 1, 2), kind="temp")
    assert rows == {"2026-01-01": (40.59, "W"), "2026-01-02": (50.0, "A")}
