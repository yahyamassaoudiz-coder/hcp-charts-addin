#!/usr/bin/env node
// Save a trimmed view of BDS indicators that failed conversion (runs in GitHub Actions).
import fs from "fs";
const codes = process.argv.slice(2);
fs.mkdirSync("docs/probe/fail", { recursive: true });
for (const c of codes) {
  try {
    const r = await fetch(`https://bds.hcp.ma/api/v1/indicators/${c}`, { headers: { Accept: "application/json", "User-Agent": "HCP-Charts probe" } });
    const j = await r.json();
    const data = j.data && typeof j.data === "object" ? Object.entries(j.data) : [];
    fs.writeFileSync(`docs/probe/fail/${c}.json`, JSON.stringify({
      status: r.status, keys: Object.keys(j), label: j.label, metaData: j.metaData, isShutOff: j.isShutOff, shutOffComment: j.shutOffComment,
      periods: j.periods, dataType: Array.isArray(j.data) ? "array" : typeof j.data, dataCount: data.length,
      dataSample: data.slice(0, 8), dataArraySample: Array.isArray(j.data) ? j.data.slice(0, 5) : undefined,
      dimensions: (j.dimensions || []).map(d => ({ id: d.id, rank: d.rank, label: d.label, modalites: (d.modalites || []).slice(0, 6).map(m => [m.id, m.label, m.total]), n: (d.modalites || []).length })),
      other: Object.fromEntries(Object.entries(j).filter(([k]) => !["data", "dimensions", "periods", "metaData", "label"].includes(k)).map(([k, v]) => [k, JSON.stringify(v).slice(0, 300)]))
    }, null, 1));
    console.log(c, r.status, (j.periods || []).slice(0, 3), data.length);
  } catch (e) { console.log(c, "ERR", e.message); }
}
