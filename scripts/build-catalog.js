#!/usr/bin/env node
/**
 * build-catalog.js — EVERY HCP dataset on data.gov.ma -> public/data/catalog/
 * ===========================================================================
 * Runs nightly in GitHub Actions after map-indicators (which refreshes
 * src/constants/hcpCatalog.json from CKAN package_search, so new HCP datasets
 * are picked up automatically).
 *
 * For each dataset: download its *_data.xlsx and *_metadata.xlsx, then write
 *   public/data/catalog/<dataset>.json
 *     { id, title, url, meta:{definition, periodicity, unit, source},
 *       freq, periods:[{key,label}], dims:[{name, values, default}],
 *       rows:[{ d:[valueIndex per dim], v:[value per period] }] }
 *   public/data/catalog/index.json   (list used by the "Catalogue complet" UI)
 * A dataset that fails to download keeps its previous file.
 *
 *   npm run catalog
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import Papa from "papaparse";
import { readXlsx } from "../src/utils/xlsxReader.js";
import { tableFromMatrix } from "../src/utils/table.js";
import { parsePeriod, dominantFrequency } from "../src/utils/periods.js";
import { normalizeValue } from "../src/services/DataNormalizer.js";
import { UA, MAX_BYTES } from "./map-indicators.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public/data/catalog");
const DEFAULT_RE = /^(total|ensemble|national|tous|toutes|ensemble national|maroc)\b/i;

export const THEMES = [
  ["Prix", /indice des prix|indice du co[uû]t|\bipc\b|\bipp\b|inflation/i],
  ["Commerce extérieur", /export|import|commerce ext/i],
  ["Comptes nationaux", /pib|produit int[ée]rieur|valeur.? ajout|revenu national|[ée]pargne|consommation finale|consommations? interm[ée]diaires|formation brut|comptes|d[ée]composition|variation de stocks|subventions sur|imp[oô]ts sur les produits/i],
  ["Emploi et chômage", /ch[oô]m|emploi|taux (net )?d.activit|population active|actifs|sous-emploi|travail/i],
  ["Population et ménages", /population|d[ée]mograph|m[ée]nage|naissance|d[ée]c[eè]s|recensement|rgph/i],
  ["Conjoncture et entreprises", /conjoncture|enqu[eê]te.*(entreprise|industrie)|production industrielle|opinion|confiance/i]
];
export const themeOf = (title) => (THEMES.find(([, re]) => re.test(title)) || ["Autres"])[0];

/** Search aliases: HCP titles spell out what users type as acronyms. */
const ALIASES = [
  [/produit int[ée]rieur brut/i, "pib"], [/consommation/i, "ipc inflation"], [/indice des prix [àa] la production/i, "ipp"],
  [/formation brut/i, "fbcf investissement"], [/ch[oô]mage/i, "chomeurs"], [/valeur.? ajout/i, "va"]
];
export const keywordsOf = (title) => ALIASES.filter(([re]) => re.test(title)).map(([, k]) => k).join(" ");

