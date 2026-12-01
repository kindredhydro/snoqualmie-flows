// Combined water temperature page: every recorder on one river on a single chart.
// Data: ../data/temp/<slug>.json for each site listed in main[data-sites].
(function () {
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const root = document.getElementById("combined");
  const SITES = JSON.parse(root.dataset.sites);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmt = (v) => v == null || isNaN(v) ? "–" : v.toFixed(1);
  const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const UNIT = "°F";

  // fixed categorical order (validated palette), light and dark steps; never cycled
  const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const PALETTE = dark
    ? ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"]
    : ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  // a paired site (e.g. MS_07A next to MS_07) shares its partner's colour, drawn dashed
  let slot = 0;
  const style = {};
  for (const s of SITES) {
    const parent = /\d[A-Z]$/.test(s.code) ? s.code.slice(0, -1) : null;
    if (parent && style[parent]) style[s.code] = { color: style[parent].color, dash: true };
    else style[s.code] = { color: PALETTE[Math.min(slot++, PALETTE.length - 1)], dash: false };
  }

  const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayRange = (a, b) => { const out = []; for (let k = a; k <= b; k = addDays(k, 1)) out.push(k); return out; };
  const monthRange = (a, b) => {
    const out = []; let [y, m] = a.split("-").map(Number); const [ey, em] = b.split("-").map(Number);
    while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
    return out;
  };

  const crosshair = {
    id: "crosshair",
    afterDraw(chart) {
      const a = chart.tooltip && chart.tooltip.getActiveElements();
      if (!a || !a.length) return;
      const x = a[0].element.x, { top, bottom } = chart.chartArea, ctx = chart.ctx;
      ctx.save(); ctx.strokeStyle = css("--ref-2"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
    },
  };
  function swatch(d) {
    const r = window.devicePixelRatio || 1, w = 36, h = 10, c = document.createElement("canvas");
    c.width = w * r; c.height = h * r; c.style.width = w + "px"; c.style.height = h + "px";
    const x = c.getContext("2d"); x.scale(r, r);
    x.strokeStyle = d.borderColor; x.lineWidth = 2; x.setLineDash(d.borderDash ? [5, 4] : []);
    x.beginPath(); x.moveTo(1, h / 2); x.lineTo(w - 1, h / 2); x.stroke();
    return c;
  }

  Promise.all(SITES.map((s) => fetch(`../data/temp/${s.slug}.json`, { cache: "no-cache" }).then((r) => r.json())))
    .then(render)
    .catch((e) => { const el = document.getElementById("error"); el.hidden = false; el.textContent = `Could not load data: ${e.message}`; });

  function render(all) {
    const data = all.map((D, i) => ({
      site: SITES[i],
      daily: new Map(D.daily.map((r) => [r[0], r[1]])),
      first: D.daily.length ? D.daily[0][0] : null,
      last: D.daily.length ? D.daily[D.daily.length - 1][0] : null,
      monthly: Object.fromEntries(Object.entries(D.monthly).filter(([, o]) => !o.incomplete).map(([k, o]) => [k, o.v])),
      latest: D.daily.length ? D.daily[D.daily.length - 1] : null,
    }));
    const firsts = data.map((d) => d.first).filter(Boolean).sort(), lasts = data.map((d) => d.last).filter(Boolean).sort();
    const first = firsts[0], last = lasts[lasts.length - 1];
    const hidden = new Set();

    // recorder table
    document.getElementById("site-table").innerHTML =
      `<thead><tr><th>Recorder</th><th>Record</th><th>Latest daily mean</th></tr></thead><tbody>` +
      data.map((d) => { const st = style[d.site.code];
        return `<tr><td><i class="sw${st.dash ? " dash" : ""}" style="border-color:${st.color}"></i><a href="${d.site.slug}.html">${esc(d.site.short)}</a></td>
          <td>${d.first ? `${fmtDate(d.first)} to ${fmtDate(d.last)}` : "No daily data"}</td>
          <td>${d.latest ? `${fmt(d.latest[1])} ${UNIT} on ${fmtDate(d.latest[0])}` : "–"}</td></tr>`; }).join("") + "</tbody>";

    const fromIn = document.getElementById("range-from"), toIn = document.getElementById("range-to");
    if (last) { fromIn.value = addDays(last, -365); toIn.value = last; fromIn.min = toIn.min = first; fromIn.max = toIn.max = last; }
    let view = "daily", range = "365", chart;

    function span() {
      if (range === "custom") { let f = fromIn.value || first, t = toIn.value || last; if (f > t) [f, t] = [t, f]; return [f, t]; }
      if (range === "all") return [first, last];
      return [addDays(last, -(+range) + 1), last];
    }

    function draw() {
      if (!last) return;
      const [f, t] = span();
      const text = css("--text-secondary"), grid = css("--grid");
      let labels, ds;
      if (view === "daily") {
        labels = dayRange(f, t);
        ds = data.map((d) => ({ label: d.site.short, data: labels.map((k) => d.daily.get(k) ?? null) }));
      } else {
        labels = monthRange(f.slice(0, 7), t.slice(0, 7));
        ds = data.map((d) => ({ label: d.site.short, data: labels.map((k) => d.monthly[k] ?? null) }));
      }
      ds = ds.map((x, i) => { const st = style[data[i].site.code];
        return { ...x, borderColor: st.color, backgroundColor: st.color, borderDash: st.dash ? [6, 4] : undefined,
          borderWidth: 2, pointRadius: view === "monthly" ? 2 : 0, pointHoverRadius: 4, spanGaps: false, hidden: hidden.has(i) }; });
      const n = labels.length;
      const opts = {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "top", align: "start",
            onClick: (e, item, legend) => { const i = item.datasetIndex; hidden.has(i) ? hidden.delete(i) : hidden.add(i);
              legend.chart.setDatasetVisibility(i, !hidden.has(i)); legend.chart.update(); },
            labels: { color: css("--text-primary"), usePointStyle: true, pointStyleWidth: 40, padding: 12,
              generateLabels: (c) => Chart.defaults.plugins.legend.labels.generateLabels(c).map((it) => ({ ...it, pointStyle: swatch(c.data.datasets[it.datasetIndex]) })) } },
          tooltip: { backgroundColor: css("--surface-1"), titleColor: css("--text-primary"), bodyColor: css("--text-primary"),
            borderColor: css("--border"), borderWidth: 1, padding: 8, filter: (it) => it.parsed.y != null,
            callbacks: {
              title: (items) => { const k = items[0].label; return view === "daily" ? fmtDate(k) : `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`; },
              label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y)} ${UNIT}` } },
        },
        scales: {
          x: { ticks: { color: text, maxRotation: 0, autoSkipPadding: 18,
                 callback: function (v) { const k = this.getLabelForValue(v); if (!k) return "";
                   if (view === "monthly") return `${MON[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
                   return new Date(k + "T12:00:00").toLocaleDateString(undefined, { month: "short", year: n > 200 ? "2-digit" : undefined, day: n <= 200 ? "numeric" : undefined }); } },
               grid: { display: false }, border: { color: grid } },
          y: { title: { display: true, text: `Water temperature (${UNIT})`, color: text }, ticks: { color: text, callback: (v) => Math.round(v) },
               grid: { color: grid }, border: { display: false } },
        },
      };
      if (chart) chart.destroy();
      chart = new Chart(document.getElementById("combined-chart"), { type: "line", data: { labels, datasets: ds }, options: opts, plugins: [crosshair] });
      document.getElementById("combined-hint").textContent = view === "daily"
        ? `Daily mean temperature, ${fmtDate(f)} to ${fmtDate(t)}. Gaps are periods when a recorder was not logging. King County reports in °C; values are converted to °F.`
        : "Monthly means from each recorder's page. Months with fewer than 90% of days recorded are left out.";
    }

    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
      view = b.dataset.view;
      document.querySelectorAll("[data-view]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      draw();
    }));
    document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => {
      range = b.dataset.range;
      document.querySelectorAll("[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      document.getElementById("custom-range").hidden = range !== "custom";
      draw();
    }));
    fromIn.addEventListener("change", draw);
    toIn.addEventListener("change", draw);
    draw();
    fetch("../data/temp/index.json", { cache: "no-cache" }).then((r) => r.json()).then((i) => {
      document.getElementById("generated").textContent = ` Data refreshed ${new Date(i.generated).toLocaleString()}.`;
    }).catch(() => {});
  }
})();
