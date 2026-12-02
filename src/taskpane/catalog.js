/**
 * catalog.js — "Catalogue complet": every HCP dataset on data.gov.ma
 * ===================================================================
 * Reads public/data/catalog/index.json and <dataset>.json (built nightly by
 * scripts/build-catalog.js). The user picks a dataset, ticks values in each of
 * its own dimensions (région, sexe, milieu, produit…) and a period range; each
 * combination of ticked values is one series.
 *
 * Pure functions (seriesFromSelection, labelsFor) are exported for tests; the
 * UI part (mountCatalog) only touches the DOM it creates.
 */

import { escapeHtml } from "../utils/sanitize.js";
import { FREQ_LABELS } from "../utils/periods.js";

export const MAX_SERIES = 8;
const DEFAULT_WINDOW = { annual: 11, quarterly: 12, monthly: 24 };
const AXIS = { annual: "Année", quarterly: "Trimestre", monthly: "Mois" };

/** Every row matching the ticked values; series named by the dimensions that vary. */
export function seriesFromSelection(doc, picked, startIdx, endIdx) {
  const varying = doc.dims.map((d, i) => (picked[i]?.size || 0) > 1 ? i : -1).filter(i => i >= 0);
  const series = [];
  let matched = 0;
  for (const row of doc.rows) {
    if (!row.d.every((vi, di) => picked[di]?.has(vi))) continue;
    matched++;
    const name = varying.length
      ? varying.map(di => doc.dims[di].values[row.d[di]]).join(" · ")
      : shortTitle(doc.title);
    series.push({ name, unit: doc.meta?.unit || "", data: row.v.slice(startIdx, endIdx + 1) });
  }
  const nonEmpty = series.filter(s => s.data.some(v => v !== null && v !== undefined));
  return { labels: doc.periods.slice(startIdx, endIdx + 1).map(p => p.label), series: nonEmpty, matched };
}

/** lower-case, no accents, punctuation -> space (for search). */
export const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function shortTitle(title) {
  return String(title || "").replace(/\s*\((Annuel|Annuelle|Trimestriel|Trimestrielle|Mensuel|Mensuelle)[^)]*\)\s*/gi, " ").replace(/\s+/g, " ").trim();
}

/** Chart labels: title, subtitle with the fixed dimension values, axis and source. */
export function labelsFor(doc, picked, startIdx, endIdx) {
  const fixed = doc.dims
    .map((d, i) => (picked[i]?.size === 1 ? `${d.name} : ${d.values[[...picked[i]][0]]}` : null))
    .filter(Boolean);
  const range = startIdx === endIdx ? doc.periods[startIdx].label : `${doc.periods[startIdx].label} – ${doc.periods[endIdx].label}`;
  const unit = doc.meta?.unit;
  return {
    title: shortTitle(doc.title),
    subtitle: [...fixed, range, unit ? `Unité : ${unit}` : null].filter(Boolean).join(" · "),
    hasSubtitle: true,
    xAxisTitle: AXIS[doc.freq] || "Période",
    yAxisTitle: unit || "",
    hasYAxis: !!unit,
    sourceNote: `Source : HCP${doc.source === "bds" ? " — Base de données statistiques" : " — data.gov.ma"}${doc.meta?.source && !/^HCP$/i.test(doc.meta.source) ? ` (${doc.meta.source})` : ""}`
  };
}

export function fileNameFor(doc, startIdx, endIdx) {
  const slug = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return `hcp_${slug(doc.id)}_${slug(doc.periods[startIdx].key)}_${slug(doc.periods[endIdx].key)}`;
}

/**
 * Build the catalog panel.
 * @param {HTMLElement} host   element to render into
 * @param {{ base: string, onChange: () => void }} opts
 */
