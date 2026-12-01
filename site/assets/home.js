(function () {
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const cards = document.getElementById("cards");
  const TEMP = cards.dataset.kind === "temp";
  const fmtFlow = (v) => v == null ? "–" : v === 0 ? "0" : v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  const fmt = TEMP ? (v) => v == null ? "–" : v.toFixed(1) : fmtFlow;
  const UNIT = TEMP ? "°F" : "cfs";
  const sgn = (v) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(1);
  const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function spark(points) {
    if (!points || points.length < 2) return "";
    const vals = points.map((p) => TEMP ? p[1] : Math.log10(Math.max(p[1], 0.01)));
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const w = 200, h = 36;
    const d = vals.map((v, i) => `${i ? "L" : "M"}${(i / (vals.length - 1) * w).toFixed(1)},${(h - 3 - (v - lo) / span * (h - 6)).toFixed(1)}`).join("");
    const last = points[points.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Last 90 daily values${TEMP ? "" : ", log scale"}">
      <title>Last 90 daily values${TEMP ? "" : " (log scale)"}, ${fmtDate(points[0][0])} to ${fmtDate(last[0])}</title>
      <path d="${d}" fill="none" stroke="var(--series-1)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }

  let COMBINED = {};
  try { COMBINED = JSON.parse(cards.dataset.combined || "{}"); } catch (e) { /* no combined pages */ }
  fetch(cards.dataset.src || "data/index.json", { cache: "no-cache" }).then((r) => r.json()).then((idx) => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthName = MONTHS[now.getMonth()];
    let html = "", group = null;
    for (const g of idx.gauges) {
      if (g.group !== group) {
        group = g.group;
        const cs = COMBINED[group];
        html += `<h2 class="group-title">${esc(group)}${cs ? ` <a class="combined-link" href="temperature/combined-${cs}.html">Combined Data</a>` : ""}</h2>`;
      }
      const mtd = (g.spark || []).filter((p) => p[0].startsWith(ym)).map((p) => p[1]);
      const mtdMean = mtd.length ? mtd.reduce((a, b) => a + b, 0) / mtd.length : null;
      const pct = mtdMean != null && g.month_median ? Math.round(mtdMean / g.month_median * 100) : null;
      const compare = TEMP
        ? (mtdMean != null && g.month_median != null ? `${monthName} so far: ${sgn(mtdMean - g.month_median)} °F vs. the median ${monthName} temperature`
           : g.month_median != null ? `Median ${monthName} temperature: ${fmt(g.month_median)} °F` : "")
        : (pct != null ? `${monthName} so far: ${pct}% of the median ${monthName} flow` : (g.month_median ? `Median ${monthName} flow: ${fmt(g.month_median)} cfs` : ""));
      const latest = g.latest;
      html += `<a class="card" href="${TEMP ? "temperature" : "gauges"}/${g.slug}.html">
        <h3>${esc(g.short)}</h3>
        <div class="meta">${esc(g.owner)} ${esc(g.site_id)}</div>
        ${latest ? `<div class="value">${fmt(latest[1])} <small>${UNIT} on ${fmtDate(latest[0])}</small></div>`
          : g.latest_month ? `<div class="value">${fmt(g.latest_month[1])} <small>${UNIT}, ${MONTHS[+g.latest_month[0].slice(5) - 1]} ${g.latest_month[0].slice(0, 4)} mean</small></div>`
          : `<div class="value">–</div>`}
        <div class="pct">${compare}</div>
        ${spark(g.spark)}
        ${g.intermittent ? `<div class="pct">${TEMP ? "Recorder data uploaded in batches by King County" : "Data uploaded periodically by King County"}</div>` : ""}
        ${g.error ? `<div class="pct">Last update failed; showing the most recent data on file.</div>` : ""}
      </a>`;
    }
    cards.innerHTML = html;
    document.getElementById("generated").textContent = ` Data refreshed ${new Date(idx.generated).toLocaleString()}.`;
  }).catch((e) => {
    cards.innerHTML = `<p>Could not load gauge data (${esc(e.message)}).</p>`;
  });
})();
