#!/usr/bin/env node
/**
 * bds-api-probe.js — discover the bds.hcp.ma REST API (runs in GitHub Actions).
 * 1. extract every "api/..." string (with context) from the Angular bundles
 * 2. save GET /api/v1/subject-groups
 * 3. click through the app (menus, lists, tables), recording each API call and
 *    the first 4 KB of its JSON response
 * Output: docs/probe/api/{routes.txt, subject-groups.json, calls.jsonl, SUMMARY.md, shots/*.png}
 */
import fs from "fs";
import path from "path";
import { chromium } from "playwright";

const BASE = "https://bds.hcp.ma";
const OUT = path.resolve("docs/probe/api");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const UA = "Mozilla/5.0 (HCP-Charts probe; +github.com/yahyamassaoudiz-coder/hcp-charts-addin)";

// 1. bundles
const home = await (await fetch(BASE + "/", { headers: { "User-Agent": UA } })).text();
const scripts = [...new Set([...home.matchAll(/(?:src|href)="([^"]+\.js)"/g)].map(m => m[1]))];
const routes = new Map();
const queue = [...scripts];
const seenJs = new Set();
while (queue.length) {
  const s = queue.shift(); if (seenJs.has(s)) continue; seenJs.add(s);
  let js = "";
  try { js = await (await fetch(new URL(s, BASE + "/"), { headers: { "User-Agent": UA } })).text(); } catch { continue; }
  for (const m of js.matchAll(/["'`]\.?\/?(chunk-[A-Z0-9]+\.js)["'`]/g)) queue.push(m[1]);
  for (const m of js.matchAll(/api\/v\d[^"'`\s]{0,120}/g)) {
    const ctx = js.slice(Math.max(0, m.index - 160), m.index + 220).replace(/\s+/g, " ");
    if (!routes.has(m[0])) routes.set(m[0], `${s}: …${ctx}…`);
  }
  for (const m of js.matchAll(/(?:apiUrl|baseUrl|API_URL|environment)[^;]{0,200}/g)) routes.set("cfg:" + m[0].slice(0, 80), `${s}: ${m[0]}`);
}
fs.writeFileSync(path.join(OUT, "routes.txt"), [...routes].map(([r, c]) => `${r}\n    ${c}\n`).join("\n"));
console.log(`bundles: ${seenJs.size}, api strings: ${routes.size}`);

// 2. subject groups
const sg = await fetch(BASE + "/api/v1/subject-groups", { headers: { "User-Agent": UA, Accept: "application/json" } });
fs.writeFileSync(path.join(OUT, "subject-groups.json"), await sg.text());

// 3. click-through
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "fr-FR", userAgent: UA, viewport: { width: 1400, height: 1000 } });
const calls = [];
ctx.on("response", async (r) => {
  if (!/\/api\//.test(r.url())) return;
  let body = ""; try { body = (await r.text()).slice(0, 4000); } catch {}
  calls.push({ method: r.request().method(), status: r.status(), url: r.url(), post: r.request().postData()?.slice(0, 1000) || null, body });
});
const page = await ctx.newPage();
await page.goto(BASE + "/main/home", { waitUntil: "networkidle", timeout: 60000 });
await page.screenshot({ path: path.join(OUT, "shots/00-home.png") });
let shot = 1;
const clickable = "a, button, [role=button], [role=menuitem], [role=treeitem], mat-list-item, mat-tree-node, .mat-mdc-list-item, li, td, mat-expansion-panel-header, mat-option, [ng-reflect-router-link]";
const clicked = new Set();
for (let round = 0; round < 6; round++) {
  const els = await page.$$(clickable);
  let did = 0;
  for (const el of els) {
    if (did >= 6) break;
    let t = "";
    try { t = ((await el.innerText()) || "").trim().slice(0, 80); } catch { continue; }
    if (!t || clicked.has(t) || /connexion|login|english|العربية|contact|aide|help/i.test(t)) continue;
    if (!(await el.isVisible().catch(() => false))) continue;
    clicked.add(t);
    const before = calls.length;
    try { await el.click({ timeout: 3000 }); await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(800); } catch { continue; }
    if (calls.length > before) {
      did++;
      console.log(`  click "${t}" → ${calls.length - before} API call(s): ${calls.slice(before).map(c => c.url.replace(BASE, "")).join(", ")}`);
      await page.screenshot({ path: path.join(OUT, `shots/${String(shot++).padStart(2, "0")}.png`) });
    }
  }
  if (!did) break;
}
fs.writeFileSync(path.join(OUT, "page-final.html"), await page.content());
await browser.close();

fs.writeFileSync(path.join(OUT, "calls.jsonl"), calls.map(c => JSON.stringify(c)).join("\n") + "\n");
const pat = (u) => u.replace(BASE, "").replace(/\/\d+(?=\/|$|\?)/g, "/{id}").replace(/=[^&]+/g, "=…");
const counts = calls.reduce((m, c) => (m[c.method + " " + pat(c.url)] = (m[c.method + " " + pat(c.url)] || 0) + 1, m), {});
fs.writeFileSync(path.join(OUT, "SUMMARY.md"), ["# BDS API probe", "", new Date().toISOString(), "",
  `bundles ${seenJs.size} · api strings ${routes.size} · calls ${calls.length}`, "", "## Calls",
  ...Object.entries(counts).map(([k, v]) => `- ${v} × \`${k}\``), "", "## Route strings in the bundles", ...[...routes.keys()].map(r => `- \`${r}\``), ""].join("\n"));
console.log("done");
