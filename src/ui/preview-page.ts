// ============================================================================
// 页面五：窑变预览
// - 选择釉方/器型/窑位/曲线，执行确定性仿真
// - WebGPU 实时旋转渲染 + FPS 监测（<45 标红）
// - 厚度倍率 0.5/1/2 快速验证颜色走向
// - 同参数二次推演逐字节复现校验
// ============================================================================

import { runSimulation, makeSimulationInput } from '../core/simulation';
import type { SimulationResult } from '../core/types';
import { WebGpuRenderer } from '../render/renderer';
import { clear, h, labeledField, numberInput, selectInput, toast } from './dom';
import { store } from './store';

export function renderPreviewPage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '窑变预览' }));

  let renderer: WebGpuRenderer | null = null;
  let lastResult: SimulationResult | null = null;

  // ---- 参数栏 ----
  const recipeSel = selectInput(store.recipes.map((r) => ({ value: r.id, label: r.name })), store.config.recipeId);
  const shapeSel = selectInput(store.shapes.map((s) => ({ value: s.id, label: s.name })), store.config.shapeId);
  const posSel = selectInput(store.kiln.positions.map((p) => ({ value: p.id, label: p.name })), store.config.kilnPositionId);
  const curveSel = selectInput(store.curves.map((c) => ({ value: c.id, label: c.name })), store.config.curveId);
  const seedInput = numberInput(store.config.seed, 1, 0, 4294967295);
  const resSel = selectInput(
    [
      { value: '256', label: '256（快速）' },
      { value: '512', label: '512（标准）' },
      { value: '1024', label: '1024（精细）' },
    ],
    String(store.config.resolution),
  );
  const thickSel = selectInput(
    [
      { value: '0.5', label: '0.5× 薄釉' },
      { value: '1', label: '1× 标准' },
      { value: '2', label: '2× 倍厚' },
    ],
    String(store.config.thicknessMul),
  );

  for (const [sel, key] of [
    [recipeSel, 'recipeId'],
    [shapeSel, 'shapeId'],
    [posSel, 'kilnPositionId'],
    [curveSel, 'curveId'],
  ] as const) {
    sel.addEventListener('change', () => store.patchConfig({ [key]: sel.value } as never));
  }
  seedInput.addEventListener('change', () => store.patchConfig({ seed: Math.round(Number(seedInput.value) || 1) >>> 0 }));
  resSel.addEventListener('change', () => store.patchConfig({ resolution: Number(resSel.value) as 256 | 512 | 1024 }));
  thickSel.addEventListener('change', () => store.patchConfig({ thicknessMul: Number(thickSel.value) }));

  const paramCard = h('div', { className: 'card' },
    h('h3', { textContent: '推演参数' }),
    h('div', { className: 'row' },
      labeledField('釉方', recipeSel),
      labeledField('器型', shapeSel),
      labeledField('窑位', posSel),
      labeledField('烧成曲线', curveSel),
      labeledField('釉厚倍率', thickSel),
      labeledField('随机种子', seedInput),
      labeledField('釉场分辨率', resSel),
    ),
  );

  // ---- 画布区 ----
  const fpsBadge = h('div', { className: 'fps-badge', textContent: 'FPS: --' });
  const canvas = document.createElement('canvas');
  const wrap = h('div', { className: 'canvas-wrap' }, fpsBadge, canvas);

  const statsBox = h('div', { className: 'card' });
  const runBtn = h('button', { className: 'primary', textContent: '执行窑变推演' });
  const repeatBtn = h('button', { textContent: '同参数再推一次（复现校验）' });
  const rotateBtn = h('button', { textContent: '暂停自转' });
  const shotBtn = h('button', { textContent: '截图' });

  const actionCard = h('div', { className: 'card' },
    h('div', { className: 'row' }, runBtn, repeatBtn, rotateBtn, shotBtn),
    h('p', { className: 'muted', style: 'margin-top:8px', textContent: '鼠标拖拽旋转、滚轮缩放（画布获得焦点后）。复现校验会逐字节比对两次釉场。' }),
  );

  root.append(paramCard, actionCard, wrap, statsBox);

  // ---- 渲染器初始化 ----
  async function ensureRenderer(): Promise<WebGpuRenderer> {
    if (renderer) return renderer;
    try {
      renderer = await WebGpuRenderer.create(canvas);
    } catch (e) {
      toast((e as Error).message, 'error');
      throw e;
    }
    bindOrbit(canvas, renderer);
    renderer.start();
    setInterval(() => {
      if (!renderer) return;
      fpsBadge.textContent = `FPS: ${renderer.fps.toFixed(1)}`;
      fpsBadge.classList.toggle('low', renderer.fps < 45);
    }, 500);
    return renderer;
  }

  async function execute(): Promise<SimulationResult> {
    const r = await ensureRenderer();
    const recipe = store.getRecipe(store.config.recipeId);
    const shape = store.getShape(store.config.shapeId);
    const position = store.getPosition(store.config.kilnPositionId);
    const curve = store.getCurve(store.config.curveId);
    if (!recipe || !shape || !position || !curve) {
      toast('参数不完整，请检查釉方/器型/窑位/曲线', 'error');
      throw new Error('missing params');
    }
    const t0 = performance.now();
    const input = makeSimulationInput({ ...store.config }, recipe, shape, position, curve);
    r.setMesh(input.mesh);
    const result = runSimulation(input);
    result.createdAt = Date.now();
    r.setSimulation(result);
    const cost = (performance.now() - t0).toFixed(0);
    lastResult = result;
    renderStats(statsBox, result, cost);
    return result;
  }

  runBtn.addEventListener('click', () => {
    execute().then(() => toast('推演完成')).catch(() => undefined);
  });

  repeatBtn.addEventListener('click', async () => {
    if (!lastResult) {
      toast('请先执行一次推演', 'error');
      return;
    }
    const again = await execute();
    const a = lastResult.field;
    const b = again.field;
    let identical = a.thickness.length === b.thickness.length;
    if (identical) {
      for (let i = 0; i < a.thickness.length; i++) {
        if (
          a.thickness[i] !== b.thickness[i] ||
          a.copperRed[i] !== b.copperRed[i] ||
          a.skyCyan[i] !== b.skyCyan[i] ||
          a.crackle[i] !== b.crackle[i] ||
          a.earthworm[i] !== b.earthworm[i]
        ) {
          identical = false;
          break;
        }
      }
    }
    if (identical) toast('✔ 两次推演逐字节一致，结果可复现');
    else toast('✘ 两次结果不一致，存在非确定性来源', 'error');
    lastResult = again;
  });

  rotateBtn.addEventListener('click', () => {
    if (!renderer) return;
    renderer.orbit.autoRotate = !renderer.orbit.autoRotate;
    rotateBtn.textContent = renderer.orbit.autoRotate ? '暂停自转' : '开启自转';
  });

  shotBtn.addEventListener('click', async () => {
    if (!renderer) return toast('请先执行推演', 'error');
    const url = await renderer.screenshot();
    const a = document.createElement('a');
    a.href = url;
    a.download = `jun-preview-${store.config.seed}.png`;
    a.click();
    toast('截图已下载');
  });

  // 首次自动跑一次
  void ensureRenderer().then(() => execute()).catch(() => undefined);
}

