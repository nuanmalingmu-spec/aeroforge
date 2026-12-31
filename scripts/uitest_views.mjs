// X-ray interior check from several orbit angles. Run while the dev server is up:
//   node scripts/uitest_views.mjs
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });
const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(process.argv[2] || 'http://127.0.0.1:5178/', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('canvas');
await page.waitForTimeout(800);

// X-ray on from the toolbar, collapse the bottom panel to get a taller viewport.
await page.getByRole('button', { name: '透視' }).click();
const minBtn = page.locator('.bottom-panel button', { hasText: '最小化' });
if (await minBtn.count()) await minBtn.first().click();
await page.waitForTimeout(500);

const views = [
  { name: '20-xray-side', pos: [0.2, 1.25, 6.2], tgt: [0, 0.85, 0] },
  { name: '21-xray-top', pos: [0.05, 7.5, 0.6], tgt: [0, 0.7, 0] },
  { name: '22-xray-front34', pos: [3.6, 2.0, 3.6], tgt: [0.2, 0.85, 0] },
];
for (const v of views) {
  await page.evaluate(({ pos, tgt }) => {
    const af = window.__af;
    af.camera.position.set(pos[0], pos[1], pos[2]);
    af.controls.target.set(tgt[0], tgt[1], tgt[2]);
    af.controls.update();
  }, v);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, v.name + '.png') });
}
console.log(JSON.stringify({ errors }));
await browser.close();
