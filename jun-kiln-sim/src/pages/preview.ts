import { h, clear, numberInput, select, linearToCss, round } from '../ui/dom';
import { store } from '../core/store';
import { createPreview, type PreviewHandle } from '../ui/preview';
import { runCpuSim, summarize } from '../core/simCpu';
import { resolveSim } from '../core/resolve';
import { buildLathe } from '../core/geometry';
import { seedFromString } from '../core/random';
import type { SimVertex } from '../core/types';

export async function renderPreview(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  let handle: PreviewHandle | null = null;

  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '窑变预览'),
      h('p', { class: 'page-desc' }, '同一参数 + 同种子两次推演逐顶点一致；下方提供一键确定性自检与「釉厚翻倍」颜色走向验证。旋转拖拽、滚轮缩放。')),
  );

  const body = h('div', { class: 'grid grid-side' });
  const controls = h('div', { class: 'card' });
  const stage = h('div', {});
  body.append(controls, stage);
  root.append(body);

  function paintControls() {
    clear(controls);
    const p = s.params;
    controls.append(
      h('h3', { class: 'section-title' }, '推演参数'),
      field('釉方', select(p.recipeId, s.recipes.map((r) => ({ value: r.id, label: r.name })), (v) => store.patchParams({ recipeId: v }))),
      field('器型', select(p.vesselId, s.vessels.map((v) => ({ value: v.id, label: v.name })), (v) => store.patchParams({ vesselId: v }))),
      field('窑位', select(p.slotId, s.slots.map((sl) => ({ value: sl.id, label: `${sl.name}（${sl.tempBias >= 0 ? '+' : ''}${sl.tempBias}℃）` })), (v) => store.patchParams({ slotId: v }))),
      field('烧成曲线', select(p.curveId, s.curves.map((c) => ({ value: c.id, label: c.name })), (v) => store.patchParams({ curveId: v }))),
      field('随机种子', h('div', { style: 'display:flex;gap:6px' },
        numberInput(p.seed, 1, (v) => store.patchParams({ seed: v | 0 })),
        h('button', { class: 'small', onclick: () => store.patchParams({ seed: (seedFromString(Math.random().toString(36).slice(2))) }) }, '换籽'))),
      field(`釉厚倍率 ×${p.thicknessScale}`, h('input', {
        type: 'range', min: 0.5, max: 2.5, step: 0.1, value: p.thicknessScale,
        oninput: (e) => store.patchParams({ thicknessScale: parseFloat((e.target as HTMLInputElement).value) }),
      })),
      field(`还原强度倍率 ×${p.reductionScale}`, h('input', {
        type: 'range', min: 0, max: 1.8, step: 0.05, value: p.reductionScale,
        oninput: (e) => store.patchParams({ reductionScale: parseFloat((e.target as HTMLInputElement).value) }),
      })),
      h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:14px' },
        h('button', { class: 'primary', onclick: () => paintStage() }, '重新推演'),
        h('button', { onclick: () => runDeterminismCheck() }, '🔁 确定性自检（同参数跑两次）'),
        h('button', { onclick: () => runThicknessCheck() }, '×2 釉厚翻倍颜色走向验证'),
      ),
      h('div', { id: 'check-box', style: 'margin-top:12px' }),
    );
  }

  async function paintStage() {
    handle?.dispose();
    clear(stage);
    const loading = h('div', { class: 'card' }, '推演中…');
    stage.append(loading);
    handle = await createPreview(structuredClone(s.params));
    clear(stage);
    stage.append(handle.root);
    const stats = handle.getStats();
    if (stats) {
      const r = handle.getResolved()!;
      stage.append(h('div', { class: 'card', style: 'margin-top:16px' },
        h('h3', { class: 'section-title' }, '推演统计（顶点均值）'),
        h('div', { class: 'stat-grid' },
          stat('平均釉厚', `${stats.avgFlow.toFixed(3)} mm`),
          stat('平均峰温', `${stats.avgTemp.toFixed(1)} ℃`),
          stat('铜红占比', (stats.avgRed * 100).toFixed(1) + '%'),
          stat('天青占比', (stats.avgCeladon * 100).toFixed(1) + '%'),
          stat('乳浊度', (stats.avgOpal * 100).toFixed(1) + '%'),
          stat('开片覆盖', (stats.crackleCoverage * 100).toFixed(1) + '%'),
          stat('蚯蚓纹覆盖', (stats.wormCoverage * 100).toFixed(1) + '%'),
          stat('气泡覆盖', (stats.bubbleCoverage * 100).toFixed(1) + '%')),
        h('div', { style: 'display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap' },
          h('span', { class: 'faint' }, '平均线性釉色'),
          h('span', { class: 'swatch', style: `background:${linearToCss(stats.avgColor)}` }),
          h('span', { class: 'tag' }, `配方：${r.recipe.name}`),
          h('span', { class: 'tag' }, `窑位：${r.slot.name}`),
          h('span', { class: 'tag' }, `曲线：${r.curve.name}`),
          r.underRecipe ? h('span', { class: 'tag info' }, `内层：${r.underRecipe.name}`) : null,
        )));
    }
  }

  function field(label: string, input: HTMLElement): HTMLElement {
    return h('label', { class: 'field' }, h('span', {}, label), input);
  }
  function stat(k: string, v: string): HTMLElement {
    return h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
  }

  // ---------- 确定性自检 ----------
  async function runDeterminismCheck() {
    const box = controls.querySelector('#check-box') as HTMLElement;
    clear(box);
    const resolved = resolveSim(s.params);
    if (!resolved) return;
    const mesh = buildLathe(resolved.vessel.profile!, resolved.vessel.radialSegments, resolved.vessel.height);
    const mk = () => runCpuSim({
      mesh, recipe: resolved.recipe, underRecipe: resolved.underRecipe ?? null,
      curve: resolved.curve, slot: resolved.slot,
      seed: s.params.seed, thicknessScale: s.params.thicknessScale,
      reductionScale: s.params.reductionScale,
    });
    const a = mk();
    const b = mk();
    let maxDelta = 0;
    let mismatches = 0;
    const keys: (keyof SimVertex)[] = ['thickness', 'localPeakTemp', 'reduction', 'copperRed', 'celadon', 'opalescence',
      'earthworm', 'crackle', 'bubble', 'flowedThickness', 'colorR', 'colorG', 'colorB'];
    for (let i = 0; i < a.length; i++) {
      for (const k of keys) {
        const d = Math.abs((a[i][k] as number) - (b[i][k] as number));
        if (d > 0) mismatches++;
        maxDelta = Math.max(maxDelta, d);
      }
    }
    const pass = mismatches === 0;
    box.append(
      h('div', { class: `warn-item ${pass ? 'info' : 'danger'}` },
        pass
          ? `✓ 两次推演 ${a.length} 顶点 × ${keys.length} 字段完全一致，最大偏差 0（种子 ${s.params.seed}）`
          : `✗ 发现 ${mismatches} 处不一致，最大偏差 ${maxDelta.toExponential(2)}`),
      h('div', { class: 'faint', style: 'margin-top:4px' },
        'GPU compute 同样无时间/随机状态，帧间结果固定；此处 CPU 镜像用于可重复的数值校验。'),
    );
  }

  // ---------- 釉厚翻倍验证 ----------
  function runThicknessCheck() {
    const box = controls.querySelector('#check-box') as HTMLElement;
    clear(box);
    const resolved = resolveSim(s.params);
    if (!resolved) return;
    const mesh = buildLathe(resolved.vessel.profile!, resolved.vessel.radialSegments, resolved.vessel.height);
    const mk = (scale: number) => summarize(runCpuSim({
      mesh, recipe: resolved.recipe, underRecipe: resolved.underRecipe ?? null,
      curve: resolved.curve, slot: resolved.slot,
      seed: s.params.seed, thicknessScale: scale,
      reductionScale: s.params.reductionScale,
    }), resolved.curve);
    const one = mk(1);
    const two = mk(2);

    const row = (k: string, a: number, b: number, unit = '', pctMode = false) => {
      const delta = b - a;
      const up = delta > 0.0005, down = delta < -0.0005;
      return h('tr', {},
        h('td', {}, k),
        h('td', { class: 'num' }, pctMode ? (a * 100).toFixed(1) + '%' : round(a, 3) + unit),
        h('td', { class: 'num' }, pctMode ? (b * 100).toFixed(1) + '%' : round(b, 3) + unit),
        h('td', { class: `num ${up ? 'up' : down ? 'down' : ''}` },
          `${up ? '↑' : down ? '↓' : '＝'} ${pctMode ? (delta * 100).toFixed(1) + 'pt' : round(delta, 3) + unit}`));
    };

    // 走向合理性判据：厚釉 -> 铜红/乳浊/开片/流淌增强，天青通常被铜红压制或略增
    const reasonable =
      two.avgFlow > one.avgFlow * 1.6 &&
      two.avgRed >= one.avgRed - 0.02 &&
      two.crackleCoverage >= one.crackleCoverage - 0.02;

    box.append(
      h('div', { class: `warn-item ${reasonable ? 'info' : 'danger'}` },
        reasonable
          ? '✓ 厚度翻倍后：流淌堆积增强、铜红与开片不减，颜色走向符合厚釉规律'
          : '✗ 厚度翻倍后走向异常，请检查釉厚/发色公式'),
      h('table', { class: 'diff-table', style: 'margin-top:8px' },
        h('thead', {}, h('tr', {}, h('th', {}, '指标'), h('th', { class: 'num' }, '×1.0'), h('th', { class: 'num' }, '×2.0'), h('th', { class: 'num' }, '变化'))),
        h('tbody', {},
          row('平均釉厚', one.avgFlow, two.avgFlow, 'mm'),
          row('铜红占比', one.avgRed, two.avgRed, '', true),
          row('天青占比', one.avgCeladon, two.avgCeladon, '', true),
          row('乳浊度', one.avgOpal, two.avgOpal, '', true),
          row('开片覆盖', one.crackleCoverage, two.crackleCoverage, '', true),
          row('蚯蚓纹', one.wormCoverage, two.wormCoverage, '', true))),
      h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px' },
        h('span', { class: 'faint' }, '平均色 ×1'), h('span', { class: 'swatch', style: `background:${linearToCss(one.avgColor)}` }),
        h('span', { class: 'faint' }, '×2'), h('span', { class: 'swatch', style: `background:${linearToCss(two.avgColor)}` })),
    );
  }

  paintControls();
  const unsub = store.subscribe(() => paintControls());
  // 节点被路由替换后自动退订，避免重复进页面累积监听器
  new MutationObserver(() => { if (!root.isConnected) unsub(); }).observe(document.body, { childList: true, subtree: true });
  await paintStage();
  return root;
}
