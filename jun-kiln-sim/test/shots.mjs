/** 截三张图：预览、对比、釉方库，存到 test/shots/ 人工核对 */
import { chromium } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';

const exe = ['C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe']
  .find((p) => existsSync(p));
mkdirSync('test/shots', { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

for (const [route, name, wait] of [
  ['glazes', '1-glazes', 800],
  ['vessels', '2-vessels', 800],
  ['loading', '3-loading', 800],
  ['firing', '4-firing', 800],
  ['preview', '5-preview', 2500],
  ['compare', '6-compare', 3000],
]) {
  await page.goto(`http://127.0.0.1:5173/#${route}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `test/shots/${name}.png`, fullPage: false });
  console.log('saved', name);
}
console.log('errors:', errs.length ? errs : 'none');
await browser.close();
