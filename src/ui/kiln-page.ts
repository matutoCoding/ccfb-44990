// ============================================================================
// 页面三：装窑
// - 窑位平面图（6 个窑位，颜色映射温度偏差）
// - 窑内温度场切片（24×24 热力网格）
// - 每个窑位的温度偏差与气氛倍率编辑
// ============================================================================

import { sampleAtmosphere, sampleTempOffset, tempFieldSlice } from '../core/kiln';
import { heatColor } from '../core/color';
import type { KilnPosition } from '../core/types';
import { clear, h, labeledField, numberInput, selectInput, toast } from './dom';
import { store } from './store';

export function renderKilnPage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '装窑与窑内温度场' }));

  const layout = store.kiln;
  const mapCard = h('div', { className: 'card' });
  mapCard.append(h('h3', { textContent: '窑位平面图（俯视投影，颜色 = 实际峰值温度）' }));

  const map = h('div', { className: 'kiln-map' });
  for (const p of layout.positions) {
    const peak = layout.peakTempC + p.tempOffsetC;
    const t = (peak - (layout.peakTempC - 45)) / 90;
    const [r, g, b] = heatColor(Math.max(0, Math.min(1, t)));
    const dot = h('div', {
      className: `kiln-dot ${p.id === store.config.kilnPositionId ? 'selected' : ''}`,
      dataset: { id: p.id },
      title: `${p.name}　峰值 ${peak.toFixed(0)}℃　气氛×${p.atmosphereMul}`,
    });
    dot.style.left = `${p.x * 100}%`;
    dot.style.top = `${(1 - p.y) * 100}%`;
    dot.style.background = `rgb(${r * 255},${g * 255},${b * 255})`;
    dot.addEventListener('click', () => {
      store.patchConfig({ kilnPositionId: p.id });
      toast(`已选窑位：${p.name}（将用于窑变预览）`);
      renderKilnPage(root);
    });
    map.append(dot);
    const label = h('div', {
      textContent: p.name,
      style: `position:absolute;left:${p.x * 100}%;top:calc(${(1 - p.y) * 100}% + 10px);transform:translateX(-50%);font-size:11px;color:var(--muted);white-space:nowrap;pointer-events:none`,
    });
    map.append(label);
  }
  mapCard.append(map, h('p', { className: 'muted', textContent: '火膛在右后方（红/黄），窑门在左前方（蓝）。点击圆点选择当前窑位。' }));

  // 温度场切片
  const sliceCard = h('div', { className: 'card' });
  sliceCard.append(h('h3', { textContent: '窑内温度场（纵向切片 x = 0.5）' }));
  const zInput = numberInput(0.5, 0.05, 0, 1);
  const grid = h('div', { className: 'heat-grid' });
  const res = 24;
  const drawSlice = (): void => {
    grid.replaceChildren();
    const z = Number(zInput.value) || 0.5;
    const field = tempFieldSlice(layout, z, res);
    let min = Infinity;
    let max = -Infinity;
    for (const v of field) {
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    for (const v of field) {
      const [r, g, b] = heatColor((v - min) / Math.max(1, max - min));
      grid.append(h('span', {
        style: `background:rgb(${r * 255},${g * 255},${b * 255})`,
        title: `${v.toFixed(0)}℃`,
      }));
    }
  };
  zInput.addEventListener('input', drawSlice);
  drawSlice();
  sliceCard.append(
    h('div', { className: 'row' }, labeledField('切片深度 z（0 窑门 → 1 火膛）', zInput)),
    grid,
    h('p', { className: 'muted', textContent: `该切片温度范围随窑位偏差变化；悬停色块看具体温度。` }),
  );

  // 窑位编辑表
  const editCard = h('div', { className: 'card' });
  editCard.append(h('h3', { textContent: '窑位参数编辑' }));
  const table = h('table', { className: 'data' });
  table.append(
    h('thead', {}, h('tr', {},
      h('th', { textContent: '窑位' }),
      h('th', { textContent: '温偏 ℃' }),
      h('th', { textContent: '气氛倍率' }),
      h('th', { textContent: '默认气氛' }),
      h('th', { textContent: '采样校验（场函数）' }),
    )),
  );
  const body = h('tbody');
  for (const p of layout.positions) {
    const tempIn = numberInput(p.tempOffsetC, 1, -60, 60);
    const atmoIn = numberInput(p.atmosphereMul, 0.05, 0.3, 1.6);
    const zoneSel = selectInput(
      [
        { value: 'oxidizing', label: '氧化' },
        { value: 'neutral', label: '中性' },
        { value: 'reducing', label: '还原' },
      ],
      p.zone,
    );
    const update = async (): Promise<void> => {
      p.tempOffsetC = Number(tempIn.value) || 0;
      p.atmosphereMul = Number(atmoIn.value) || 1;
      p.zone = zoneSel.value as KilnPosition['zone'];
      await store.save('kilns', layout);
    };
    tempIn.addEventListener('change', update);
    atmoIn.addEventListener('change', update);
    zoneSel.addEventListener('change', update);
    const sampledT = sampleTempOffset(layout, p.x, p.y, p.z);
    const sampledA = sampleAtmosphere(layout, p.x, p.y, p.z);
    body.append(
      h('tr', {},
        h('td', { textContent: p.name }),
        h('td', {}, tempIn),
        h('td', {}, atmoIn),
        h('td', {}, zoneSel),
        h('td', { className: 'muted', textContent: `场函数：${sampledT.toFixed(1)}℃ / ×${sampledA.toFixed(2)}` }),
      ),
    );
  }
  table.append(body);
  editCard.append(table, h('p', { className: 'muted', textContent: '修改即时写入 IndexedDB。仿真使用窑位自身参数；场函数供装窑可视化与未摆放点插值。' }));

  root.append(mapCard, sliceCard, editCard);
}
