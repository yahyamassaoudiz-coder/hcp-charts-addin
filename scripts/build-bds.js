#!/usr/bin/env node
/**
 * build-bds.js — EVERY indicator of HCP's statistical database (bds.hcp.ma)
 * ==========================================================================
 * The BDS is the database behind hcp.ma (~784 indicators, 7 themes). Its web
 * app reads a public JSON API, used here:
 *   GET https://bds.hcp.ma/api/v1/subject-groups      theme → subject → sub-subject → indicators
 *   GET https://bds.hcp.ma/api/v1/indicators/<code>   metadata, periods, dimensions, values
 * Values are keyed "<modalite ids joined by '.'>_<period>", e.g. "106.114.121_2015".
 *
 * Writes public/data/catalog/data_<code>.json in the same cube format as
 * build-catalog.js (so the add-in reads both the same way) and rebuilds
 * public/data/catalog/index.json. data.gov.ma datasets are a subset of the BDS
 * (same codes); a BDS failure keeps the previous file.
 *
 *   npm run bds                 all indicators
 *   npm run bds -- I3287 I4166  only these (for testing)
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parsePeriod, dominantFrequency } from "../src/utils/periods.js";
import { normalizeValue } from "../src/services/DataNormalizer.js";
import { keywordsOf } from "./build-catalog.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public/data/catalog");
const API = "https://bds.hcp.ma/api/v1";
const UA = "HCP-Charts/1.3 (+https://github.com/yahyamassaoudiz-coder/hcp-charts-addin)";
const CONCURRENCY = 4;
const FREQ = { AS: "annual", A: "annual", T: "quarterly", M: "monthly", S: "semiannual" };

async function getJson(url, attempt = 1) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(180000) });
    if (!r.ok) {
      if (r.status >= 500 && attempt < 3) throw new Error(`HTTP ${r.status}`);
      const e = new Error(`HTTP ${r.status}`); e.final = true; throw e;
    }
    return await r.json();
  } catch (e) {
    if (e.final || attempt >= 3) throw e;
    await new Promise(ok => setTimeout(ok, 3000 * attempt));
    return getJson(url, attempt + 1);
  }
}

/** Flatten the theme tree: one entry per indicator with its path. */
export function flattenTree(groups) {
  const out = [];
  for (const g of groups) for (const s of g.subjects || []) for (const ss of s.subSubjects || []) for (const i of ss.indicators || []) {
    out.push({ code: i.code, label: i.label, theme: g.label, subject: s.label, subSubject: ss.label });
  }
  return out;
}

