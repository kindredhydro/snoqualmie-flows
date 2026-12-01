(function () {
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmt = (v) => v == null ? "–" : v === 0 ? "0" : v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const usgsAttr = 'Basemap: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
  const bases = {
    "USGS topo": L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: usgsAttr }),
    "USGS aerial imagery": L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: usgsAttr }),
    "Esri World Imagery": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18,
      attribution: 'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community' }),
    "OpenStreetMap": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }),
  };
  const hydro = L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSHydroCached/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, opacity: 0.9, attribution: usgsAttr });

  const map = L.map("map", { layers: [bases["USGS topo"]], scrollWheelZoom: true }).setView([47.6, -121.8], 10);
  const basin = L.geoJSON(null, {
    style: { color: "#2b2b2b", weight: 2.5, opacity: 0.85, fillColor: "#257de0", fillOpacity: 0.05 },
    interactive: false,
  }).addTo(map);
  const subbasins = L.geoJSON(null, {
    style: { color: "#d7261e", weight: 1.75, opacity: 0.9, fill: true, fillOpacity: 0 },
    onEachFeature: (f, layer) => {
      const p = f.properties;
      layer.bindTooltip(`<strong>${esc(p.name)}</strong><br>${p.area_sq_mi} sq mi · HUC ${esc(p.huc)}`, { sticky: true, direction: "top", offset: [0, -6] });
      layer.on("mouseover", () => layer.setStyle({ weight: 3, fillColor: "#d7261e", fillOpacity: 0.08 }));
      layer.on("mouseout", () => subbasins.resetStyle(layer));
    },
  }).addTo(map);
  const flowLayer = L.layerGroup().addTo(map);
  const tempLayer = L.layerGroup().addTo(map);
  // King County sites that record both flow and temperature: one half-orange, half-green circle
  const comboLayer = L.layerGroup().addTo(map);
  const comboIcon = L.divIcon({ className: "combo-marker", iconSize: [18, 18], iconAnchor: [9, 9], popupAnchor: [0, -9], tooltipAnchor: [0, -9] });
  const tempIcon = L.divIcon({ className: "temp-marker", iconSize: [14, 14], iconAnchor: [7, 7], popupAnchor: [0, -8], tooltipAnchor: [0, -8] });
  L.control.layers(bases, {
    "Snoqualmie basin boundary": basin,
    "Tributary subwatersheds (red)": subbasins,
    "Stream flow gauges": flowLayer,
    "Water temperature recorders": tempLayer,
    "Rivers and streams (USGS)": hydro,
  }, { collapsed: true }).addTo(map);
  const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const basinLoaded = Promise.allSettled([
    getJSON("data/snoqualmie-subbasins.geojson").then((gj) => subbasins.addData(gj)),
    getJSON("data/snoqualmie-basin.geojson").then((gj) => basin.addData(gj)),
  ]).then(() => { subbasins.bringToBack(); basin.bringToFront(); });
  L.control.scale({ imperial: true, metric: false }).addTo(map);

  Promise.all([
    fetch("data/index.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/temp/index.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({ gauges: [] })),
  ]).then(([idx, tidx]) => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthName = MONTHS[now.getMonth()];
    const markers = {}, bounds = [];
    const tempByFlow = {};
    for (const t of tidx.gauges) if (t.flow_slug) tempByFlow[t.flow_slug] = t;
    const comboSlugs = new Set();
    const list = document.getElementById("map-list");
    let html = "", group = null;

    for (const g of idx.gauges) {
      if (g.lat == null) continue;
      const isUsgs = g.owner === "USGS";
      const color = css(isUsgs ? "--series-1" : "--series-2");
      const tw = !isUsgs ? tempByFlow[g.slug] : null;
      const m = tw
        ? L.marker([g.lat, g.lon], { icon: comboIcon, keyboard: true, title: g.short }).addTo(comboLayer)
        : L.circleMarker([g.lat, g.lon], { radius: 8, color: "#ffffff", weight: 2, fillColor: color, fillOpacity: 1 }).addTo(flowLayer);
      if (tw) { comboSlugs.add(g.slug); comboSlugs.add(tw.slug); markers[tw.slug] = m; }

      const latest = g.latest;
      const mtd = (g.spark || []).filter((p) => p[0].startsWith(ym)).map((p) => p[1]);
      const mtdMean = mtd.length ? mtd.reduce((a, b) => a + b, 0) / mtd.length : null;
      const pct = mtdMean != null && g.month_median ? Math.round(mtdMean / g.month_median * 100) : null;
      const value = latest
        ? `${fmt(latest[1])} cfs <span class="meta">on ${fmtDate(latest[0])}</span>`
        : g.latest_month ? `${fmt(g.latest_month[1])} cfs <span class="meta">${MONTHS[+g.latest_month[0].slice(5) - 1]} ${g.latest_month[0].slice(0, 4)} mean</span>` : "No recent data";
      m.bindPopup(`<h3>${esc(g.name)}</h3>
        <div class="meta">${esc(g.owner)} gauge ${esc(g.site_id)}${g.drainage_sq_mi ? ` · ${g.drainage_sq_mi} sq mi` : ""}</div>
        <div class="val">${value}</div>
        ${pct != null ? `<div>${monthName} so far: ${pct}% of median</div>` : ""}
        ${tw ? `<div class="val">${tw.latest ? `${tw.latest[1].toFixed(1)} °F <span class="meta">water temperature, ${fmtDate(tw.latest[0])}</span>` : "No recent temperature data"}</div>` : ""}
        ${g.intermittent ? `<div class="meta">Data uploaded periodically by King County</div>` : ""}
        <div style="margin-top:6px"><a href="gauges/${g.slug}.html">Open flow page &rarr;</a>${tw ? ` · <a href="temperature/${tw.slug}.html">Temperature page &rarr;</a>` : ""}</div>`);
      m.bindTooltip(esc(g.short), { direction: "top", offset: [0, -8] });
      markers[g.slug] = m;
      bounds.push([g.lat, g.lon]);

      if (g.group !== group) { group = g.group; html += `<li class="grp">${esc(group)}</li>`; }
      html += `<li data-slug="${g.slug}"><i class="dot ${isUsgs ? "usgs" : tw ? "combo" : "kc"}"></i><span>${esc(g.short)}</span><span class="flow">${latest ? fmt(latest[1]) + " cfs" : ""}</span></li>`;
    }
    // ---- water temperature recorders (King County)
    html += `<li class="grp">Water temperature</li>`;
    for (const t of tidx.gauges) {
      if (t.lat == null) continue;
      if (comboSlugs.has(t.slug)) {   // shown on the combined flow + temperature marker
        html += `<li data-slug="${t.slug}"><i class="dot combo"></i><span>${esc(t.short)}</span><span class="flow">${t.latest ? t.latest[1].toFixed(1) + " °F" : ""}</span></li>`;
        continue;
      }
      const m = L.marker([t.lat, t.lon], { icon: tempIcon, keyboard: true, title: t.short }).addTo(tempLayer);
      const latest = t.latest;
      const value = latest
        ? `${latest[1].toFixed(1)} °F <span class="meta">daily mean, ${fmtDate(latest[0])}</span>`
        : t.latest_month ? `${t.latest_month[1].toFixed(1)} °F <span class="meta">${MONTHS[+t.latest_month[0].slice(5) - 1]} ${t.latest_month[0].slice(0, 4)} mean</span>` : "No recent data";
      m.bindPopup(`<h3>${esc(t.name)}</h3>
        <div class="meta">King County water temperature site ${esc(t.site_id)}</div>
        <div class="val">${value}</div>
        ${t.month_median != null ? `<div>Median ${monthName} temperature: ${t.month_median.toFixed(1)} °F</div>` : ""}
        <div style="margin-top:6px"><a href="temperature/${t.slug}.html">Open temperature page &rarr;</a>${t.flow_slug ? ` · <a href="gauges/${t.flow_slug}.html">Flow</a>` : ""}</div>`);
      m.bindTooltip(esc(t.short), { direction: "top" });
      markers[t.slug] = m;
      bounds.push([t.lat, t.lon]);
      html += `<li data-slug="${t.slug}"><i class="sq"></i><span>${esc(t.short)}</span><span class="flow">${latest ? latest[1].toFixed(1) + " °F" : ""}</span></li>`;
    }
    list.innerHTML = html;
    basinLoaded.then(() => {
      const b = basin.getLayers().length ? basin.getBounds() : L.latLngBounds(bounds);
      map.fitBounds(b, { padding: [20, 20] });
    });

    list.addEventListener("click", (e) => {
      const li = e.target.closest("li[data-slug]");
      if (!li) return;
      const m = markers[li.dataset.slug];
      // if the site's layer is switched off, turn it back on so the marker can be shown
      const layer = comboSlugs.has(li.dataset.slug) ? null : li.dataset.slug.endsWith("-temp") ? tempLayer : flowLayer;
      if (layer && !map.hasLayer(layer)) map.addLayer(layer);
      if (!layer && !map.hasLayer(flowLayer) && !map.hasLayer(tempLayer)) map.addLayer(li.dataset.slug.endsWith("-temp") ? tempLayer : flowLayer);
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 12));
      m.openPopup();
    });
    list.addEventListener("mouseover", (e) => {
      const li = e.target.closest("li[data-slug]");
      if (li && map.hasLayer(markers[li.dataset.slug])) markers[li.dataset.slug].openTooltip();
    });
    list.addEventListener("mouseout", (e) => {
      const li = e.target.closest("li[data-slug]");
      if (li && map.hasLayer(markers[li.dataset.slug])) markers[li.dataset.slug].closeTooltip();
    });
    map.on("popupopen", (e) => {
      for (const [slug, m] of Object.entries(markers)) {
        const li = list.querySelector(`li[data-slug="${slug}"]`);
        if (li) li.classList.toggle("active", m === e.popup._source);
      }
    });
    window.__comboSlugs = comboSlugs; sync();
    document.getElementById("generated").textContent = ` Data refreshed ${new Date(idx.generated).toLocaleString()}.`;
  });
  // legend checkboxes switch the flow and temperature markers on and off,
  // and stay in step with the same switches in the layers menu
  const toggles = { "toggle-flow": flowLayer, "toggle-temp": tempLayer, "toggle-basin": basin, "toggle-sub": subbasins };
  for (const [id, layer] of Object.entries(toggles)) {
    const box = document.getElementById(id);
    if (!box) continue;
    box.addEventListener("change", () => { box.checked ? map.addLayer(layer) : map.removeLayer(layer); });
  }
  function sync() {
    // the combined markers show whenever either flow gauges or temperature recorders are on
    const either = map.hasLayer(flowLayer) || map.hasLayer(tempLayer);
    if (either && !map.hasLayer(comboLayer)) map.addLayer(comboLayer);
    if (!either && map.hasLayer(comboLayer)) map.removeLayer(comboLayer);
    const combos = window.__comboSlugs || new Set();
    for (const [id, layer] of Object.entries(toggles)) {
      const box = document.getElementById(id);
      if (box) box.checked = map.hasLayer(layer);
      document.querySelectorAll(`#map-list li[data-slug]`).forEach((li) => {
        const isTemp = li.dataset.slug.endsWith("-temp");
        li.classList.toggle("off", combos.has(li.dataset.slug) ? !either : !map.hasLayer(isTemp ? tempLayer : flowLayer));
      });
    }
  }
  map.on("overlayadd overlayremove layeradd layerremove", sync);
})();
