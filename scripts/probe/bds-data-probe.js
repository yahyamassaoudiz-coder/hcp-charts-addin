#!/usr/bin/env node
/**
 * bds-data-probe.js — find how bds.hcp.ma returns one indicator's data.
 * Output: docs/probe/data/{candidates.md, bundle-uri.txt, calls.jsonl, shots/}
 */
import fs from "fs";
import path from "path";
import { chromium } from "playwright";

const BASE = "https://bds.hcp.ma";
const OUT = path.resolve("docs/probe/data");
const CODE = process.argv[2] || "I3287";
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const UA = "Mozilla/5.0 (HCP-Charts probe; +github.com/yahyamassaoudiz-coder/hcp-charts-addin)";
const get = async (u, accept = "application/json") => {
  try {
    const r = await fetch(u, { headers: { "User-Agent": UA, Accept: accept } });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get("content-type") || "", disp: r.headers.get("content-disposition") || "", size: buf.length, head: buf.subarray(0, 2500).toString("utf8") };
  } catch (e) { return { status: "ERR " + e.message }; }
};

// 1. bundle contexts around the API base and http calls
const home = await (await fetch(BASE + "/", { headers: { "User-Agent": UA } })).text();
const queue = [...new Set([...home.matchAll(/src="([^"]+\.js)"/g)].map(m => m[1]))], seen = new Set(), ctx = [];
while (queue.length) {
  const s = queue.shift(); if (seen.has(s)) continue; seen.add(s);
  const js = await (await fetch(new URL(s, BASE + "/"), { headers: { "User-Agent": UA } })).text();
  for (const m of js.matchAll(/["'`]\.?\/?(chunk-[A-Z0-9]+\.js)["'`]/g)) queue.push(m[1]);
  for (const re of [/\.uri\s*\+\s*["'`][^"'`]*["'`]/g, /uri:\s*["'`][^"'`]+["'`]/g, /\.get\(|\.post\(/g, /path:\s*["'`][^"'`]+["'`]/g, /\/export|\/download|xlsx|\/data["'`]/g]) {
    for (const m of js.matchAll(re)) ctx.push(`${s} [${re.source}] …${js.slice(Math.max(0, m.index - 200), m.index + 260).replace(/\s+/g, " ")}…`);
  }
}
fs.writeFileSync(path.join(OUT, "bundle-uri.txt"), [...new Set(ctx)].join("\n\n"));

// 2. candidate endpoints
const cands = ["", "/data", "/values", "/series", "/metadata", "/meta", "/dimensions", "/table", "/export", "/download", "/excel", "/xlsx", "/csv", "/observations"]
  .map(sfx => `${BASE}/api/v1/indicators/${CODE}${sfx}`)
  .concat([`${BASE}/api/v1/indicators?code=${CODE}`, `${BASE}/api/v1/data/${CODE}`, `${BASE}/api/v1/indicator/${CODE}`, `${BASE}/api/v1/indicators`]);
const lines = ["# Candidate endpoints for " + CODE, ""];
for (const u of cands) {
  const r = await get(u);
  lines.push(`## ${u}`, `status ${r.status} · ${r.type} · ${r.size ?? ""} bytes ${r.disp ? "· " + r.disp : ""}`, "```", (r.head || "").slice(0, 1500), "```", "");
  console.log(r.status, u, r.type, r.size);
}
fs.writeFileSync(path.join(OUT, "candidates.md"), lines.join("\n"));

// 3. click down the tree to the indicator in a browser
const tree = JSON.parse((await get(`${BASE}/api/v1/subject-groups`)).head.length > 2400 ? await (await fetch(`${BASE}/api/v1/subject-groups`, { headers: { "User-Agent": UA } })).text() : "[]");
let pathLabels = null;
for (const g of tree) for (const s of g.subjects) for (const ss of s.subSubjects || []) for (const i of ss.indicators || []) if (i.code === CODE) pathLabels = [g.label, s.label, ss.label, i.label];
const browser = await chromium.launch();
const bctx = await browser.newContext({ locale: "fr-FR", userAgent: UA, viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
const calls = [];
bctx.on("response", async (r) => {
  if (!/\/api\//.test(r.url())) return;
  let body = ""; try { body = (await r.text()).slice(0, 6000); } catch {}
  calls.push({ method: r.request().method(), status: r.status(), url: r.url(), post: r.request().postData()?.slice(0, 2000) || null, type: r.headers()["content-type"], body });
});
const page = await bctx.newPage();
await page.goto(BASE + "/main/home", { waitUntil: "networkidle", timeout: 60000 });
console.log("path:", pathLabels);
let step = 0;
for (const label of pathLabels || []) {
  const loc = page.getByText(label, { exact: true }).first();
  try {
    await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
    await loc.click({ timeout: 8000 });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    console.log("  clicked:", label, "→", page.url());
  } catch (e) { console.log("  could not click:", label, e.message.split("\n")[0]); }
  await page.screenshot({ path: path.join(OUT, `shots/${++step}.png`), fullPage: true });
}
// try any export/download button on the indicator page
for (const txt of ["Exporter", "Télécharger", "Excel", "XLSX", "CSV", "Export"]) {
  const b = page.getByText(txt).first();
  if (await b.isVisible().catch(() => false)) {
    const dl = page.waitForEvent("download", { timeout: 15000 }).catch(() => null);
    await b.click().catch(() => {});
    const d = await dl;
    console.log("  button", txt, "→", d ? "download " + d.suggestedFilename() + " " + d.url().slice(0, 200) : "no download");
    if (d) { await d.saveAs(path.join(OUT, "download_" + d.suggestedFilename())); break; }
  }
}
fs.writeFileSync(path.join(OUT, "final.html"), await page.content());
fs.writeFileSync(path.join(OUT, "calls.jsonl"), calls.map(c => JSON.stringify(c)).join("\n") + "\n");
await browser.close();
console.log("calls:", calls.map(c => c.method + " " + c.url.replace(BASE, "")).join("\n  "));
