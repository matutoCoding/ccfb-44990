/**
 * 浏览器端冒烟测试（本地 playwright + chromium）：
 * 1. 首页加载、IndexedDB 种子数据
 * 2. 六个页面可切换、无控制台错误
 * 3. WebGPU 可用性探测
 * 4. 预览页确定性自检与釉厚翻倍验证的 DOM 结果
 * 5. 对比页差异表
 */
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173/';
let failures = 0;
const ok = (c, m) => { console.log(c ? `  ✓ ${m}` : `  ✗ ${m}`); if (!c) failures++; };

const candidates = [
  'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe',
  'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1200/chrome-win64/chrome.exe',
];
const exe = candidates.find((p) => existsSync(p));
const launchOpts = { headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=default'] };
const browser = exe ? await chromium.launch({ ...launchOpts, executablePath: exe }) : await chromium.launch(launchOpts);
console.log('使用浏览器：', exe || 'playwright 默认');

const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

// 1. 首页
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.nav-item');
const navCount = await page.locator('.nav-item').count();
ok(navCount === 6, `六个导航项（实际 ${navCount}）`);
await page.waitForFunction(() => indexedDB.open('jun-kiln-sim'));
const recipeRows = await page.locator('.list-row').count();
ok(recipeRows >= 12, `釉方库列出 12 个配方（实际 ${recipeRows}）`);

// 2. 逐页切换
for (const route of ['vessels', 'loading', 'firing', 'preview', 'compare', 'glazes']) {
  await page.evaluate((r) => { location.hash = r; }, route);
  await page.waitForTimeout(450);
  const hasContent = await page.locator('.page-title').count();
  ok(hasContent > 0, `页面 ${route} 渲染`);
}

// 3. WebGPU 探测
const gpu = await page.evaluate(async () => {
  if (!navigator.gpu) return { available: false };
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { available: false, reason: 'no adapter' };
    await adapter.requestDevice();
    return { available: true };
  } catch (e) {
    return { available: false, reason: String(e) };
  }
});
console.log('  WebGPU 探测：', JSON.stringify(gpu));

// 4. 预览页自检
await page.evaluate(() => { location.hash = 'preview'; });
await page.waitForTimeout(1400);
await page.getByRole('button', { name: /确定性自检/ }).click();
await page.waitForTimeout(700);
const det = await page.locator('#check-box .warn-item').first().textContent();
ok(!!det && det.includes('✓'), `确定性自检通过：${(det || '').slice(0, 42)}…`);

await page.getByRole('button', { name: /釉厚翻倍/ }).click();
await page.waitForTimeout(700);
const thick = await page.locator('#check-box .warn-item').first().textContent();
ok(!!thick && thick.includes('✓'), `釉厚翻倍走向合理：${(thick || '').slice(0, 42)}…`);

// 5. 渲染模式与 FPS
await page.waitForTimeout(1500);
const mode = await page.locator('#hud-mode').textContent();
const fpsText = await page.locator('#hud-fps').textContent().catch(() => '无 FPS（CPU 兜底）');
console.log(`  渲染模式：${mode} / ${fpsText}`);
ok(!!mode, '预览 HUD 显示渲染模式');

// 6. 对比页
await page.evaluate(() => { location.hash = 'compare'; });
await page.waitForTimeout(1800);
const diffRows = await page.locator('.diff-table tbody tr').count();
ok(diffRows >= 8, `差异表生成（${diffRows} 行）`);

// 控制台错误（无头环境 WebGPU 相关报错属于预期，过滤）
const realErrors = errors.filter((e) => !/GPU|WebGPU|Dawn|unsafe-webgpu|No usable GPU|GL/i.test(e));
ok(realErrors.length === 0, `无页面级 JS 错误（${realErrors.length} 条）${realErrors[0] ? '：' + realErrors[0].slice(0, 160) : ''}`);
if (realErrors.length) console.log(realErrors.slice(0, 5).join('\n'));
console.log('全部控制台输出（含 GPU 诊断）：');
console.log(errors.slice(0, 8).map((e) => '  ' + e.slice(0, 200)).join('\n') || '  （无）');

await browser.close();
console.log(failures === 0 ? '\n冒烟测试全部通过 ✓' : `\n${failures} 项失败 ✗`);
process.exit(failures ? 1 : 0);
