/** 单个窑变预览：WebGPU 优先，不可用时 Canvas2D CPU 兜底 */
import { h } from './dom';
import { getGpuDevice, KilnRenderer, isWebGpuAvailable, type CameraUniformData } from '../webgpu/engine';
import { buildLathe, parseObj, type MeshData } from '../core/geometry';
import { runCpuSim, summarize, type SimStats } from '../core/simCpu';
import { resolveSim, type ResolvedSim } from '../core/resolve';
import type { SimParams, SimVertex } from '../core/types';
import { linearToCss } from './dom';

export interface PreviewHandle {
  root: HTMLElement;
  getStats(): SimStats | null;
  getVerts(): SimVertex[];
  getResolved(): ResolvedSim | null;
  screenshot(): Promise<string>;
  setAutoRotate(v: boolean): void;
  dispose(): void;
}

export async function createPreview(params: SimParams, opts: { height?: number; underColor?: [number, number, number] } = {}): Promise<PreviewHandle> {
  const resolved = resolveSim(params);
  const root = h('div', { class: 'canvas-wrap', style: `min-height:${opts.height ?? 480}px` });
  const canvas = h('canvas', {}) as HTMLCanvasElement;
  root.append(canvas);
  const hud = h('div', { class: 'hud' });
  root.append(hud);

  let renderer: KilnRenderer | null = null;
  let detach: (() => void) | null = null;
  let verts: SimVertex[] = [];
  let stats: SimStats | null = null;
  let mesh: MeshData | null = null;
  let cpuMode = false;

  if (!resolved) {
    root.append(h('div', { style: 'position:absolute;inset:0;display:grid;place-items:center;color:var(--fg-faint)' }, '参数不完整，请先在其他页面补齐釉方/器型/窑位/曲线'));
    return stub();
  }

  // 几何
  if (resolved.vessel.kind === 'lathe' && resolved.vessel.profile) {
    mesh = buildLathe(resolved.vessel.profile, resolved.vessel.radialSegments, resolved.vessel.height);
  } else {
    // OBJ 器型的网格仅在导入时可重建：这里 lathe 兜底（实际 OBJ 网格可扩展缓存）
    mesh = buildLathe([{ r: 0, y: 0 }, { r: 60, y: 0 }, { r: 90, y: 80 }, { r: 70, y: 140 }, { r: 0, y: 150 }], 96, 150);
  }

  // CPU 推演始终跑一遍：统计 + 兜底 + 自检
  verts = runCpuSim({
    mesh,
    recipe: resolved.recipe,
    underRecipe: resolved.underRecipe ?? null,
    curve: resolved.curve,
    slot: resolved.slot,
    seed: params.seed,
    thicknessScale: params.thicknessScale,
    reductionScale: params.reductionScale,
  });
  stats = summarize(verts, resolved.curve);

  const chip = (id: string, label: string, value: string, cls = '') => {
    const el = h('div', { class: `chip ${cls}` },
      `${label} `, h('b', { id }, value));
    hud.append(el);
    return el;
  };
  chip('hud-mode', '模式', '启动中…');
  const fpsChip = chip('hud-fps', 'FPS', '--');
  chip('hud-temp', '峰温', `${stats.avgTemp.toFixed(0)}℃`);
  chip('hud-red', '铜红', (stats.avgRed * 100).toFixed(1) + '%');
  chip('hud-cel', '天青', (stats.avgCeladon * 100).toFixed(1) + '%');
  chip('hud-thick', '均釉厚', stats.avgFlow.toFixed(2) + 'mm');

  if (isWebGpuAvailable()) {
    try {
      await getGpuDevice();
      renderer = new KilnRenderer(canvas, mesh);
      const u = resolved.uniform;
      if (opts.underColor) {
        u.hasUnder = 1;
        u.underMix = 0.45;
      }
      renderer.runSimulation(u);
      const lightOverrides: Partial<CameraUniformData> = opts.underColor
        ? { underMix: 0.45, underColor: opts.underColor }
        : {};
      detach = renderer.start(canvas, lightOverrides);
      (hud.querySelector('#hud-mode') as HTMLElement).textContent = 'WebGPU 计算';
      const tick = () => {
        if (!renderer) return;
        const el = hud.querySelector('#hud-fps') as HTMLElement;
        if (el && renderer.fps > 0) {
          el.textContent = renderer.fps.toFixed(1);
          fpsChip.className = `chip ${renderer.fps >= 45 ? 'fps-good' : 'fps-bad'}`;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      console.warn('WebGPU 渲染失败，转 CPU 兜底', e);
      renderer?.dispose();
      renderer = null;
    }
  }

  if (!renderer) {
    cpuMode = true;
    (hud.querySelector('#hud-mode') as HTMLElement)?.replaceChildren(document.createTextNode('CPU 兜底'));
    fpsChip.remove();
    drawCpuFallback(canvas, mesh, verts);
  }

  function stub(): PreviewHandle {
    return {
      root, getStats: () => null, getVerts: () => [], getResolved: () => null,
      screenshot: async () => '', setAutoRotate: () => undefined, dispose: () => undefined,
    };
  }

  return {
    root,
    getStats: () => stats,
    getVerts: () => verts,
    getResolved: () => resolved,
    async screenshot() {
      if (renderer) return renderer.screenshot();
      return canvas.toDataURL('image/png');
    },
    setAutoRotate(v) { if (renderer) renderer.autoRotate = v; },
    dispose() { detach?.(); renderer?.dispose(); },
  };
}

/** CPU 兜底：把顶点均值色按高度条带画到 2D canvas，并叠加纹理 mask 示意 */
function drawCpuFallback(canvas: HTMLCanvasElement, mesh: MeshData, verts: SimVertex[]) {
  const resize = () => {
    canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1);
    canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1);
    const ctx = canvas.getContext('2d')!;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // 按高度分 40 个条带，取该带平均色，画旋转体剖面剪影
    const bands = 40;
    const bandColor: [number, number, number][] = [];
    for (let b = 0; b < bands; b++) {
      let ar = 0, ag = 0, ab = 0, n = 0;
      for (let i = 0; i < mesh.vertexCount; i++) {
        const hn = mesh.heightNorm[i];
        if (Math.floor(hn * bands) === b) {
          ar += verts[i].colorR; ag += verts[i].colorG; ab += verts[i].colorB; n++;
        }
      }
      bandColor.push(n ? [ar / n, ag / n, ab / n] : [0.5, 0.5, 0.5]);
    }
    const maxR = mesh.radius || 1;
    const cx = W / 2;
    const bodyH = H * 0.82;
    const top = H * 0.09;
    const px = (r: number) => (r / maxR) * bodyH * 0.32;

    for (let b = 0; b < bands; b++) {
      const y0 = top + (b / bands) * bodyH;
      const y1 = top + ((b + 1) / bands) * bodyH;
      // 取该高度带最大半径
      let rMax = 0;
      for (let i = 0; i < mesh.vertexCount; i++) {
        if (Math.floor(mesh.heightNorm[i] * bands) === b) {
          rMax = Math.max(rMax, Math.hypot(mesh.positions[i * 3], mesh.positions[i * 3 + 2]));
        }
      }
      const w = px(rMax);
      ctx.fillStyle = linearToCss(bandColor[b]);
      ctx.fillRect(cx - w, y0, w * 2, y1 - y0 + 1);
    }
    // 釉面高光带
    const grad = ctx.createLinearGradient(cx - px(maxR), 0, cx + px(maxR), 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.28, 'rgba(255,255,255,.18)');
    grad.addColorStop(0.4, 'rgba(255,255,255,.04)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - px(maxR), top, px(maxR) * 2, bodyH);
    ctx.strokeStyle = 'rgba(255,255,255,.25)';
    ctx.strokeRect(cx - px(maxR) + 0.5, top + 0.5, px(maxR) * 2, bodyH);
  };
  resize();
  new ResizeObserver(resize).observe(canvas);
}
