(function () {
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const root = document.getElementById("gauge");
  const slug = root.dataset.slug;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmt = (v) => v == null || isNaN(v) ? "–" : v === 0 ? "0" : v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2);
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
  const FLAG = { A: "approved", P: "provisional", E: "estimated", W: "warning" };
  const flagText = (f) => (f || "").split(";").map((x, i) => i === 0 ? (x.split("").map((c) => FLAG[c] || c).join(", ")) : x.toLowerCase()).join("; ");

  // vertical hover line for line charts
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

  function baseOptions(yTitle, log) {
    const text = css("--text-secondary"), grid = css("--grid");
    return {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", align: "start", labels: { color: css("--text-primary"), boxWidth: 14, boxHeight: 2, usePointStyle: false } },
        tooltip: { backgroundColor: css("--surface-1"), titleColor: css("--text-primary"), bodyColor: css("--text-primary"),
          borderColor: css("--border"), borderWidth: 1, padding: 8,
          callbacks: { label: (c) => c.parsed.y == null ? null : ` ${c.dataset.label}: ${fmt(c.parsed.y)} cfs` } },
      },
      scales: {
        x: { ticks: { color: text, maxRotation: 0, autoSkipPadding: 18 }, grid: { display: false }, border: { color: grid } },
        y: { type: log ? "logarithmic" : "linear", beginAtZero: !log, title: { display: true, text: yTitle, color: text },
             ticks: { color: text, callback: (v) => log ? (/^[125]/.test(String(v)) ? fmt(v) : "") : fmt(v) },
             grid: { color: grid }, border: { display: false } },
      },
    };
  }

  fetch(`../data/${slug}.json`, { cache: "no-cache" }).then((r) => r.json()).then(render).catch((e) => {
    const el = document.getElementById("error"); el.hidden = false; el.textContent = `Could not load data: ${e.message}`;
  });

  function render(D) {
    const g = D.gauge;
    const today = new Date();
    const curYear = today.getFullYear(), curMonth = today.getMonth() + 1;
    const ymNow = `${curYear}-${String(curMonth).padStart(2, "0")}`;

    // ---- links, notes
    const src = g.owner === "USGS"
      ? `https://waterdata.usgs.gov/monitoring-location/USGS-${g.site_id}/`
      : `https://green2.kingcounty.gov/hydrology/SummaryDataGraphs.aspx?G_ID=${g.kc_gid}`;
    document.getElementById("source-link").innerHTML = `· <a href="${src}">View at ${esc(g.owner)}</a>`;
    if (g.note) { const n = document.getElementById("note"); n.hidden = false; n.textContent = g.note; }
    if (D.last_error) { const n = document.getElementById("error"); n.hidden = false; n.textContent = `The latest update could not reach ${g.owner} (${D.last_error}). Showing the most recent data on file.`; }
    document.getElementById("csv-link").href = `../data/daily/${slug}.csv`;

    // ---- monthly structures
    const monthly = D.monthly; // {YYYY-MM: {v, src}}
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
    const completeYears = yearList.filter((y) => years[y].every((v) => v != null)).sort((a, b) => a - b);
    const annualMeans = completeYears.map((y) => mean(years[y]));

    // ---- tiles
    const daily = D.daily; // [[date, cfs, flag]]
    const latest = daily[daily.length - 1];
    const wk = latest ? new Date(latest[0] + "T12:00:00") : null; if (wk) wk.setDate(wk.getDate() - 6);
    const wk0 = wk ? wk.toISOString().slice(0, 10) : "";
    const last7 = daily.filter((r) => r[0] >= wk0).map((r) => r[1]);
    const mtd = daily.filter((r) => r[0].startsWith(ymNow)).map((r) => r[1]);
    const mtdMean = mean(mtd);
    const firstMonth = Object.keys(monthly)[0];
    const tiles = [];
    tiles.push(latest
      ? { label: "Latest daily mean flow", num: `${fmt(latest[1])} <small>cfs</small>`, sub: `${fmtDate(latest[0])} · ${flagText(latest[2])}` }
      : { label: "Latest daily mean flow", num: "–", sub: "Daily data arrives with the first scheduled update" });
    if (last7.length) tiles.push({ label: "7-day average", num: `${fmt(mean(last7))} <small>cfs</small>`, sub: `${fmtDate(wk0)} to ${fmtDate(latest[0])}${last7.length < 7 ? ` (${last7.length} days)` : ""}` });
    if (mtdMean != null && medAll[curMonth - 1]) tiles.push({ label: `${MONTHS[curMonth - 1]} so far vs. median`, num: `${Math.round(mtdMean / medAll[curMonth - 1] * 100)}<small>%</small>`, sub: `${fmt(mtdMean)} cfs vs. median ${fmt(medAll[curMonth - 1])} cfs (${byMonth[curMonth - 1].length} years)` });
    else if (medAll[curMonth - 1]) tiles.push({ label: `Median ${MONTHS[curMonth - 1]} flow`, num: `${fmt(medAll[curMonth - 1])} <small>cfs</small>`, sub: `${byMonth[curMonth - 1].length} years of record` });
    if (annualMeans.length) tiles.push({ label: "Median annual mean flow", num: `${fmt(median(annualMeans))} <small>cfs</small>`, sub: `${completeYears.length} complete years` });
    const facts = [];
    if (g.drainage_sq_mi) facts.push(`${g.drainage_sq_mi} sq mi drainage`);
    if (D.facts && D.facts.elevation_ft_navd88) facts.push(`${D.facts.elevation_ft_navd88} ft elevation`);
    tiles.push({ label: "Record", num: `${firstMonth ? firstMonth.slice(0, 4) : "–"}<small> to ${latest ? latest[0].slice(0, 4) : yearList[0]}</small>`, sub: facts.join(" · ") || `${Object.keys(monthly).length} months of data` });
    document.getElementById("tiles").innerHTML = tiles.map((t) => `<div class="tile"><div class="label">${t.label}</div><div class="num">${t.num}</div><div class="sub">${t.sub}</div></div>`).join("");

    // ---- daily chart
    const instreamAt = (mmdd) => { let s = null; for (const st of D.instream) if (st.from <= mmdd) s = st; return s || D.instream[D.instream.length - 1]; };
    const hasCritical = D.instream.some((s) => s.critical != null);
    let range = "365", dailyChart;
    function drawDaily() {
      const hint = document.getElementById("daily-hint");
      if (!daily.length) {
        hint.textContent = "No daily values on file yet. They are downloaded by the daily update job.";
      }
      let rows = daily;
      if (range !== "all" && daily.length) {
        const cut = new Date(latest[0] + "T12:00:00"); cut.setDate(cut.getDate() - (+range));
        const c = cut.toISOString().slice(0, 10); rows = daily.filter((r) => r[0] > c);
        cut.setDate(cut.getDate() + 1);
        rows = fillDays(rows, cut.toISOString().slice(0, 10), latest[0]);
      } else rows = fillDays(rows);
      const labels = rows.map((r) => r[0]);
      const log = document.getElementById("logscale").checked;
      const ds = [{
        label: "Daily mean flow", data: rows.map((r) => r[1]), borderColor: css("--series-1"), backgroundColor: css("--series-1"),
        borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0, order: 0,
      }, {
        label: "Median monthly flow (all years)", data: rows.map((r) => medAll[+r[0].slice(5, 7) - 1]), borderColor: css("--ref-1"),
        borderWidth: 1.5, pointRadius: 0, stepped: "before", order: 2,
      }];
      if (D.instream.length) {
        ds.push({ label: hasCritical ? "Instream flow target (normal)" : "Instream flow target", data: rows.map((r) => instreamAt(r[0].slice(5)).normal),
          borderColor: css("--text-secondary"), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, stepped: "before", order: 1 });
        if (hasCritical) ds.push({ label: "Instream flow target (critical)", data: rows.map((r) => instreamAt(r[0].slice(5)).critical),
          borderColor: css("--text-secondary"), borderDash: [2, 3], borderWidth: 1.5, pointRadius: 0, stepped: "before", order: 1 });
      }
      const opts = baseOptions("Flow (cfs)", log);
      opts.scales.x.ticks.callback = function (v) { const d = this.getLabelForValue(v); return d ? new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", year: rows.length > 200 ? "2-digit" : undefined, day: rows.length <= 200 ? "numeric" : undefined }) : ""; };
      opts.plugins.tooltip.callbacks.title = (items) => fmtDate(items[0].label);
      opts.plugins.tooltip.callbacks.afterTitle = (items) => { const r = rows[items[0].dataIndex]; return r ? flagText(r[2]) : ""; };
      if (dailyChart) dailyChart.destroy();
      dailyChart = new Chart(document.getElementById("daily-chart"), { type: "line", data: { labels, datasets: ds }, options: opts, plugins: [crosshair] });
      if (daily.length) hint.textContent = `${fmtDate(daily[0][0])} to ${fmtDate(latest[0])} on file. The median line is the median monthly mean for each calendar month across all years.`;
    }
    document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => {
      range = b.dataset.range;
      document.querySelectorAll("[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      drawDaily();
    }));
    document.getElementById("logscale").addEventListener("change", drawDaily);
    drawDaily();

    // ---- monthly-by-month chart
    const pick = document.getElementById("year-pick");
    pick.innerHTML = yearList.map((y) => `<option>${y}</option>`).join("");
    let monthlyChart;
    function drawMonthly() {
      const y = +pick.value, prev = y - 1;
      const yearVals = (yr) => {
        const v = (years[yr] || Array(12).fill(null)).slice();
        if (yr === curYear && D.current_month_partial) v[curMonth - 1] = D.current_month_partial.v;
        return v;
      };
      const ds = [
        { label: `${y}`, data: yearVals(y), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, spanGaps: false },
        { label: `${prev}`, data: yearVals(prev), borderColor: css("--series-2"), backgroundColor: css("--series-2"), borderWidth: 2, pointRadius: 3, pointHoverRadius: 5 },
        { label: "Median before 2015", data: medPre, borderColor: css("--ref-1"), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 },
        { label: "Median 2015 on", data: medPost, borderColor: css("--ref-1"), borderWidth: 1.5, pointRadius: 0 },
      ].filter((d) => d.data.some((v) => v != null));
      const opts = baseOptions("Monthly mean flow (cfs)", false);
      opts.plugins.tooltip.callbacks.afterBody = (items) => (y === curYear && items[0].dataIndex === curMonth - 1 && D.current_month_partial) ? [`${y} ${MON[curMonth - 1]} is month-to-date (${D.current_month_partial.days} days)`] : [];
      if (monthlyChart) monthlyChart.destroy();
      monthlyChart = new Chart(document.getElementById("monthly-chart"), { type: "line", data: { labels: MON, datasets: ds }, options: opts, plugins: [crosshair] });
    }
    pick.addEventListener("change", drawMonthly);
    drawMonthly();

    // ---- annual bars
    const aOpts = baseOptions("Annual mean flow (cfs)", false);
    aOpts.interaction = { mode: "nearest", intersect: false, axis: "x" };
    aOpts.plugins.legend.display = false;
    aOpts.plugins.tooltip.callbacks.label = (c) => ` Annual mean: ${fmt(c.parsed.y)} cfs`;
    new Chart(document.getElementById("annual-chart"), {
      type: "bar",
      data: { labels: completeYears.map(String), datasets: [{ label: "Annual mean flow", data: annualMeans, backgroundColor: css("--series-1"),
        borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: "bottom", categoryPercentage: 0.9, barPercentage: 0.9 }] },
      options: aOpts,
    });

    // ---- statistics table
    const pct = (a, b) => a && b ? `${Math.round((b - a) / a * 100)}%` : "–";
    const annPre = completeYears.filter((y) => y < 2015).map((y) => mean(years[y]));
    const annPost = completeYears.filter((y) => y >= 2015).map((y) => mean(years[y]));
    const row = (name, vals, ann, cls = "") => `<tr class="${cls}"><td>${name}</td>${vals.map((v) => `<td>${typeof v === "string" ? v : fmt(v)}</td>`).join("")}<td>${typeof ann === "string" ? ann : fmt(ann)}</td></tr>`;
    document.getElementById("stats-table").innerHTML =
      `<thead><tr><th>cfs</th>${MON.map((m) => `<th>${m}</th>`).join("")}<th>Annual</th></tr></thead><tbody>` +
      row("Median, all years", medAll, median(annualMeans)) +
      row("Median before 2015", medPre, median(annPre)) +
      row("Median 2015 on", medPost, median(annPost)) +
      row("Change", medPre.map((v, i) => pct(v, medPost[i])), pct(median(annPre), median(annPost)), "change") +
      row("Lowest monthly mean", byMonth.map((a) => a.length ? Math.min(...a) : null), annualMeans.length ? Math.min(...annualMeans) : null) +
      row("Highest monthly mean", byMonth.map((a) => a.length ? Math.max(...a) : null), annualMeans.length ? Math.max(...annualMeans) : null) +
      `</tbody>`;

    // ---- monthly table
    let t = `<thead><tr><th>Year</th>${MON.map((m) => `<th>${m}</th>`).join("")}<th>Mean</th></tr></thead><tbody>`;
    for (const y of yearList) {
      t += `<tr><td>${y}</td>`;
      for (let m = 0; m < 12; m++) {
        const k = `${y}-${String(m + 1).padStart(2, "0")}`;
        const o = monthly[k];
        if (y === curYear && m + 1 === curMonth && D.current_month_partial) t += `<td class="prov" title="Month to date (${D.current_month_partial.days} days)">${fmt(D.current_month_partial.v)}</td>`;
        else t += o ? `<td${o.incomplete ? ` class="prov" title="Only ${o.days} days of data"` : ""}>${fmt(o.v)}</td>` : "<td></td>";
      }
      t += `<td>${years[y].every((v) => v != null) ? fmt(mean(years[y])) : ""}</td></tr>`;
    }
    document.getElementById("monthly-table").innerHTML = t + "</tbody>";

    fetch("../data/index.json", { cache: "no-cache" }).then((r) => r.json()).then((i) => {
      document.getElementById("generated").textContent = ` Data refreshed ${new Date(i.generated).toLocaleString()}.`;
    }).catch(() => {});
  }
})();
