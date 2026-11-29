// ============================================================================
// 应用入口：侧边栏哈希路由 + 页面挂载
// ============================================================================

import './styles.css';
import { h } from './ui/dom';
import { store } from './ui/store';
import { renderGlazePage } from './ui/glaze-page';
import { renderShapePage } from './ui/shape-page';
import { renderKilnPage } from './ui/kiln-page';
import { renderCurvePage } from './ui/curve-page';
import { renderPreviewPage } from './ui/preview-page';
import { renderComparePage } from './ui/compare-page';

const ROUTES = [
  { hash: '#/glaze', label: '釉方库', render: renderGlazePage },
  { hash: '#/shape', label: '器型', render: renderShapePage },
  { hash: '#/kiln', label: '装窑', render: renderKilnPage },
  { hash: '#/curve', label: '烧成曲线', render: renderCurvePage },
  { hash: '#/preview', label: '窑变预览', render: renderPreviewPage },
  { hash: '#/compare', label: '对比与报告', render: renderComparePage },
] as const;

async function boot(): Promise<void> {
  const app = document.getElementById('app')!;
  app.append(
    h('nav', { className: 'sidebar' },
      h('h1', { textContent: '钧瓷窑变\n釉色推演' }),
      ...ROUTES.map((r) =>
        h('button', {
          className: 'nav-item',
          dataset: { hash: r.hash },
          textContent: r.label,
          onclick: () => {
            location.hash = r.hash;
          },
        }),
      ),
    ),
  );
  const main = h('main', { className: 'page' });
  app.append(main);

  try {
    await store.init();
  } catch (e) {
    main.append(h('div', { className: 'card', textContent: `IndexedDB 初始化失败：${(e as Error).message}` }));
    return;
  }

  const route = (): void => {
    const hash = location.hash || '#/preview';
    const target = ROUTES.find((r) => r.hash === hash) ?? ROUTES[4];
    main.replaceChildren();
    document.querySelectorAll<HTMLElement>('.nav-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.hash === target.hash);
    });
    target.render(main);
  };
  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = '#/preview';
  route();
}

void boot();