export function mountCatalog(host, { base, onChange }) {
  const st = { index: null, doc: null, picked: [], start: 0, end: 0, query: "", loading: false, error: null };

  host.innerHTML =
    '<label class="filter-label" for="input-catalog-search"><span class="filter-label__icon">🗂️</span> Jeu de données HCP ' +
    '<span id="catalog-count" class="filter-badge" data-count="0">0</span></label>' +
    '<div class="filter-search"><input type="text" id="input-catalog-search" class="filter-search__input" placeholder="Rechercher parmi les indicateurs HCP : chômage, PIB, prix, région…" aria-label="Rechercher un jeu de données"/></div>' +
    '<div id="catalog-list" class="indicator-list catalog-list" role="listbox" aria-label="Jeux de données HCP"></div>' +
    '<div id="catalog-detail" class="catalog-detail" hidden></div>';
  const list = host.querySelector("#catalog-list");
  const detail = host.querySelector("#catalog-detail");
  const search = host.querySelector("#input-catalog-search");

  function renderList() {
    const q = fold(st.query);
    const items = (st.index?.datasets || []).filter(d => !q || q.split(" ").every(w =>
      fold(d.title + " " + d.code + " " + (d.subject || "") + " " + (d.subSubject || "") + " " + (d.keywords || "") + " " + d.dims.map(x => x.name).join(" ")).includes(w)));
    host.querySelector("#catalog-count").textContent = String(st.index?.datasets.length || 0);
    if (st.error) { list.innerHTML = '<div class="indicator-no-results" style="display:block">' + escapeHtml(st.error) + '</div>'; return; }
    if (!st.index) { list.innerHTML = '<div class="indicator-no-results" style="display:block">Chargement du catalogue…</div>'; return; }
    if (!items.length) { list.innerHTML = '<div class="indicator-no-results" style="display:block">Aucun jeu de données ne correspond.</div>'; return; }
    let html = "", theme = null;
    for (const d of items) {
      if (d.theme !== theme) {
        theme = d.theme;
        html += '<div class="indicator-category">' + escapeHtml(theme) + '<span style="margin-left:auto;font-size:10px;opacity:0.6">' +
          items.filter(x => x.theme === theme).length + '</span></div>';
      }
      const sel = st.doc?.id === d.id;
      html += '<button type="button" class="catalog-item' + (sel ? " catalog-item--selected" : "") + '" data-id="' + escapeHtml(d.id) + '" role="option" aria-selected="' + sel + '">' +
        '<span class="catalog-item__title">' + escapeHtml(shortTitle(d.title)) + '</span>' +
        '<span class="catalog-item__meta">' + (d.subSubject ? escapeHtml(d.subSubject) + " · " : "") + escapeHtml(FREQ_LABELS[d.freq] || "") + " · " + escapeHtml(d.first || "") + " → " + escapeHtml(d.last || "") +
        (d.unit ? " · " + escapeHtml(d.unit) : "") + (d.discontinued ? " · arrêté" : "") + '</span></button>';
    }
    list.innerHTML = html;
  }

  function renderDetail() {
    const doc = st.doc;
    if (!doc) { detail.hidden = true; return; }
    detail.hidden = false;
    const meta = doc.meta || {};
    let html = '<div class="catalog-detail__head"><b>' + escapeHtml(shortTitle(doc.title)) + '</b>' +
      '<span>' + escapeHtml([FREQ_LABELS[doc.freq], meta.unit, meta.source].filter(Boolean).join(" · ")) + '</span>' +
      (meta.definition ? '<details><summary>Définition</summary><p>' + escapeHtml(meta.definition) + '</p></details>' : "") +
      '<a href="' + escapeHtml(doc.url) + '" target="_blank" rel="noopener">' + (doc.source === "bds" ? "Base de données statistiques du HCP" : "Voir sur data.gov.ma") + (doc.code ? " · " + escapeHtml(doc.code) : "") + '</a></div>';
    doc.dims.forEach((dim, di) => {
      const n = st.picked[di]?.size || 0;
      html += '<div class="catalog-dim"><div class="catalog-dim__head"><span>' + escapeHtml(dim.name) + '</span>' +
        '<span class="catalog-dim__count" data-dim-count="' + di + '">' + n + "/" + dim.values.length + '</span>' +
        (dim.values.length > 1 ? '<button type="button" class="btn-text" data-dim-all="' + di + '">' + (n === dim.values.length ? "Aucun" : "Tous") + '</button>' : "") +
        '</div>' +
        (dim.values.length > 15 ? '<input type="search" class="filter-search__input catalog-dim__filter" data-dim-filter="' + di + '" placeholder="Filtrer ' + escapeHtml(dim.name.toLowerCase()) + '…" aria-label="Filtrer ' + escapeHtml(dim.name) + '"/>' : '') +
        '<div class="catalog-dim__values" data-dim-values="' + di + '">';
      dim.values.forEach((v, vi) => {
        const id = `cat-${di}-${vi}`;
        html += '<label class="catalog-chip" for="' + id + '"><input type="checkbox" id="' + id + '" data-dim="' + di + '" data-val="' + vi + '"' +
          (st.picked[di]?.has(vi) ? " checked" : "") + '/><span>' + escapeHtml(v) + '</span></label>';
      });
      html += "</div></div>";
    });
    const opt = (sel) => doc.periods.map((p, i) => '<option value="' + i + '"' + (i === sel ? " selected" : "") + '>' + escapeHtml(p.label) + '</option>').join("");
    html += '<div class="catalog-dim"><div class="catalog-dim__head"><span>Période</span></div><div class="catalog-period">' +
      '<select id="catalog-start" class="filter-select" aria-label="Début">' + opt(st.start) + '</select><span>—</span>' +
      '<select id="catalog-end" class="filter-select" aria-label="Fin">' + opt(st.end) + '</select></div></div>';
    html += '<p class="catalog-status" id="catalog-status"></p>';
    detail.innerHTML = html;
    updateStatus();
  }

  function updateStatus() {
    const doc = st.doc;
    if (!doc) return;
    const { series, matched } = seriesFromSelection(doc, st.picked, st.start, st.end);
    doc.dims.forEach((dim, di) => {
      const n = st.picked[di]?.size || 0;
      const c = detail.querySelector(`[data-dim-count="${di}"]`); if (c) c.textContent = n + "/" + dim.values.length;
      const b = detail.querySelector(`[data-dim-all="${di}"]`); if (b) b.textContent = n === dim.values.length ? "Aucun" : "Tous";
    });
    const status = matched === 0 ? "Aucune série ne correspond : cochez au moins une valeur par dimension."
      : series.length > MAX_SERIES ? `${series.length} séries : gardez-en ${MAX_SERIES} au plus pour un graphique lisible.`
      : series.length === 0 ? "Pas de valeur sur cette période."
      : `${series.length} série${series.length > 1 ? "s" : ""} sélectionnée${series.length > 1 ? "s" : ""}.`;
    const el = detail.querySelector("#catalog-status");
    el.textContent = status;
    el.classList.toggle("catalog-status--warn", !ready());
  }

  function ready() {
    if (!st.doc || st.start > st.end) return false;
    const { series } = seriesFromSelection(st.doc, st.picked, st.start, st.end);
    return series.length >= 1 && series.length <= MAX_SERIES;
  }

  async function select(id) {
    st.loading = true; st.error = null;
    detail.hidden = false; detail.innerHTML = '<p class="catalog-status">Chargement…</p>';
    try {
      const r = await fetch(`${base}data/catalog/${encodeURIComponent(id)}.json`, { cache: "no-cache" });
      if (!r.ok) throw new Error(`Jeu de données indisponible (${r.status}).`);
      const doc = await r.json();
      st.doc = doc;
      st.picked = doc.dims.map(d => new Set([Math.max(0, d.values.indexOf(d.default))]));
      st.end = doc.periods.length - 1;
      st.start = Math.max(0, st.end - (DEFAULT_WINDOW[doc.freq] || 11) + 1);
    } catch (e) {
      st.doc = null; detail.innerHTML = '<p class="catalog-status catalog-status--warn">' + escapeHtml(e.message) + '</p>';
    }
    st.loading = false;
    renderList(); renderDetail(); onChange();
  }

  list.addEventListener("click", (e) => { const b = e.target.closest(".catalog-item"); if (b) select(b.dataset.id); });
  search.addEventListener("input", () => { st.query = search.value.trim(); renderList(); });
  detail.addEventListener("input", (e) => {
    const f = e.target.closest("[data-dim-filter]"); if (!f) return;
    const q = fold(f.value);
    detail.querySelectorAll(`[data-dim-values="${f.dataset.dimFilter}"] .catalog-chip`).forEach(chip => {
      chip.hidden = !!q && !fold(chip.textContent).includes(q) && !chip.querySelector("input").checked;
    });
  });
  detail.addEventListener("change", (e) => {
    const t = e.target;
    if (t.matches("input[data-dim]")) {
      const di = +t.dataset.dim, vi = +t.dataset.val;
      t.checked ? st.picked[di].add(vi) : st.picked[di].delete(vi);
    } else if (t.id === "catalog-start") st.start = +t.value;
    else if (t.id === "catalog-end") st.end = +t.value;
    else return;
    if (st.start > st.end) {
      [st.start, st.end] = [st.end, st.start];
      detail.querySelector("#catalog-start").value = String(st.start);
      detail.querySelector("#catalog-end").value = String(st.end);
    }
    updateStatus(); onChange();
  });
  detail.addEventListener("click", (e) => {
    const b = e.target.closest("[data-dim-all]"); if (!b) return;
    const di = +b.dataset.dimAll, dim = st.doc.dims[di];
    st.picked[di] = st.picked[di].size === dim.values.length ? new Set() : new Set(dim.values.map((_, i) => i));
    detail.querySelectorAll(`input[data-dim="${di}"]`).forEach(cb => { cb.checked = st.picked[di].has(+cb.dataset.val); });
    updateStatus(); onChange();
  });

  async function load() {
    try {
      const r = await fetch(`${base}data/catalog/index.json`, { cache: "no-cache" });
      if (!r.ok) throw new Error();
      st.index = await r.json();
    } catch {
      st.error = "Catalogue indisponible pour le moment (il est publié chaque nuit).";
    }
    renderList();
  }
  renderList();
  load();

  return {
    ready,
    /** Everything the chart pipeline needs. */
    /** @param {number} back  extra earlier periods to include (for growth rates) */
    chartInput(back = 0) {
      const from = Math.max(0, st.start - back);
      const { labels, series } = seriesFromSelection(st.doc, st.picked, from, st.end);
      return { labels, series, skip: st.start - from, freq: st.doc.freq,
               allLabels: labelsFor(st.doc, st.picked, st.start, st.end), fileName: fileNameFor(st.doc, st.start, st.end) };
    }
  };
}
