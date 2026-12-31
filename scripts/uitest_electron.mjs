// Packaged-app smoke test: launches the Windows build, waits for the canvas,
// runs CFD in the worker and reports metrics.   node scripts/uitest_electron.mjs [exe]
import { _electron as electron } from 'playwright-core';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = process.argv[2] || path.join(here, '..', 'release', 'win-unpacked', 'AeroForge.exe');
if (!existsSync(exe)) throw new Error('missing exe: ' + exe);

const app = await electron.launch({ executablePath: exe, args: [], timeout: 60000 });
const page = await app.firstWindow({ timeout: 60000 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.waitForSelector('canvas', { timeout: 30000 });
await page.waitForTimeout(800);
const url = page.url();
const title = await page.title();
await page.locator('button', { hasText: 'CFD 実行' }).first().click();
await page.waitForFunction(() => window.__afStore.getState().cfdResult !== null, null, { timeout: 60000 });
const st = await page.evaluate(() => {
  const m = window.__afStore.getState().cfdResult.metrics;
  return { cd: m.cd, cl: m.cl, dragN: m.dragN, converged: m.converged };
});
console.log(JSON.stringify({ url, title, st, errors }, null, 2));
await app.close();