/** BDS indicator JSON -> catalog cube { freq, periods, dims, rows, meta }. */
export function cubeFromBds(ind) {
  const dims = [...(ind.dimensions || [])].sort((a, b) => a.rank - b.rank).map(d => {
    const mods = [...d.modalites].sort((a, b) => a.rank - b.rank);
    return { name: d.label.trim(), mods, values: mods.map(m => m.label.trim()), default: (mods.find(m => m.total) || mods[0])?.label.trim() };
  });
  // value keys list modalite ids in an order that is not always the dimension
  // rank: map every id to (dimension, position) instead of assuming the order
  const where = new Map();
  dims.forEach((d, di) => d.mods.forEach((m, i) => where.set(String(m.id), [di, i])));
  const parsed = (ind.periods || []).map(p => ({ raw: p, p: parsePeriod(p) })).filter(x => x.p);
  if (!parsed.length) throw new Error("aucune période reconnue");
  parsed.sort((a, b) => a.p.key.localeCompare(b.p.key));
  const col = new Map(parsed.map((x, i) => [x.raw, i]));

  const rows = new Map();
  for (const [key, cell] of Object.entries(ind.data || {})) {
    const cut = key.lastIndexOf("_");
    const ids = cut < 0 ? [] : key.slice(0, cut).split(".");     // no dimension: key is just the period
    const period = cut < 0 ? key : key.slice(cut + 1);
    const c = col.get(period);
    if (c === undefined) continue;
    if (ids.length !== dims.length) continue;
    const d = new Array(dims.length);
    let okKey = true;
    for (const id of ids) {
      const w = where.get(id);
      if (!w || d[w[0]] !== undefined) { okKey = false; break; }
      d[w[0]] = w[1];
    }
    if (!okKey) continue;
    const v = normalizeValue(cell && typeof cell === "object" ? cell.value : cell);
    const rk = d.join(".");
    if (!rows.has(rk)) rows.set(rk, { d, v: new Array(parsed.length).fill(null) });
    rows.get(rk).v[c] = v;
  }
  const outRows = [...rows.values()].filter(r => r.v.some(x => x !== null))
    .sort((a, b) => { for (let k = 0; k < a.d.length; k++) if (a.d[k] !== b.d[k]) return a.d[k] - b.d[k]; return 0; });
  const m = ind.metaData || {};
  const clean = (s) => (s && s !== "ND" ? String(s).trim() : undefined);
  return {
    freq: FREQ[m.frequency] || dominantFrequency(parsed.map(x => x.p)),
    periods: parsed.map(x => ({ key: x.p.key, label: x.p.label })),
    dims: dims.map(({ name, values, default: def }) => ({ name, values, default: def })),
    rows: outRows,
    meta: { unit: clean(m.unit), source: clean(m.source), definition: clean(m.definitionFr), method: clean(m.methodOfCalculationFr), notes: clean(m.footNotesFr) }
  };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function main() {
  const only = process.argv.slice(2).filter(a => /^I\d+$/i.test(a)).map(a => a.toUpperCase());
  fs.mkdirSync(OUT, { recursive: true });
  const tree = flattenTree(await getJson(`${API}/subject-groups`));
  const todo = only.length ? tree.filter(t => only.includes(t.code)) : tree;
  const indexPath = path.join(OUT, "index.json");
  const prev = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, "utf8")) : { datasets: [] };
  const prevById = Object.fromEntries(prev.datasets.map(d => [d.id, d]));
  console.log(`  BDS : ${tree.length} indicateurs${only.length ? ` (${todo.length} demandés)` : ""}`);

  let done = 0;
  const results = await pool(todo, CONCURRENCY, async (t) => {
    const id = `data_${t.code.toLowerCase()}`;
    const file = path.join(OUT, `${id}.json`);
    try {
      const ind = await getJson(`${API}/indicators/${encodeURIComponent(t.code)}`);
      const cube = cubeFromBds(ind);
      if (!cube.rows.length) throw new Error("aucune valeur");
      const { meta, ...rest } = cube;
      fs.writeFileSync(file, JSON.stringify({
        id, code: t.code, title: (ind.label || t.label).trim(), source: "bds",
        url: "https://bds.hcp.ma/main/home", modified: ind.updatingDate ? new Date(ind.updatingDate).toISOString() : null,
        discontinued: !!ind.isShutOff, meta, ...rest
      }));
      const kb = Math.round(fs.statSync(file).size / 1024);
      if (++done % 50 === 0) console.log(`  … ${done}/${todo.length}`);
      return { ok: true, entry: {
        id, code: t.code, title: (ind.label || t.label).trim(), theme: t.theme, subject: t.subject, subSubject: t.subSubject,
        keywords: keywordsOf(t.label), freq: cube.freq, unit: meta.unit || "",
        first: cube.periods[0]?.label, last: cube.periods.at(-1)?.label,
        dims: cube.dims.map(d => ({ name: d.name, count: d.values.length })), rows: cube.rows.length, kb,
        modified: ind.updatingDate ? new Date(ind.updatingDate).toISOString() : null, discontinued: !!ind.isShutOff || undefined
      }, line: ["✅", t.code, t.label, `${cube.periods[0]?.label} → ${cube.periods.at(-1)?.label}`, `${cube.rows.length} séries · ${kb} Ko`] };
    } catch (e) {
      done++;
      if (prevById[id] && fs.existsSync(file)) return { ok: false, entry: { ...prevById[id], stale: true }, line: ["🟡", t.code, t.label, "", `copie précédente — ${e.message}`] };
      return { ok: false, entry: null, line: ["❌", t.code, t.label, "", e.message] };
    }
  });

  // merge: refreshed BDS entries + untouched previous entries (partial runs, data.gov.ma-only ids)
  const byId = new Map(prev.datasets.map(d => [d.id, d]));
  for (const r of results) if (r.entry) byId.set(r.entry.id, r.entry);
  if (!only.length) {
    const live = new Set(tree.map(t => `data_${t.code.toLowerCase()}`));
    for (const id of [...byId.keys()]) if (!live.has(id) && byId.get(id).theme !== undefined && byId.get(id).subject !== undefined) byId.delete(id);
  }
  const entries = [...byId.values()].sort((a, b) => (a.theme || "").localeCompare(b.theme || "", "fr") || (a.subject || "").localeCompare(b.subject || "", "fr") || a.title.localeCompare(b.title, "fr"));
  fs.writeFileSync(indexPath, JSON.stringify({ generatedAt: new Date().toISOString(), source: "bds.hcp.ma", count: entries.length, datasets: entries }, null, 1) + "\n");

  const ok = results.filter(r => r.ok).length, lines = results.map(r => r.line);
  const report = [`# Base de données statistiques HCP — ${ok}/${todo.length} indicateurs actualisés`, "", `Généré le ${new Date().toISOString()} · ${entries.length} au total dans le catalogue`, "",
    "| | Code | Indicateur | Période | Détail |", "|---|---|---|---|---|",
    ...lines.filter(l => l[0] !== "✅").concat(lines.filter(l => l[0] === "✅")).map(l => `| ${l.map(c => String(c ?? "").replace(/\|/g, "/")).join(" | ")} |`), ""].join("\n");
  fs.writeFileSync(path.join(ROOT, "docs/BDS_REPORT.md"), report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.split("\n").slice(0, 60).join("\n") + "\n");
  console.log(`\n  BDS : ${ok}/${todo.length} actualisés · catalogue ${entries.length}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error("❌ " + e.message); process.exit(1); });
}
