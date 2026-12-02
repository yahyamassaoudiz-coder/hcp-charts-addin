#!/usr/bin/env node
/**
 * bds-probe.js — map how bds.hcp.ma (HCP's statistical database) serves data.
 * Runs in GitHub Actions (this sandbox cannot reach hcp.ma). Writes docs/probe/:
 *   pages/*.html        raw HTML of visited pages (first 60)
 *   links.tsv           every same-site link found (url, text, page)
 *   network.tsv         every request the pages make (method, type, status, url)
 *   downloads.tsv       links that look like files/exports (xls, csv, export, download…)
 *   SUMMARY.md          counts + the most frequent URL patterns
 */
import fs from "fs";
import path from "path";
import { chromium } from "playwright";

const START = process.argv[2] || "https://bds.hcp.ma/";
const OUT = path.resolve("docs/probe");
const MAX_PAGES = 60;
const host = new URL(START).hostname;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "pages"), { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "fr-FR", userAgent: "Mozilla/5.0 (HCP-Charts probe; +github.com/yahyamassaoudiz-coder/hcp-charts-addin)" });
const network = [], links = new Map(), downloads = new Map();
ctx.on("request", r => network.push([r.method(), r.resourceType(), "", r.url(), r.postData()?.slice(0, 300) || ""]));
ctx.on("response", r => { const n = network.findLast(x => x[3] === r.url() && x[2] === ""); if (n) { n[2] = r.status(); n.push(r.headers()["content-type"] || ""); } });

const queue = [START], seen = new Set();
const FILE_RE = /\.(xlsx?|csv|json|xml|pdf|zip)(\?|$)|export|download|telecharg|excel|api\//i;
let n = 0;
while (queue.length && n < MAX_PAGES) {
  const url = queue.shift();
  if (seen.has(url)) continue;
  seen.add(url);
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
    await page.waitForTimeout(1500);
    n++;
    fs.writeFileSync(path.join(OUT, "pages", String(n).padStart(2, "0") + "_" + url.replace(/[^a-z0-9]+/gi, "_").slice(0, 80) + ".html"), await page.content());
    const found = await page.$$eval("a[href], [onclick], form[action], option[value]", els => els.map(e => ({
      href: e.href || e.getAttribute("action") || e.getAttribute("onclick") || e.value || "", text: (e.textContent || "").trim().slice(0, 120), tag: e.tagName })));
    for (const f of found) {
      let abs; try { abs = new URL(f.href, url).toString(); } catch { abs = f.href; }
      if (FILE_RE.test(abs) || FILE_RE.test(f.text)) downloads.set(abs, [f.tag, f.text, url]);
      if (/^https?:/.test(abs) && new URL(abs).hostname === host) {
        if (!links.has(abs)) links.set(abs, [f.text, url]);
        const clean = abs.split("#")[0];
        if (!seen.has(clean) && !FILE_RE.test(clean) && queue.length < 400) queue.push(clean);
      }
    }
    console.log(`  ${n} ${url} — ${found.length} links`);
  } catch (e) {
    console.log(`  ✗ ${url}: ${e.message.split("\n")[0]}`);
  } finally { await page.close(); }
}
await browser.close();

const tsv = (rows) => rows.map(r => r.map(c => String(c ?? "").replace(/[\t\n]/g, " ")).join("\t")).join("\n") + "\n";
fs.writeFileSync(path.join(OUT, "links.tsv"), tsv([...links].map(([u, [t, p]]) => [u, t, p])));
fs.writeFileSync(path.join(OUT, "network.tsv"), tsv(network));
fs.writeFileSync(path.join(OUT, "downloads.tsv"), tsv([...downloads].map(([u, r]) => [u, ...r])));
const pattern = (u) => { try { const x = new URL(u); return x.hostname + x.pathname.replace(/\d+/g, "N").replace(/[^/]{40,}/g, "…") + (x.search ? "?" + [...x.searchParams.keys()].join("&") : ""); } catch { return u.slice(0, 80); } };
const top = (arr) => Object.entries(arr.reduce((m, u) => (m[pattern(u)] = (m[pattern(u)] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]).slice(0, 40);
fs.writeFileSync(path.join(OUT, "SUMMARY.md"), [
  `# BDS probe — ${START}`, "", `${new Date().toISOString()} · ${n} pages · ${links.size} links · ${network.length} requests · ${downloads.size} download-like`, "",
  "## Link patterns", ...top([...links.keys()]).map(([p, c]) => `- ${c} × \`${p}\``), "",
  "## XHR / fetch / document requests", ...top(network.filter(r => ["xhr", "fetch", "document"].includes(r[1])).map(r => r[3])).map(([p, c]) => `- ${c} × \`${p}\``), "",
  "## Download-like", ...[...downloads].slice(0, 60).map(([u, [tag, t]]) => `- [${tag}] ${t} — \`${u.slice(0, 200)}\``), ""
].join("\n"));
console.log(`done: ${n} pages`);
