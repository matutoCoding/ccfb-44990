import { h, clear, select, numberInput, round, linearToCss, download } from '../ui/dom';
import { store } from '../core/store';
import { createPreview, type PreviewHandle } from '../ui/preview';
import type { SimParams } from '../core/types';
import { seedFromString } from '../core/random';

export async function renderCompare(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  let left: PreviewHandle | null = null;
  let right: PreviewHandle | null = null;

  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '对比与报告'),
      h('p', { class: 'page-desc' }, '两个配方或两个窑位并排推演，差异表自动给出颜色走向；可导出 PNG 截图与 HTML 报告（含全部参数、统计与均值色）。')),
  );

  const toolbar = h('div', { class: 'toolbar card' },
    h('button', { class: 'small', onclick: () => {
      // 快捷：同配方换窑位
      const ids = s.slots.map((x) => x.id);
      const i = ids.indexOf(s.compareParams.slotId);
      store.patchCompare({ slotId: ids[(i + 1) % ids.length] });
      paintAll();
    } }, '⇄ 右侧轮换窑位'),
    h('button', { class: 'small', onclick: () => {
      // 同参数复制到右侧，仅换种子
      store.patchCompare({ ...structuredClone(s.params), seed: s.params.seed + 777 });
      paintAll();
    } }, '同配方换种子'),
    h('span', { class: 'spacer' }),
    h('button', { class: 'primary', onclick: () => exportReport() }, '📷 截图并导出 HTML 报告'));
  root.append(toolbar);

  const cols = h('div', { class: 'compare-cols' });
  const colA = h('div', {});
  const colB = h('div', {});
  cols.append(colA, colB);
  root.append(cols);

  const diffCard = h('div', { class: 'card', style: 'margin-top:16px' });
  root.append(diffCard);

  function paramPanel(target: 'a' | 'b') {
    const p: SimParams = target === 'a' ? s.params : s.compareParams;
    const patch = target === 'a' ? store.patchParams.bind(store) : store.patchCompare.bind(store);
    return h('div', { class: 'card', style: 'margin-bottom:14px' },
      h('strong', { style: 'display:block;margin-bottom:8px' }, target === 'a' ? '方案 A（主参数）' : '方案 B（对照）'),
      h('label', { class: 'field' }, h('span', {}, '釉方'),
        select(p.recipeId, s.recipes.map((r) => ({ value: r.id, label: r.name })), (v) => { patch({ recipeId: v }); paintAll(); })),
      h('label', { class: 'field' }, h('span', {}, '窑位'),
        select(p.slotId, s.slots.map((sl) => ({ value: sl.id, label: `${sl.name} ${sl.tempBias >= 0 ? '+' : ''}${sl.tempBias}℃` })), (v) => { patch({ slotId: v }); paintAll(); })),
      h('label', { class: 'field' }, h('span', {}, '烧成曲线'),
        select(p.curveId, s.curves.map((c) => ({ value: c.id, label: c.name })), (v) => { patch({ curveId: v }); paintAll(); })),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px' },
        h('label', { class: 'field' }, h('span', {}, '种子'),
          numberInput(p.seed, 1, (v) => { patch({ seed: v | 0 }); paintAll(); })),
        h('label', { class: 'field' }, h('span', {}, '釉厚倍率'),
          numberInput(p.thicknessScale, 0.1, (v) => { patch({ thicknessScale: v }); paintAll(); }, 0.5, 2.5))),
    );
  }

  async function paintPreviews() {
    left?.dispose(); right?.dispose();
    clear(colA); clear(colB);
    colA.append(paramPanel('a'));
    colB.append(paramPanel('b'));
    const hostA = h('div', {});
    const hostB = h('div', {});
    colA.append(hostA); colB.append(hostB);
    [left, right] = await Promise.all([
      createPreview(structuredClone(s.params), { height: 420 }),
      createPreview(structuredClone(s.compareParams), { height: 420 }),
    ]);
    hostA.append(left.root);
    hostB.append(right.root);
    paintDiff();
  }

  function paintDiff() {
    clear(diffCard);
    const sa = left?.getStats(), sb = right?.getStats();
    const ra = left?.getResolved(), rb = right?.getResolved();
    if (!sa || !sb || !ra || !rb) return;
    diffCard.append(h('h3', { class: 'section-title' }, '差异分析（B − A）'));

    const rows: [string, number, number, string, boolean?][] = [
      ['平均釉厚 mm', sa.avgFlow, sb.avgFlow, '0.000'],
      ['平均峰温 ℃', sa.avgTemp, sb.avgTemp, '0.0'],
      ['还原指数', sa.avgReduction, sb.avgReduction, '0.000'],
      ['铜红占比', sa.avgRed, sb.avgRed, '0.0%', true],
      ['天青占比', sa.avgCeladon, sb.avgCeladon, '0.0%', true],
      ['乳浊度', sa.avgOpal, sb.avgOpal, '0.0%', true],
      ['开片覆盖', sa.crackleCoverage, sb.crackleCoverage, '0.0%', true],
      ['蚯蚓纹覆盖', sa.wormCoverage, sb.wormCoverage, '0.0%', true],
      ['气泡覆盖', sa.bubbleCoverage, sb.bubbleCoverage, '0.0%', true],
    ];
    const fmt = (v: number, f: string, pct = false) => pct ? (v * 100).toFixed(1) + '%' : v.toFixed(f === '0.000' ? 3 : 1);

    diffCard.append(h('table', { class: 'diff-table' },
      h('thead', {}, h('tr', {},
        h('th', {}, '指标'), h('th', { class: 'num' }, 'A'), h('th', { class: 'num' }, 'B'),
        h('th', { class: 'num' }, '差值'), h('th', {}, '均值色'))),
      h('tbody', {}, ...rows.map(([k, a, b, f, pct]) => {
        const d = b - a;
        return h('tr', {},
          h('td', {}, k),
          h('td', { class: 'num' }, fmt(a, f, pct)),
          h('td', { class: 'num' }, fmt(b, f, pct)),
          h('td', { class: `num ${d > 0.0005 ? 'up' : d < -0.0005 ? 'down' : ''}` },
            `${d > 0.0005 ? '+' : ''}${pct ? (d * 100).toFixed(1) + 'pt' : round(d, 3)}`),
          h('td', {}, h('span', { class: 'swatch', style:
            `width:46px;height:18px;border-radius:4px;background:linear-gradient(90deg,${linearToCss(sa.avgColor)},${linearToCss(sb.avgColor)})` })));
      }))));

    // 文字结论
    const notes: string[] = [];
    if (sb.avgRed - sa.avgRed > 0.05) notes.push('B 方案铜红明显增强，通常对应更深还原、更热窑位或更厚釉层。');
    if (sa.avgRed - sb.avgRed > 0.05) notes.push('B 方案铜红衰退，天青/氧化铁色占比上升。');
    if (sb.avgCeladon - sa.avgCeladon > 0.05) notes.push('B 方案天青增强，铁还原发色占主导。');
    if (sb.crackleCoverage - sa.crackleCoverage > 0.05) notes.push('B 方案开片更密，热失配与釉厚贡献上升。');
    if (sb.avgFlow - sa.avgFlow > 0.2) notes.push('B 方案釉面流淌堆积更重，底足聚釉风险提高。');
    if (!notes.length) notes.push('两方案结果接近，差异主要在斑块分布而非整体色调。');
    diffCard.append(h('div', { class: 'warn-list' }, ...notes.map((n) => h('div', { class: 'warn-item info' }, n))));
  }

  async function exportReport() {
    if (!left || !right) return;
    const [imgA, imgB] = await Promise.all([left.screenshot(), right.screenshot()]);
    const sa = left.getStats()!, sb = right.getStats()!;
    const ra = left.getResolved()!, rb = right.getResolved()!;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const html = buildReportHtml(
      { params: s.params, stats: sa, resolved: ra, img: imgA },
      { params: s.compareParams, stats: sb, resolved: rb, img: imgB },
    );
    download(`钧瓷窑变对比报告_${stamp}.html`, html, 'text/html');
  }

  async function paintAll() {
    await paintPreviews();
  }
  await paintAll();
  // 离开页面时释放 GPU 资源
  new MutationObserver(() => {
    if (!root.isConnected) { left?.dispose(); right?.dispose(); }
  }).observe(document.body, { childList: true, subtree: true });
  return root;
}

