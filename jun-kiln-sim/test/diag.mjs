/** WebGPU 管线诊断：抓完整 validation message + 检查 canvas 是否非清屏色 */
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const exe = ['C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe']
  .find((p) => existsSync(p));
const browser = await chromium.launch({
  headless: true,
  executablePath: exe,
  args: ['--enable-unsafe-webgpu'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));

await page.goto('http://127.0.0.1:5173/#preview', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

const diag = await page.evaluate(async () => {
  const canvas = document.querySelector('.canvas-wrap canvas');
  if (!canvas) return { hasCanvas: false };
  // 读回 WebGPU 画布像素：截图方式
  const url = canvas.toDataURL('image/png');
  const img = new Image();
  await new Promise((r) => { img.onload = r; img.src = url; });
  const c2 = document.createElement('canvas');
  c2.width = 64; c2.height = 64;
  const ctx = c2.getContext('2d');
  ctx.drawImage(img, 0, 0, 64, 64);
  const data = ctx.getImageData(0, 0, 64, 64).data;
  let nonBg = 0, sumR = 0, sumG = 0, sumB = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    sumR += r; sumG += g; sumB += b; n++;
    // 清屏色约 (19,21,24)
    if (Math.abs(r - 19) + Math.abs(g - 21) + Math.abs(b - 24) > 30) nonBg++;
  }
  return {
    hasCanvas: true,
    canvasSize: [canvas.width, canvas.height],
    nonBgRatio: nonBg / n,
    avgColor: [Math.round(sumR / n), Math.round(sumG / n), Math.round(sumB / n)],
  };
});
console.log('画布诊断：', JSON.stringify(diag, null, 2));
console.log('\n错误（完整）：');
for (const e of errs) console.log('— ' + e);
await browser.close();
