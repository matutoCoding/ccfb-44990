import { h, clear, numberInput } from '../ui/dom';
import { store } from '../core/store';
import { sampleTempField, peakTemperature, localPeakTemp, localReduction } from '../core/kiln';
import type { KilnSlot } from '../core/types';

export async function renderLoading(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  const curve = s.curves.find((c) => c.id === s.params.curveId) ?? s.curves[0];
  let selectedSlotId = s.params.slotId;

  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '装窑'),
      h('p', { class: 'page-desc' }, '俯视图为窑内温度场（暖色偏热、冷色偏凉），圆点为窑位；每个窑位带温度与气氛偏差，点击选择并在右侧调整。窑门在下方，烟囱在上方。')),
  );

  const body = h('div', { class: 'grid grid-side' });
  const mapCard = h('div', { class: 'card' });
  const detail = h('div', {});
  body.append(mapCard, detail);

  function tempColor(temp: number, peak: number): string {
    const d = (temp - (peak - 45)) / 80; // 0..1
    const t = Math.max(0, Math.min(1, d));
    // 冷蓝灰 -> 铜橙
    const r = Math.round(60 + t * 190);
    const g = Math.round(90 + t * 70 - t * t * 40);
    const b = Math.round(130 - t * 100);
    return `rgb(${r},${g},${b})`;
  }

  function paintMap() {
    clear(mapCard);
    const peak = peakTemperature(curve);
    const field = sampleTempField(curve, 26, 22, 1234);
    const W = 640, H = 360;
    const halfX = 0.95, halfZ = 1.05;
    const px = (x: number) => ((x + halfX) / (2 * halfX)) * W;
    const py = (z: number) => H - ((z + halfZ) / (2 * halfZ)) * H;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('style', 'width:100%;border-radius:10px;border:1px solid var(--line)');

    // 温度场格点
    const cellW = W / 26, cellH = H / 22;
    for (const smp of field) {
      const rect = document.createElementNS(svg.namespaceURI, 'rect');
      rect.setAttribute('x', String(px(smp.x) - cellW / 2));
      rect.setAttribute('y', String(py(smp.z) - cellH / 2));
      rect.setAttribute('width', String(cellW + 1));
      rect.setAttribute('height', String(cellH + 1));
      rect.setAttribute('fill', tempColor(smp.temp, peak));
      rect.setAttribute('opacity', '0.82');
      svg.append(rect);
    }

    // 窑门/烟囱标注
    const label = (txt: string, x: number, y: number) => {
      const t = document.createElementNS(svg.namespaceURI, 'text');
      t.setAttribute('x', String(x)); t.setAttribute('y', String(y));
      t.setAttribute('fill', 'rgba(255,255,255,.75)');
      t.setAttribute('font-size', '13');
      t.textContent = txt;
      svg.append(t);
    };
    label('▲ 烟囱（还原深、偏热）', W / 2 - 70, 20);
    label('▼ 窑门（偏冷、偏氧化）', W / 2 - 70, H - 8);

    // 窑位
    for (const slot of s.slots) {
      const t = localPeakTemp(curve, slot, s.params.seed | 0);
      const red = localReduction(curve, slot, 1);
      const g = document.createElementNS(svg.namespaceURI, 'g');
      g.setAttribute('style', 'cursor:pointer');
      const c = document.createElementNS(svg.namespaceURI, 'circle');
      c.setAttribute('cx', String(px(slot.x)));
      c.setAttribute('cy', String(py(slot.z)));
      c.setAttribute('r', slot.id === selectedSlotId ? '20' : '16');
      c.setAttribute('fill', 'rgba(15,18,25,.72)');
      c.setAttribute('stroke', slot.id === selectedSlotId ? '#fff' : 'rgba(255,255,255,.55)');
      c.setAttribute('stroke-width', slot.id === selectedSlotId ? '2.5' : '1.2');
      g.append(c);
      const tx = document.createElementNS(svg.namespaceURI, 'text');
      tx.setAttribute('x', String(px(slot.x)));
      tx.setAttribute('y', String(py(slot.z) - 1));
      tx.setAttribute('text-anchor', 'middle');
      tx.setAttribute('fill', '#fff');
      tx.setAttribute('font-size', '9.5');
      tx.textContent = slot.name;
      g.append(tx);
      const tx2 = document.createElementNS(svg.namespaceURI, 'text');
      tx2.setAttribute('x', String(px(slot.x)));
      tx2.setAttribute('y', String(py(slot.z) + 10));
      tx2.setAttribute('text-anchor', 'middle');
      tx2.setAttribute('fill', red > 0.45 ? '#ffc9b0' : '#bfe3ec');
      tx2.setAttribute('font-size', '8.5');
      tx2.textContent = `${Math.round(t)}℃ R${red.toFixed(2)}`;
      g.append(tx2);
      g.addEventListener('click', () => { selectedSlotId = slot.id; store.patchParams({ slotId: slot.id }); paintAll(); });
      svg.append(g);
    }
    mapCard.append(h('h3', { class: 'section-title' }, `窑内温度场 · ${curve.name}（基准峰温 ${peakTemperature(curve)}℃）`));
    mapCard.append(svg as unknown as HTMLElement);

    // 图例
    mapCard.append(h('div', { style: 'display:flex;gap:14px;margin-top:8px;align-items:center;font-size:11.5px;color:var(--fg-dim)' },
      h('span', {}, '偏凉'),
      h('span', { style: `display:inline-block;width:160px;height:10px;border-radius:5px;background:linear-gradient(90deg,${tempColor(peak - 45, peak)},${tempColor(peak + 35, peak)})` }),
      h('span', {}, '偏热'),
      h('span', { class: 'faint' }, 'R 为该窑位实际还原指数 0~1')));
  }

  function paintDetail() {
    clear(detail);
    const slot = s.slots.find((x) => x.id === selectedSlotId);
    if (!slot) return;
    const peak = localPeakTemp(curve, slot, s.params.seed | 0);
    const red = localReduction(curve, slot, s.params.reductionScale);
    const draft: KilnSlot = structuredClone(slot);
    const slotId = slot.id;

    const card = h('div', { class: 'card' },
      h('h3', { class: 'section-title' }, `窑位：${slot.name}`),
      h('div', { class: 'stat-grid', style: 'grid-template-columns:1fr 1fr' },
        stat('实际峰值温度', `${peak.toFixed(0)} ℃`),
        stat('实际还原指数', red.toFixed(3)),
        stat('窑内坐标 x / z', `${slot.x.toFixed(2)} / ${slot.z.toFixed(2)} m`),
        stat('高度 y', `${slot.y.toFixed(2)} m`)),
      h('div', { style: 'height:14px' }),
      h('label', { class: 'field' }, h('span', {}, `温度偏差 ℃（正=偏热，当前 ${draft.tempBias}）`),
        slider(draft.tempBias, -60, 60, 1, (v) => { draft.tempBias = v; save(); })),
      h('label', { class: 'field' }, h('span', {}, `气氛偏差（正=偏氧化 / 负=偏还原，当前 ${draft.atmosphereBias}）`),
        slider(draft.atmosphereBias, -1, 1, 0.05, (v) => { draft.atmosphereBias = +v.toFixed(2); save(); })),
      h('p', { class: 'faint' }, '偏差自动写回 IndexedDB，并在窑变预览中按此窑位计算。'),
    );
    detail.append(card);

    // 全部窑位表
    const table = h('div', { class: 'card', style: 'margin-top:16px' },
      h('h3', { class: 'section-title' }, '全部窑位参数'),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '窑位'), h('th', { class: 'num' }, '温度偏差℃'), h('th', { class: 'num' }, '实际峰温℃'),
          h('th', { class: 'num' }, '气氛偏差'), h('th', { class: 'num' }, '还原指数'))),
        h('tbody', {}, ...s.slots.map((sl) => h('tr', {
          style: sl.id === selectedSlotId ? 'background:rgba(200,121,74,.1)' : '',
          onclick: () => { selectedSlotId = sl.id; store.patchParams({ slotId: sl.id }); paintAll(); },
        },
          h('td', {}, sl.name),
          h('td', { class: 'num' }, String(sl.tempBias)),
          h('td', { class: 'num' }, Math.round(localPeakTemp(curve, sl, s.params.seed | 0)).toString()),
          h('td', { class: 'num' }, sl.atmosphereBias.toFixed(2)),
          h('td', { class: 'num' }, localReduction(curve, sl, 1).toFixed(2)))))));
    detail.append(table);

    async function save() {
      const idx = s.slots.findIndex((x) => x.id === slotId);
      s.slots[idx] = draft;
      await store.saveSlots([...s.slots]);
    }
  }

  function paintAll() { paintMap(); paintDetail(); }
  paintAll();
  root.append(body);
  return root;
}

function stat(k: string, v: string): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
}

function slider(value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLElement {
  return h('input', {
    type: 'range', min, max, step, value,
    oninput: (e) => onChange(parseFloat((e.target as HTMLInputElement).value)),
  });
}