function buildReportHtml(
  a: { params: SimParams; stats: any; resolved: any; img: string },
  b: typeof a,
): string {
  const block = (title: string, x: typeof a) => `
    <section style="flex:1;min-width:340px">
      <h2>${title}</h2>
      <img src="${x.img}" style="width:100%;border-radius:10px;border:1px solid #33394b" />
      <h3>输入参数</h3>
      <ul>
        <li>釉方：${x.resolved.recipe.name}（${x.resolved.recipe.application}，基础厚 ${x.resolved.recipe.baseThicknessMm}mm）</li>
        <li>器型：${x.resolved.vessel.name} · 窑位：${x.resolved.slot.name}（${x.resolved.slot.tempBias}℃ / 气氛 ${x.resolved.slot.atmosphereBias}）</li>
        <li>曲线：${x.resolved.curve.name} · 种子 ${x.params.seed} · 釉厚倍率 ${x.params.thicknessScale} · 还原倍率 ${x.params.reductionScale}</li>
      </ul>
      <h3>推演统计</h3>
      <table>
        <tr><th>平均釉厚</th><td>${x.stats.avgFlow.toFixed(3)} mm</td><th>平均峰温</th><td>${x.stats.avgTemp.toFixed(1)} ℃</td></tr>
        <tr><th>铜红</th><td>${(x.stats.avgRed * 100).toFixed(1)}%</td><th>天青</th><td>${(x.stats.avgCeladon * 100).toFixed(1)}%</td></tr>
        <tr><th>乳浊</th><td>${(x.stats.avgOpal * 100).toFixed(1)}%</td><th>开片覆盖</th><td>${(x.stats.crackleCoverage * 100).toFixed(1)}%</td></tr>
        <tr><th>蚯蚓纹</th><td>${(x.stats.wormCoverage * 100).toFixed(1)}%</td><th>气泡</th><td>${(x.stats.bubbleCoverage * 100).toFixed(1)}%</td></tr>
      </table>
    </section>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>钧瓷窑变对比报告</title>
<style>
  body{background:#12141a;color:#e7e9f0;font-family:'PingFang SC','Microsoft YaHei',sans-serif;margin:0;padding:32px}
  h1{margin:0 0 4px} .sub{color:#9aa3b5;margin-bottom:24px}
  .wrap{display:flex;gap:24px;flex-wrap:wrap}
  section{background:#1a1d26;border:1px solid #33394b;border-radius:14px;padding:20px}
  h2{margin-top:0;color:#f2c4a4} h3{color:#9aa3b5;font-size:13px;margin:16px 0 6px}
  table{width:100%;border-collapse:collapse;font-size:13px} th,td{padding:6px 8px;border-bottom:1px solid #33394b;text-align:left}
  ul{font-size:13px;line-height:1.8;padding-left:18px}
  .foot{margin-top:26px;color:#6b7386;font-size:12px}
</style></head><body>
<h1>钧瓷窑变推演对比报告</h1>
<div class="sub">生成时间 ${new Date().toLocaleString('zh-CN')} · 同参数同种子结果可复现</div>
<div class="wrap">${block('方案 A', a)}${block('方案 B', b)}</div>
<div class="foot">钧窑推演 Kiln Transmutation Lab · 数据由 WGSL compute / CPU 镜像模型生成，为工艺趋势推演，非真实烧成保证。</div>
</body></html>`;
}