async function download(url, attempt = 1) {
  let r;
  try {
    r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
  } catch (e) {
    if (attempt < 3) { await new Promise(ok => setTimeout(ok, 2000 * attempt)); return download(url, attempt + 1); }
    throw new Error(`réseau : ${e.message}`);
  }
  if (!r.ok) {
    if (attempt < 3 && r.status >= 500) { await new Promise(ok => setTimeout(ok, 2000 * attempt)); return download(url, attempt + 1); }
    throw new Error(`download ${r.status}`);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("file > 25 MB");
  return buf;
}

async function matrixOf(buf, format) {
  if ((format || "").toUpperCase() === "CSV") {
    return Papa.parse(buf.toString("utf8").replace(/^﻿/, ""), { header: false, skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t", "|"] }).data;
  }
  return (await readXlsx(buf)).matrix;
}

/** Metadata sheet: two columns, label | value. */
export function parseMetadata(matrix) {
  const meta = {};
  const keys = { "definition": "definition", "periodicite": "periodicity", "unite": "unit", "source": "source", "l indicateur": "title" };
  for (const row of matrix) {
    if (!row || row[0] == null) continue;
    const k = String(row[0]).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
    if (keys[k] && row[1] != null) meta[keys[k]] = String(row[1]).trim();
  }
  return meta;
}

/** Data sheet -> compact cube. */
export function buildCube(matrix) {
  const { headers, rows } = tableFromMatrix(matrix);
  const periodCols = headers.map(h => ({ h, p: parsePeriod(h) })).filter(x => x.p);
  if (!periodCols.length) throw new Error("aucune colonne de période reconnue");
  const periodSet = new Set(periodCols.map(x => x.h));
  const dimNames = headers.filter(h => !periodSet.has(h) && rows.some(r => r[h] !== null && r[h] !== undefined && String(r[h]).trim() !== ""));

  const order = [...periodCols].sort((a, b) => a.p.key.localeCompare(b.p.key));
  const dims = dimNames.map(name => ({ name, values: [] }));
  const index = dims.map(() => new Map());
  const out = [];
  for (const r of rows) {
    const v = order.map(({ h }) => normalizeValue(r[h]));
    if (v.every(x => x === null)) continue;
    const d = dims.map((dim, i) => {
      const val = String(r[dim.name] ?? "").replace(/\s+/g, " ").trim() || "—";
      if (!index[i].has(val)) { index[i].set(val, dim.values.length); dim.values.push(val); }
      return index[i].get(val);
    });
    out.push({ d, v });
  }
  for (const dim of dims) dim.default = dim.values.find(x => DEFAULT_RE.test(x)) ?? dim.values[0];
  return {
    freq: dominantFrequency(order.map(x => x.p)),
    periods: order.map(({ p }) => ({ key: p.key, label: p.label })),
    dims,
    rows: out
  };
}

const pickRes = (ds, re) => (ds.resources || []).find(r => re.test(r.name || r.url || ""));

async function main() {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "src/constants/hcpCatalog.json"), "utf8"));
  fs.mkdirSync(OUT, { recursive: true });
  const indexPath = path.join(OUT, "index.json");
  const prev = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, "utf8")) : { datasets: [] };
  const prevById = Object.fromEntries(prev.datasets.map(d => [d.id, d]));
  const entries = [], report = [];

  for (const ds of catalog) {
    const dataRes = pickRes(ds, /_data\.(xlsx|csv)$/i) || (ds.resources || []).find(r => !/metadata/i.test(r.name || ""));
    const metaRes = pickRes(ds, /metadata/i);
    const file = path.join(OUT, `${ds.name}.json`);
    try {
      if (!dataRes) throw new Error("pas de ressource de données");
      const cube = buildCube(await matrixOf(await download(dataRes.url), dataRes.format));
      let meta = {};
      if (metaRes) { try { meta = parseMetadata(await matrixOf(await download(metaRes.url), metaRes.format)); } catch { /* optional */ } }
      const doc = {
        id: ds.name, title: ds.title, modified: ds.modified || null,
        url: `https://data.gov.ma/data/fr/dataset/${ds.name}`, resourceUrl: dataRes.url,
        meta, ...cube
      };
      fs.writeFileSync(file, JSON.stringify(doc));
      const kb = Math.round(fs.statSync(file).size / 1024);
      entries.push({
        id: ds.name, title: ds.title, theme: themeOf(ds.title), keywords: keywordsOf(ds.title), freq: cube.freq, unit: meta.unit || "",
        first: cube.periods[0]?.label, last: cube.periods.at(-1)?.label,
        dims: cube.dims.map(d => ({ name: d.name, count: d.values.length })),
        rows: cube.rows.length, kb, modified: ds.modified || null
      });
      report.push(["✅", ds.title, `${cube.periods[0]?.label} → ${cube.periods.at(-1)?.label}`, `${cube.rows.length} séries · ${kb} Ko`]);
    } catch (e) {
      if (prevById[ds.name] && fs.existsSync(file)) {
        entries.push({ ...prevById[ds.name], stale: true });
        report.push(["🟡", ds.title, "", `ancienne copie conservée — ${e.message}`]);
      } else {
        report.push(["❌", ds.title, "", e.message]);
      }
    }
    console.log(`  ${report.at(-1)[0]} ${ds.name}`);
    await new Promise(r => setTimeout(r, 150));
  }

  // keep entries written by build-bds.js (not on data.gov.ma) so a BDS outage never shrinks the catalog
  const mine = new Set(entries.map(e => e.id));
  for (const d of prev.datasets) if (!mine.has(d.id) && d.subject !== undefined) entries.push(d);
  entries.sort((a, b) => (a.theme || "").localeCompare(b.theme || "", "fr") || a.title.localeCompare(b.title, "fr"));
  fs.writeFileSync(indexPath, JSON.stringify({ generatedAt: new Date().toISOString(), count: entries.length, datasets: entries }, null, 1) + "\n");
  // problems, kept in the repo (the Actions summary needs a login to read)
  fs.writeFileSync(path.join(ROOT, "docs/CATALOG_REPORT.md"), [
    `# Catalogue HCP — ${entries.length}/${catalog.length} jeux`, "", `Généré le ${new Date().toISOString()}`, "",
    "| | Jeu de données | Période | Détail |", "|---|---|---|---|",
    ...report.map(r => `| ${r.map(c => String(c).replace(/\|/g, "/")).join(" | ")} |`), ""
  ].join("\n"));
  const ok = entries.filter(e => !e.stale).length;
  console.log(`\n  catalogue : ${entries.length}/${catalog.length} jeux (${ok} actualisés)`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      `## Catalogue complet HCP — ${entries.length}/${catalog.length} jeux de données`, "",
      "| | Jeu de données | Période | Détail |", "|---|---|---|---|",
      ...report.map(r => `| ${r.map(c => String(c).replace(/\|/g, "/")).join(" | ")} |`), ""
    ].join("\n"));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error("❌ " + e.message); process.exit(1); });
}
