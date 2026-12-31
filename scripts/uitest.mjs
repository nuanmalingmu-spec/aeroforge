// Headless UI smoke test (uses the locally installed Chrome via playwright-core).
//   node scripts/uitest.mjs [url]
// Requires the Vite dev server to be running (default http://127.0.0.1:5178).
import { chromium } from 'playwright-core';
import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:5178/';
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });

const candidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const exe = candidates.find((p) => existsSync(p));
if (!exe) { console.error('No Chrome/Edge found'); process.exit(1); }

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--disable-gpu-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(url, { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('canvas');
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(shots, '01-initial.png') });

const store = () => page.evaluate(() => {
  const s = window.__afStore.getState();
  return { busy: s.cfdBusy, hasCfd: !!s.cfdResult, hasThermal: !!s.thermalResult, hasStruct: !!s.structResult, hasMesh: !!s.meshReport, logs: s.logs.slice(-6).map((l) => l.kind + ': ' + l.text) };
});

// ---- CFD ----
await page.getByRole('button', { name: /CFD 実行|再計算/ }).click();
await page.waitForFunction(() => !window.__afStore.getState().cfdBusy && !!window.__afStore.getState().cfdResult, null, { timeout: 120000 });
await page.waitForTimeout(900);
const cfdCheck = await page.evaluate(() => {
  const s = window.__afStore.getState();
  const af = window.__af;
  const col = af.bodyMesh.geometry.getAttribute('color');
  const mat = af.bodyMat;
  return {
    cd: s.cfdResult.metrics.cd, cl: s.cfdResult.metrics.cl, cdBusy: s.cfdBusy,
    viewModeRef: af.viewModeRef.current,
    hasColorAttr: !!col, colorCount: col ? col.count : 0,
    vertexColors: mat.vertexColors, matType: mat.type,
    resultChildren: af.resultGroup.children.length,
  };
});
await page.screenshot({ path: path.join(shots, '02-cfd-cp.png') });

// Streamline view
await page.getByRole('button', { name: '気流' }).click();
await page.waitForTimeout(700);
await page.screenshot({ path: path.join(shots, '03-cfd-stream.png') });

console.log('CFD CHECK', JSON.stringify(cfdCheck));

const bottomTab = (name) => page.locator('.bottom-tabs button', { hasText: name }).first();

// ---- Thermal ----
await bottomTab('熱解析').click();
await page.getByRole('button', { name: /熱解析 実行/ }).click();
await page.waitForFunction(() => !!window.__afStore.getState().thermalResult, null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(shots, '04-thermal.png') });

// ---- Structural ----
await bottomTab('構造解析').click();
await page.getByRole('button', { name: /構造解析 実行/ }).click();
await page.waitForFunction(() => !!window.__afStore.getState().structResult, null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(shots, '05-struct.png') });

// ---- Mesh ----
await bottomTab('解析メッシュ').click();
await page.getByRole('button', { name: /メッシュ生成・検査/ }).click();
await page.waitForFunction(() => !!window.__afStore.getState().meshReport, null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(shots, '06-mesh.png') });

// ---- Compare tab ----
await bottomTab('比較').click();
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(shots, '07-compare.png') });

const final = await store();
console.log(JSON.stringify({ final, errors }, null, 2));
await browser.close();
