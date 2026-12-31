// Interior/x-ray visibility check. Run while the dev server is up:
//   node scripts/uitest_interior.mjs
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
await page.waitForTimeout(1000);

// Parts tab -> click the interior seat row.
await page.locator('.left-panel .panel-tabs button', { hasText: '部品' }).first().click();
await page.waitForTimeout(300);
const xray0 = await page.evaluate(() => window.__afStore.getState().xray);
await page.locator('.part-row', { hasText: 'フロントシート 左' }).first().click();
await page.waitForTimeout(900);
const st1 = await page.evaluate(() => {
  const s = window.__afStore.getState();
  const af = window.__af;
  return { xray: s.xray, selection: s.selection, opacity: af.bodyMat.opacity, transparent: af.bodyMat.transparent, depthWrite: af.bodyMat.depthWrite };
});
await page.screenshot({ path: path.join(shots, '10-interior-xray.png') });

// Toggle 透視 off via toolbar -> should be opaque again.
await page.getByRole('button', { name: '透視' }).click();
await page.waitForTimeout(500);
const st2 = await page.evaluate(() => {
  const s = window.__afStore.getState();
  const af = window.__af;
  return { xray: s.xray, opacity: af.bodyMat.opacity, transparent: af.bodyMat.transparent, depthWrite: af.bodyMat.depthWrite };
});
await page.screenshot({ path: path.join(shots, '11-interior-noxray.png') });

console.log(JSON.stringify({ xray0, st1, st2, errors }, null, 2));
await browser.close();
