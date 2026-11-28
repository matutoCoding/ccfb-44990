/** 1080p 下单件旋转 FPS 实测（软件 WebGPU 与真机有差异，只作量级参考） */
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const exe = ['C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe']
  .find((p) => existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto('http://127.0.0.1:5173/#preview', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const samples = [];
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(1000);
  const fps = await page.locator('#hud-fps').textContent().catch(() => null);
  samples.push(fps);
}
const mode = await page.locator('#hud-mode').textContent();
console.log('模式：', mode);
console.log('FPS 采样：', samples.join(' | '));
await browser.close();
