import './styles.css';
import { store } from './core/store';
import { getGpuDevice, isWebGpuAvailable } from './webgpu/engine';
import { h, clear } from './ui/dom';
import type { RouteName } from './core/types';
import { renderGlazes } from './pages/glazes';
import { renderVessels } from './pages/vessels';
import { renderLoading } from './pages/loading';
import { renderFiring } from './pages/firing';
import { renderPreview } from './pages/preview';
import { renderCompare } from './pages/compare';

const NAV: { route: RouteName; icon: string; label: string }[] = [
  { route: 'glazes', icon: '⚗', label: '釉方库' },
  { route: 'vessels', icon: '🏺', label: '器型' },
  { route: 'loading', icon: '🔥', label: '装窑' },
  { route: 'firing', icon: '📈', label: '烧成曲线' },
  { route: 'preview', icon: '✨', label: '窑变预览' },
  { route: 'compare', icon: '⇄', label: '对比与报告' },
];

const view = document.getElementById('view')!;
const nav = document.getElementById('nav')!;
const gpuStatus = document.getElementById('gpu-status')!;

function renderNav() {
  clear(nav);
  for (const item of NAV) {
    nav.append(h('div', {
      class: `nav-item ${store.get().route === item.route ? 'active' : ''}`,
      onclick: () => store.setRoute(item.route),
    }, h('span', { class: 'nav-icon' }, item.icon), h('span', {}, item.label)));
  }
}

let renderSeq = 0;
async function renderRoute() {
  const seq = ++renderSeq;
  renderNav();
  clear(view);
  const route = store.get().route;
  const map = {
    glazes: renderGlazes,
    vessels: renderVessels,
    loading: renderLoading,
    firing: renderFiring,
    preview: renderPreview,
    compare: renderCompare,
  } as const;
  const node = await map[route]();
  // 期间若又触发了一次渲染，丢弃过期结果，避免双挂载
  if (seq !== renderSeq) return;
  view.append(node);
}

function bootRouteFromHash() {
  const hash = location.hash.replace('#', '') as RouteName;
  if (NAV.some((n) => n.route === hash)) store.get().route = hash;
}

async function main() {
  bootRouteFromHash();
  window.addEventListener('hashchange', () => {
    bootRouteFromHash();
    renderRoute();
  });
  store.subscribe(renderRoute);

  // WebGPU 检测（不阻塞首屏）
  if (!isWebGpuAvailable()) {
    gpuStatus.className = 'gpu-status bad';
    gpuStatus.textContent = '✗ 浏览器不支持 WebGPU，将使用 CPU 兜底渲染';
  } else {
    getGpuDevice()
      .then(({ adapter }) => {
        gpuStatus.className = 'gpu-status ok';
        const info = (adapter as unknown as { info?: { description?: string } }).info;
        gpuStatus.textContent = `✓ WebGPU 就绪 · ${info?.description || 'GPU'}`;
      })
      .catch((e) => {
        gpuStatus.className = 'gpu-status bad';
        gpuStatus.textContent = `✗ WebGPU 初始化失败：${String(e.message || e)}`;
      });
  }

  await store.init();
  await renderRoute();
}

main().catch((e) => {
  view.innerHTML = `<pre style="color:#d4645c">启动失败：${e?.stack || e}</pre>`;
});
