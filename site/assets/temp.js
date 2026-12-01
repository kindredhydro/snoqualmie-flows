// Water temperature gauge page. Data: ../data/temp/<slug>.json (monthly means in deg F,
// seeded from the temperature workbook, plus daily means from King County).
(function () {
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const root = document.getElementById("gauge");
  const slug = root.dataset.slug;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmt = (v) => v == null || isNaN(v) ? "–" : v.toFixed(1);
  const sgn = (v) => v == null || isNaN(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(1);
  const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  // insert empty days so periods with no data show as gaps on the chart
  const fillDays = (rows, start, end) => {
    start = start || (rows[0] && rows[0][0]); end = end || (rows.length && rows[rows.length - 1][0]);
    if (!start || !end) return rows;
    const out = [], have = new Map(rows.map((r) => [r[0], r]));
    const d = new Date(start + "T12:00:00Z");
    for (let k = start; k <= end; d.setUTCDate(d.getUTCDate() + 1), k = d.toISOString().slice(0, 10)) out.push(have.get(k) || [k, null, ""]);
    return out;
  };
  const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const FLAG = { A: "", P: "provisional", E: "estimated", W: "warning" };
  const flagText = (f) => (f || "").split("").map((c) => FLAG[c] != null ? FLAG[c] : c).filter(Boolean).join(", ");
  const UNIT = "°F";

  const crosshair = {
    id: "crosshair",
    afterDraw(chart) {
      const a = chart.tooltip && chart.tooltip.getActiveElements();
      if (!a || !a.length || chart.config.type !== "line") return;
      const x = a[0].element.x, { top, bottom } = chart.chartArea, ctx = chart.ctx;
      ctx.save(); ctx.strokeStyle = css("--ref-2"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
    },
  };

  // legend sample: a short line drawn with the dataset's colour and dash pattern
  function swatch(d) {
    const r = window.devicePixelRatio || 1, w = 36, h = 10, c = document.createElement("canvas");
    c.width = w * r; c.height = h * r; c.style.width = w + "px"; c.style.height = h + "px";
    const x = c.getContext("2d"); x.scale(r, r);
    x.strokeStyle = d.borderColor; x.lineWidth = Math.max(2, d.borderWidth || 2);
    x.setLineDash(d.borderDash ? [5, 4] : []);
    x.beginPath(); x.moveTo(1, h / 2); x.lineTo(w - 1, h / 2); x.stroke();
    return c;
  }
  function baseOptions(yTitle) {
    const text = css("--text-secondary"), grid = css("--grid");
    return {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", align: "start", labels: { color: css("--text-primary"), usePointStyle: true, pointStyleWidth: 40, padding: 14, generateLabels: (chart) =>
          Chart.defaults.plugins.legend.labels.generateLabels(chart).map((it) => ({ ...it, pointStyle: swatch(chart.data.datasets[it.datasetIndex]) })) } },
        tooltip: { backgroundColor: css("--surface-1"), titleColor: css("--text-primary"), bodyColor: css("--text-primary"),
          borderColor: css("--border"), borderWidth: 1, padding: 8,
          callbacks: { label: (c) => c.parsed.y == null ? null : ` ${c.dataset.label}: ${fmt(c.parsed.y)} ${UNIT}` } },
      },
      scales: {
        x: { ticks: { color: text, maxRotation: 0, autoSkipPadding: 18 }, grid: { display: false }, border: { color: grid } },
        y: { title: { display: true, text: yTitle, color: text }, ticks: { color: text, callback: (v) => Math.round(v) },
             grid: { color: grid }, border: { display: false } },
      },
    };
  }

  fetch(`../data/temp/${slug}.json`, { cache: "no-cache" }).then((r) => r.json()).then(render).catch((e) => {
    const el = document.getElementById("error"); el.hidden = false; el.textContent = `Could not load data: ${e.message}`;
  });

  function render(D) {
    const g = D.gauge;
    const today = new Date();
    const curYear = today.getFullYear(), curMonth = today.getMonth() + 1;
    const ymNow = `${curYear}-${String(curMonth).padStart(2, "0")}`;

    document.getElementById("source-link").innerHTML =
      `· <a href="https://green2.kingcounty.gov/hydrology/SummaryDataGraphs.aspx?G_ID=${g.kc_gid}">View at King County</a>` +
      (g.flow_slug ? ` · <a href="../gauges/${g.flow_slug}.html">Stream flow at this site</a>` : "");
    if (g.note) { const n = document.getElementById("note"); n.hidden = false; n.textContent = g.note; }
    if (D.last_error) { const n = document.getElementById("error"); n.hidden = false; n.textContent = `The latest update could not reach King County (${D.last_error}). Showing the most recent data on file.`; }
    document.getElementById("csv-link").href = `../data/temp/daily/${slug}.csv`;

    // ---- monthly structures
    const monthly = D.monthly;
    const byMonth = Array.from({ length: 12 }, () => []);
    const before2015 = Array.from({ length: 12 }, () => []);
    const since2015 = Array.from({ length: 12 }, () => []);
    const years = {};
    for (const [k, o] of Object.entries(monthly)) {
      if (o.incomplete) continue;
      const y = +k.slice(0, 4), m = +k.slice(5) - 1;
      (years[y] = years[y] || Array(12).fill(null))[m] = o.v;
      if (y === curYear && m + 1 === curMonth) continue;
      byMonth[m].push(o.v);
      (y < 2015 ? before2015 : since2015)[m].push(o.v);
    }
    const medAll = byMonth.map(median), medPre = before2015.map(median), medPost = since2015.map(median);
    const yearList = Object.keys(years).map(Number).sort((a, b) => b - a);
    const isComplete = (y, from = 0, to = 11) => years[y].slice(from, to + 1).every((v) => v != null);
    const annual = (y) => isComplete(y) ? mean(years[y]) : null;
    const mayAug = (y) => isComplete(y, 4, 7) ? mean(years[y].slice(4, 8)) : null;
    const asc = [...yearList].sort((a, b) => a - b);

    // ---- tiles
    const daily = D.daily;
    const latest = daily[daily.length - 1];
    const wk = latest ? new Date(latest[0] + "T12:00:00") : null; if (wk) wk.setDate(wk.getDate() - 6);
    const wk0 = wk ? wk.toISOString().slice(0, 10) : "";
    const last7 = daily.filter((r) => r[0] >= wk0).map((r) => r[1]);
    const mtd = daily.filter((r) => r[0].startsWith(ymNow)).map((r) => r[1]);
    const mtdMean = mean(mtd);
    const warmest = medAll.reduce((best, v, i) => v != null && (best < 0 || v > medAll[best]) ? i : best, -1);
    const tiles = [];
    tiles.push(latest
      ? { label: "Latest daily mean temperature", num: `${fmt(latest[1])} <small>${UNIT}</small>`, sub: `${fmtDate(latest[0])}${flagText(latest[2]) ? " · " + flagText(latest[2]) : ""}` }
      : { label: "Latest monthly mean", num: yearList.length ? `${fmt(monthly[Object.keys(monthly).pop()].v)} <small>${UNIT}</small>` : "–", sub: (() => { const k = Object.keys(monthly).pop(); return k ? `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}` : ""; })() });
    if (last7.length) tiles.push({ label: "7-day average", num: `${fmt(mean(last7))} <small>${UNIT}</small>`, sub: `${fmtDate(wk0)} to ${fmtDate(latest[0])}${last7.length < 7 ? ` (${last7.length} days)` : ""}` });
    if (mtdMean != null && medAll[curMonth - 1] != null)
      tiles.push({ label: `${MONTHS[curMonth - 1]} so far vs. median`, num: `${sgn(mtdMean - medAll[curMonth - 1])} <small>${UNIT}</small>`, sub: `${fmt(mtdMean)} ${UNIT} vs. median ${fmt(medAll[curMonth - 1])} ${UNIT} (${byMonth[curMonth - 1].length} years)` });
    if (warmest >= 0) tiles.push({ label: "Warmest month (median)", num: `${fmt(medAll[warmest])} <small>${UNIT}</small>`, sub: `${MONTHS[warmest]}, ${byMonth[warmest].length} years` });
    const facts = [];
    if (D.facts && D.facts.elevation_ft) facts.push(`${D.facts.elevation_ft.toLocaleString()} ft elevation`);
    if (D.facts && D.facts.headwater_elevation_ft) facts.push(`headwaters ${D.facts.headwater_elevation_ft.toLocaleString()} ft`);
    tiles.push({ label: "Record", num: `${asc[0] || "–"}<small> to ${latest ? latest[0].slice(0, 4) : asc[asc.length - 1]}</small>`, sub: facts.join(" · ") || `${Object.keys(monthly).length} months of data` });
    document.getElementById("tiles").innerHTML = tiles.map((t) => `<div class="tile"><div class="label">${t.label}</div><div class="num">${t.num}</div><div class="sub">${t.sub}</div></div>`).join("");

    // ---- main chart: daily or monthly means
    let view = "daily", range = "365", mainChart;
    const monthlySeries = Object.entries(monthly).filter(([, o]) => !o.incomplete).map(([k, o]) => [k, o.v]);
    if (D.current_month_partial) monthlySeries.push([D.current_month_partial.month, D.current_month_partial.v]);
    // custom date range: defaults to the last year on file
    const fromIn = document.getElementById("range-from"), toIn = document.getElementById("range-to");
    if (daily.length) {
      const y0 = new Date(latest[0] + "T12:00:00"); y0.setFullYear(y0.getFullYear() - 1);
      fromIn.value = y0.toISOString().slice(0, 10); toIn.value = latest[0];
      fromIn.min = toIn.min = daily[0][0]; fromIn.max = toIn.max = latest[0];
    }
    function customDates() {
      let f = fromIn.value || (daily[0] && daily[0][0]) || "1900-01-01", t = toIn.value || (latest && latest[0]) || "2999-12-31";
      if (f > t) [f, t] = [t, f];
      return [f, t];
    }
    function drawMain() {
      const hint = document.getElementById("daily-hint");
      const opts = baseOptions(`Water temperature (${UNIT})`);
      let labels, ds;
      if (view === "daily") {
        let rows = daily;
        if (range === "custom") {
          const [f, t] = customDates();
          rows = fillDays(daily.filter((r) => r[0] >= f && r[0] <= t), f, t);
        } else {
          if (range !== "all" && daily.length) {
            const cut = new Date(latest[0] + "T12:00:00"); cut.setDate(cut.getDate() - (+range));
            const c = cut.toISOString().slice(0, 10); rows = daily.filter((r) => r[0] > c);
            cut.setDate(cut.getDate() + 1);
            rows = fillDays(rows, cut.toISOString().slice(0, 10), latest[0]);
          } else rows = fillDays(rows);
        }
        labels = rows.map((r) => r[0]);
        ds = [
          { label: "Daily mean temperature", data: rows.map((r) => r[1]), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, order: 0 },
          { label: "Median monthly temperature (all years)", data: rows.map((r) => medAll[+r[0].slice(5, 7) - 1]), borderColor: "#d7261e", backgroundColor: "#d7261e", borderWidth: 1.5, pointRadius: 0, stepped: "before", order: 1 },
        ];
        opts.scales.x.ticks.callback = function (v) { const d = this.getLabelForValue(v); return d ? new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", year: rows.length > 200 ? "2-digit" : undefined, day: rows.length <= 200 ? "numeric" : undefined }) : ""; };
        opts.plugins.tooltip.callbacks.title = (items) => fmtDate(items[0].label);
        opts.plugins.tooltip.callbacks.afterTitle = (items) => { const r = rows[items[0].dataIndex]; return r ? flagText(r[2]) : ""; };
        hint.textContent = daily.length
          ? `Daily values on file: ${fmtDate(daily[0][0])} to ${fmtDate(latest[0])}. Gaps are periods when the recorder was not logging. King County reports in °C; values are converted to °F.`
          : "No daily values on file yet. They are downloaded by the daily update job.";
      } else {
        let rows = monthlySeries;
        if (range === "custom") {
          const [f, t] = customDates();
          rows = rows.filter((r) => r[0] >= f.slice(0, 7) && r[0] <= t.slice(0, 7));
        } else if (range !== "all" && rows.length) {
          const [ly, lm] = rows[rows.length - 1][0].split("-").map(Number);
          const back = Math.round(+range / 30.4) - 1, t = ly * 12 + (lm - 1) - back;
          const cut = `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`;
          rows = rows.filter((r) => r[0] >= cut);
        }
        // fill missing months with null so gaps show as gaps
        const filled = [];
        if (rows.length) {
          let [y, m] = rows[0][0].split("-").map(Number);
          const lookup = Object.fromEntries(rows);
          const [ey, em] = rows[rows.length - 1][0].split("-").map(Number);
          while (y < ey || (y === ey && m <= em)) { const k = `${y}-${String(m).padStart(2, "0")}`; filled.push([k, lookup[k] ?? null]); m++; if (m > 12) { m = 1; y++; } }
        }
        labels = filled.map((r) => r[0]);
        ds = [
          { label: "Monthly mean temperature", data: filled.map((r) => r[1]), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, spanGaps: false, order: 0 },
          { label: "Median for the month (all years)", data: filled.map((r) => medAll[+r[0].slice(5) - 1]), borderColor: "#d7261e", backgroundColor: "#d7261e", borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, order: 1 },
        ];
        opts.scales.x.ticks.callback = function (v) { const k = this.getLabelForValue(v); return k ? `${MON[+k.slice(5) - 1]} ${k.slice(2, 4)}` : ""; };
        opts.plugins.tooltip.callbacks.title = (items) => { const k = items[0].label; return `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}${D.current_month_partial && k === D.current_month_partial.month ? " (month to date)" : ""}`; };
        hint.textContent = Object.values(monthly).some((o) => o.src === "workbook") ? "Monthly means from the workbook, replaced by King County daily data where a whole month is available." : "Monthly means calculated from King County daily data. Months with fewer than 90% of days recorded are left out.";
      }
      if (mainChart) mainChart.destroy();
      mainChart = new Chart(document.getElementById("daily-chart"), { type: "line", data: { labels, datasets: ds }, options: opts, plugins: [crosshair] });
    }
    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
      view = b.dataset.view;
      document.querySelectorAll("[data-view]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      drawMain();
    }));
    document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => {
      range = b.dataset.range;
      document.querySelectorAll("[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      document.getElementById("custom-range").hidden = range !== "custom";
      drawMain();
    }));
    fromIn.addEventListener("change", drawMain);
    toIn.addEventListener("change", drawMain);
    if (!daily.length) { view = "monthly"; document.querySelectorAll("[data-view]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.view === "monthly"))); }
    drawMain();

    // ---- seasonal chart (monthly mean by month)
    const pick = document.getElementById("year-pick");
    pick.innerHTML = yearList.map((y) => `<option>${y}</option>`).join("");
    let seasonal;
    function drawSeasonal() {
      const y = +pick.value;
      const yearVals = (yr) => {
        const v = (years[yr] || Array(12).fill(null)).slice();
        if (yr === curYear && D.current_month_partial) v[curMonth - 1] = D.current_month_partial.v;
        return v;
      };
      const ds = [
        { label: `${y}`, data: yearVals(y), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5 },
        { label: "Median before 2015", data: medPre, borderColor: css("--ref-1"), backgroundColor: css("--ref-1"), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 },
        { label: "Median since 2015", data: medPost, borderColor: css("--text-primary"), backgroundColor: css("--text-primary"), borderWidth: 2, pointRadius: 0 },
      ].filter((d) => d.data.some((v) => v != null));
      const opts = baseOptions(`Monthly mean temperature (${UNIT})`);
      if (seasonal) seasonal.destroy();
      seasonal = new Chart(document.getElementById("monthly-chart"), { type: "line", data: { labels: MON, datasets: ds }, options: opts, plugins: [crosshair] });
    }
    pick.addEventListener("change", drawSeasonal);
    drawSeasonal();

    // ---- trend by year: January, annual and August means
    const tOpts = baseOptions(`Mean temperature (${UNIT})`);
    new Chart(document.getElementById("annual-chart"), {
      type: "line",
      data: { labels: asc.map(String), datasets: [
        { label: "August mean", data: asc.map((y) => years[y][7]), borderColor: css("--series-2"), backgroundColor: css("--series-2"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, spanGaps: false },
        { label: "Annual mean", data: asc.map(annual), borderColor: css("--ref-1"), backgroundColor: css("--ref-1"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, spanGaps: false },
        { label: "January mean", data: asc.map((y) => years[y][0]), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, spanGaps: false },
      ] },
      options: tOpts, plugins: [crosshair],
    });

    // ---- statistics table
    const annAll = asc.map(annual).filter((v) => v != null);
    const annPre = asc.filter((y) => y < 2015).map(annual).filter((v) => v != null);
    const annPost = asc.filter((y) => y >= 2015).map(annual).filter((v) => v != null);
    const maAll = asc.map(mayAug).filter((v) => v != null);
    const maPre = asc.filter((y) => y < 2015).map(mayAug).filter((v) => v != null);
    const maPost = asc.filter((y) => y >= 2015).map(mayAug).filter((v) => v != null);
    const diff = (a, b) => a != null && b != null ? sgn(b - a) : "–";
    const cell = (v) => `<td>${typeof v === "string" ? v : fmt(v)}</td>`;
    const row = (name, vals, ann, ma, cls = "") => `<tr class="${cls}"><td>${name}</td>${vals.map(cell).join("")}${cell(ann)}${cell(ma)}</tr>`;
    const minOr = (a) => a.length ? Math.min(...a) : null, maxOr = (a) => a.length ? Math.max(...a) : null;
    document.getElementById("stats-table").innerHTML =
      `<thead><tr><th>${UNIT}</th>${MON.map((m) => `<th>${m}</th>`).join("")}<th>Annual</th><th>May–Aug</th></tr></thead><tbody>` +
      row("Median, all years", medAll, median(annAll), median(maAll)) +
      row("Median before 2015", medPre, median(annPre), median(maPre)) +
      row("Median 2015 on", medPost, median(annPost), median(maPost)) +
      row("Change", medPre.map((v, i) => diff(v, medPost[i])), diff(median(annPre), median(annPost)), diff(median(maPre), median(maPost)), "change") +
      row("Highest monthly mean", byMonth.map(maxOr), maxOr(annAll), maxOr(maAll)) +
      row("Lowest monthly mean", byMonth.map(minOr), minOr(annAll), minOr(maAll)) +
      `</tbody>`;

    // ---- monthly table
    let t = `<thead><tr><th>Year</th>${MON.map((m) => `<th>${m}</th>`).join("")}<th>Mean</th><th>May–Aug</th></tr></thead><tbody>`;
    for (const y of yearList) {
      t += `<tr><td>${y}</td>`;
      for (let m = 0; m < 12; m++) {
        const k = `${y}-${String(m + 1).padStart(2, "0")}`;
        const o = monthly[k];
        if (y === curYear && m + 1 === curMonth && D.current_month_partial) t += `<td class="prov" title="Month to date (${D.current_month_partial.days} days)">${fmt(D.current_month_partial.v)}</td>`;
        else t += o ? `<td${o.incomplete ? ` class="prov" title="Only ${o.days} days of data"` : ""}>${fmt(o.v)}</td>` : "<td></td>";
      }
      t += `<td>${annual(y) != null ? fmt(annual(y)) : ""}</td><td>${mayAug(y) != null ? fmt(mayAug(y)) : ""}</td></tr>`;
    }
    document.getElementById("monthly-table").innerHTML = t + "</tbody>";

    // ---- daily table: one year, day of month by month
    document.getElementById("csv-link-2").href = `../data/temp/daily/${slug}.csv`;
    const dayMap = new Map(daily.map((r) => [r[0], r]));
    const dYears = [...new Set(daily.map((r) => +r[0].slice(0, 4)))].sort((a, b) => b - a);
    const dSel = document.getElementById("daily-year");
    dSel.innerHTML = dYears.map((y) => `<option>${y}</option>`).join("");
    function drawDailyTable() {
      const y = +dSel.value;
      if (!y) { document.getElementById("daily-table").innerHTML = "<tbody><tr><td>No daily values on file.</td></tr></tbody>"; return; }
      let h = `<thead><tr><th>Day</th>${MON.map((m) => `<th>${m}</th>`).join("")}</tr></thead><tbody>`;
      const cols = MON.map(() => []);
      for (let d = 1; d <= 31; d++) {
        h += `<tr><td>${d}</td>`;
        for (let m = 0; m < 12; m++) {
          const k = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const r = dayMap.get(k);
          if (r) cols[m].push(r[1]);
          const ft = flagText(r && r[2]);
          h += r ? `<td${(r[2] || "").includes("P") ? ' class="prov"' : ""}${ft ? ` title="${esc(ft)}"` : ""}>${fmt(r[1])}</td>` : "<td></td>";
        }
        h += "</tr>";
      }
      const sum = (lab, f) => `<tr class="sum"><td>${lab}</td>${cols.map((c) => `<td>${c.length ? fmt(f(c)) : ""}</td>`).join("")}</tr>`;
      h += sum("Mean", mean) + sum("Max", (c) => Math.max(...c)) + sum("Min", (c) => Math.min(...c));
      h += `<tr class="sum"><td>Days</td>${cols.map((c) => `<td>${c.length || ""}</td>`).join("")}</tr>`;
      document.getElementById("daily-table").innerHTML = h + "</tbody>";
    }
    dSel.addEventListener("change", drawDailyTable);
    drawDailyTable();

    fetch("../data/temp/index.json", { cache: "no-cache" }).then((r) => r.json()).then((i) => {
      document.getElementById("generated").textContent = ` Data refreshed ${new Date(i.generated).toLocaleString()}.`;
    }).catch(() => {});
  }
})();