function renderStats(box: HTMLElement, result: SimulationResult, costMs: string): void {
  clear(box);
  const { stats, field } = result;
  const mean = (arr: Float32Array) => arr.reduce((s, v) => s + v, 0) / arr.length;
  box.append(
    h('h3', { textContent: '本次推演统计' }),
    h('table', { className: 'data' }, h('tbody', {},
      row('仿真耗时（CPU 烘焙）', `${costMs} ms（${field.width}×${field.height}）`),
      row('峰值温度', `${stats.peakTempC.toFixed(0)} ℃`),
      row('还原剂量', stats.reductionDose.toFixed(2)),
      row('高温保温', `${stats.soakMin} min`),
      row('平均釉厚', `${(mean(field.thickness) * 2).toFixed(3)} mm（标定 2mm）`),
      row('铜红发育均值', mean(field.copperRed).toFixed(3)),
      row('天青发育均值', mean(field.skyCyan).toFixed(3)),
      row('乳浊均值', mean(field.opacity).toFixed(3)),
      row('开片均值', mean(field.crackle).toFixed(3)),
      row('蚯蚓走泥纹均值', mean(field.earthworm).toFixed(3)),
      row('气泡均值', mean(field.bubbles).toFixed(3)),
      row('流淌下聚均值', mean(field.flow).toFixed(3)),
    )),
    h('p', { className: 'muted', textContent: '厚度倍率翻倍时，釉层光程翻倍、Beer–Lambert 透射率按平方衰减，厚处铜红/天青加深而口沿薄釉仍近胎色。' }),
  );
}

function row(k: string, v: string): HTMLTableRowElement {
  return h('tr', {}, h('th', { textContent: k }), h('td', { textContent: v }));
}

/** 轨道交互：拖拽改 yaw/pitch，滚轮缩放 */
function bindOrbit(canvas: HTMLCanvasElement, renderer: WebGpuRenderer): void {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    renderer.orbit.yaw += dx * 0.01;
    renderer.orbit.pitch = Math.max(-1.2, Math.min(1.2, renderer.orbit.pitch + dy * 0.01));
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      renderer.orbit.distance *= 1 + Math.sign(e.deltaY) * 0.08;
      renderer.orbit.distance = Math.max(8, Math.min(120, renderer.orbit.distance));
    },
    { passive: false },
  );
}
