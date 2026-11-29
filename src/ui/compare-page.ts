// ============================================================================
// 页面六：对比
// - 左右两个独立推演（不同配方或不同窑位）并排
// - 各自 WebGPU 画布 + 同步轨道
// - 截图并生成 HTML / JSON 报告下载
// ============================================================================

import { makeSimulationInput, runSimulation } from '../core/simulation';
import type { SimulationConfig, SimulationResult } from '../core/types';
import { WebGpuRenderer } from '../render/renderer';
import { buildReportHtml, buildReportJson, downloadText, meanChannels, type ReportSide } from '../render/report';
import { makeId } from '../core/db';
import { clear, h, labeledField, numberInput, selectInput, toast } from './dom';
import { store } from './store';

interface SideRuntime {
  renderer: WebGpuRenderer;
  result: SimulationResult | null;
  config: SimulationConfig;
}

export function renderComparePage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '窑变并排对比' }));

  const baseConfig: SimulationConfig = { ...store.config, resolution: 512 };
  const runtimes: Partial<Record<'left' | 'right', SideRuntime>> = {};
  let syncOrbit = true;

  const makeSide = (side: 'left' | 'right', label: string, patch: Partial<SimulationConfig>): HTMLElement => {
    const config: SimulationConfig = { ...baseConfig, ...patch };
    const card = h('div', { className: 'card' });
    const recipeSel = selectInput(store.recipes.map((r) => ({ value: r.id, label: r.name })), config.recipeId);
    const shapeSel = selectInput(store.shapes.map((s) => ({ value: s.id, label: s.name })), config.shapeId);
    const posSel = selectInput(store.kiln.positions.map((p) => ({ value: p.id, label: p.name })), config.kilnPositionId);
    const curveSel = selectInput(store.curves.map((c) => ({ value: c.id, label: c.name })), config.curveId);
    const thickSel = selectInput(
      [
        { value: '0.5', label: '0.5×' },
        { value: '1', label: '1×' },
        { value: '2', label: '2×' },
      ],
      String(config.thicknessMul),
    );
    const seedInput = numberInput(config.seed, 1, 0, 4294967295);
    const canvas = document.createElement('canvas');
    const fps = h('div', { className: 'fps-badge', textContent: 'FPS: --' });
    const wrap = h('div', { className: 'canvas-wrap' }, fps, canvas);
    const meanBox = h('div', { className: 'muted', style: 'font-size:12px;margin-top:8px' });

    card.append(
      h('h3', { textContent: label }),
      h('div', { className: 'row' },
        labeledField('釉方', recipeSel),
        labeledField('器型', shapeSel),
        labeledField('窑位', posSel),
        labeledField('曲线', curveSel),
        labeledField('厚度', thickSel),
        labeledField('种子', seedInput),
      ),
      wrap,
      meanBox,
    );

    const readConfig = (): SimulationConfig => ({
      recipeId: recipeSel.value,
      shapeId: shapeSel.value,
      kilnPositionId: posSel.value,
      curveId: curveSel.value,
      thicknessMul: Number(thickSel.value),
      seed: Math.round(Number(seedInput.value) || 1) >>> 0,
      resolution: 512,
    });

    setTimeout(async () => {
      try {
        const renderer = await WebGpuRenderer.create(canvas);
        bindOrbit(canvas, renderer, () => {
          if (!syncOrbit) return;
          const other = runtimes[side === 'left' ? 'right' : 'left'];
          if (other) {
            other.renderer.orbit.yaw = renderer.orbit.yaw;
            other.renderer.orbit.pitch = renderer.orbit.pitch;
            other.renderer.orbit.distance = renderer.orbit.distance;
          }
        });
        renderer.start();
        setInterval(() => {
          fps.textContent = `FPS: ${renderer.fps.toFixed(1)}`;
          fps.classList.toggle('low', renderer.fps < 45);
        }, 500);
        runtimes[side] = { renderer, result: null, config };
        await runSide(side);
      } catch (e) {
        toast(`${label} 渲染器初始化失败：${(e as Error).message}`, 'error');
      }
    }, 0);

    async function runSide(thisSide: 'left' | 'right'): Promise<void> {
      const rt = runtimes[thisSide];
      if (!rt) return;
      rt.config = readConfig();
      const recipe = store.getRecipe(rt.config.recipeId);
      const shape = store.getShape(rt.config.shapeId);
      const position = store.getPosition(rt.config.kilnPositionId);
      const curve = store.getCurve(rt.config.curveId);
      if (!recipe || !shape || !position || !curve) {
        toast('参数不完整', 'error');
        return;
      }
      const input = makeSimulationInput(rt.config, recipe, shape, position, curve);
      rt.renderer.setMesh(input.mesh);
      const result = runSimulation(input);
      result.createdAt = Date.now();
      rt.result = result;
      rt.renderer.setSimulation(result);
      const m = meanChannels(result);
      meanBox.textContent =
        `峰温 ${result.stats.peakTempC.toFixed(0)}℃｜还原剂量 ${result.stats.reductionDose.toFixed(2)}｜` +
        `均厚 ${m.thickness.toFixed(3)}mm｜铜红 ${m.copperRed.toFixed(3)}｜天青 ${m.skyCyan.toFixed(3)}｜乳浊 ${m.opacity.toFixed(3)}`;
    }

    // 暴露给外部按钮
    (card as unknown as { run: () => Promise<void> }).run = () => runSide(side);
    return card;
  };

  // 右侧默认换成另一个窑位，开箱即体现"同配方不同窑位"
  const leftCard = makeSide('left', 'A 侧', {});
  const rightCard = makeSide('right', 'B 侧', {
    kilnPositionId: store.kiln.positions.find((p) => p.id !== baseConfig.kilnPositionId)?.id ?? baseConfig.kilnPositionId,
    seed: baseConfig.seed,
  });

  const grid = h('div', { className: 'compare-grid' }, leftCard, rightCard);

  const runAll = h('button', {
    className: 'primary',
    textContent: '两侧重新推演',
    onclick: async () => {
      await (leftCard as unknown as { run: () => Promise<void> }).run();
      await (rightCard as unknown as { run: () => Promise<void> }).run();
      toast('两侧推演完成');
    },
  });
  const syncBtn = h('button', {
    textContent: '同步视角：开',
    onclick: () => {
      syncOrbit = !syncOrbit;
      syncBtn.textContent = `同步视角：${syncOrbit ? '开' : '关'}`;
    },
  });
  const reportBtn = h('button', {
    textContent: '截图并导出对比报告（HTML + JSON）',
    onclick: async () => {
      const l = runtimes.left;
      const r = runtimes.right;
      if (!l?.result || !r?.result) {
        toast('两侧推演尚未完成', 'error');
        return;
      }
      reportBtn.disabled = true;
      try {
        const [shotL, shotR] = await Promise.all([
          l.renderer.screenshot(),
          r.renderer.screenshot(),
        ]);
        const payloadLeft: ReportSide = {
          label: 'A 侧',
          result: l.result,
          recipe: store.getRecipe(l.config.recipeId)!,
          shape: store.getShape(l.config.shapeId)!,
          position: store.getPosition(l.config.kilnPositionId)!,
          curve: store.getCurve(l.config.curveId)!,
          screenshot: shotL,
        };
        const payloadRight: ReportSide = {
          label: 'B 侧',
          result: r.result,
          recipe: store.getRecipe(r.config.recipeId)!,
          shape: store.getShape(r.config.shapeId)!,
          position: store.getPosition(r.config.kilnPositionId)!,
          curve: store.getCurve(r.config.curveId)!,
          screenshot: shotR,
        };
        const payload = {
          title: '钧瓷窑变对比报告',
          left: payloadLeft,
          right: payloadRight,
          createdAt: Date.now(),
        };
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        downloadText(`jun-compare-${stamp}.html`, buildReportHtml(payload), 'text/html');
        downloadText(`jun-compare-${stamp}.json`, buildReportJson(payload), 'application/json');

        await store.save('comparisons', {
          id: makeId('cmp'),
          name: `对比 ${stamp}`,
          left: l.config,
          right: r.config,
          createdAt: Date.now(),
        });
        toast('报告已导出，对比配置已存档');
      } finally {
        reportBtn.disabled = false;
      }
    },
  });

  root.append(
    h('div', { className: 'card' }, h('div', { className: 'row' }, runAll, syncBtn, reportBtn)),
    grid,
  );
}

function bindOrbit(canvas: HTMLCanvasElement, renderer: WebGpuRenderer, onMove: () => void): void {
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
    onMove();
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    renderer.orbit.distance *= 1 + Math.sign(e.deltaY) * 0.08;
    renderer.orbit.distance = Math.max(8, Math.min(120, renderer.orbit.distance));
    onMove();
  }, { passive: false });
}
