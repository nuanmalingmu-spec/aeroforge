// Headless UI check: run CFD from a clean state and screenshot the Cp view.
//   node scripts/uitest_cfd.mjs
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });
const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(process.argv[2] || 'http://127.0.0.1:5178/', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('canvas');
await page.waitForTimeout(800);

await page.locator('button', { hasText: 'CFD 実行' }).first().click();
await page.waitForFunction(() => window.__afStore.getState().cfdResult !== null, null, { timeout: 60000 });
await page.waitForTimeout(1200);
const st = await page.evaluate(() => {
  const s = window.__afStore.getState();
  const m = s.cfdResult.metrics;
  return { cd: m.cd, cl: m.cl, converged: m.converged, legend: document.querySelector('.viewport-legend')?.textContent };
});
await page.screenshot({ path: path.join(shots, '12-cfd-cp.png') });
console.log(JSON.stringify({ st, errors }, null, 2));
await browser.close();
