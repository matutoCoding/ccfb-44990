import { chromium } from 'playwright';
const exe = 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://127.0.0.1:5173/#compare', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 15000 }),
  page.getByRole('button', { name: /截图并导出/ }).click(),
]);
const path = await download.path();
const fs = await import('node:fs');
const html = fs.readFileSync(path, 'utf8');
const ok = html.includes('钧瓷窑变推演对比报告') && html.includes('data:image/png');
console.log('报告文件名：', download.suggestedFilename());
console.log('含报告标题与内嵌 PNG 截图：', ok ? '✓' : '✗', `（${(html.length / 1024).toFixed(1)} KB）`);
console.log('页面错误：', errs.length ? errs : '无');
await browser.close();
