import { h, clear, numberInput } from '../ui/dom';
import { store } from '../core/store';
import { peakTemperature, reductionIndex, reductionWindow } from '../core/kiln';
import type { FiringCurve, FiringSegment } from '../core/types';
import { uid } from '../core/random';

export async function renderFiring(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  let selectedId = s.params.curveId || s.curves[0]?.id;

  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '烧成曲线'),
      h('p', { class: 'page-desc' }, '分段编辑升温节奏；气氛值 1=强氧化、0=中性、-1=强还原。还原期起止与浓淡直接决定铜红/天青走向。')),
  );

  const body = h('div', { class: 'grid grid-side' });
  const left = h('div', { class: 'card' });
  const right = h('div', {});
  body.append(left, right);

  function paintList() {
    clear(left);
    left.append(h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px' },
      h('strong', {}, `曲线（${s.curves.length}）`),
      h('button', {
        class: 'small primary', onclick: () => {
          const c: FiringCurve = {
            id: uid('fc'), name: '新烧成曲线', comment: '',
            segments: [
              { id: uid('sg'), name: '烘干', fromTemp: 0, toTemp: 350, durationMin: 90, atmosphere: 0.5 },
              { id: uid('sg'), name: '氧化升温', fromTemp: 350, toTemp: 1050, durationMin: 150, atmosphere: 0.5 },
              { id: uid('sg'), name: '还原期', fromTemp: 1050, toTemp: 1200, durationMin: 80, atmosphere: -0.7 },
              { id: uid('sg'), name: '保温', fromTemp: 1200, toTemp: 1280, durationMin: 40, atmosphere: -0.2 },
              { id: uid('sg'), name: '冷却', fromTemp: 1280, toTemp: 800, durationMin: 160, atmosphere: 0 },
            ],
            createdAt: Date.now(), updatedAt: Date.now(),
          };
          store.saveCurve(c).then(() => { selectedId = c.id; paintAll(); });
        },
      }, '＋ 新建')));
    for (const c of s.curves) {
      left.append(h('div', {
        class: `list-row ${c.id === selectedId ? 'sel' : ''}`,
        onclick: () => { selectedId = c.id; store.patchParams({ curveId: c.id }); paintAll(); },
      },
        h('div', {},
          h('div', { class: 'name' }, c.name),
          h('div', { class: 'sub' }, `${c.segments.length} 段 · 峰温 ${peakTemperature(c)}℃ · 还原指数 ${reductionIndex(c).toFixed(2)}`)),
        h('span', { class: `tag ${reductionIndex(c) > 0.5 ? 'warn' : 'info'}` }, reductionIndex(c) > 0.5 ? '强还原' : reductionIndex(c) > 0.1 ? '弱还原' : '氧化焰')));
    }
  }

  function paintDetail() {
    clear(right);
    const c = s.curves.find((x) => x.id === selectedId);
    if (!c) return;
    const draft = structuredClone(c);
    const rw = reductionWindow(draft);

    const head = h('div', { class: 'card' },
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
        h('input', {
          value: draft.name, style: 'width:260px;font-weight:700',
          oninput: (e) => { draft.name = (e.target as HTMLInputElement).value; },
        }),
        h('div', { style: 'display:flex;gap:8px' },
          h('button', { class: 'small', onclick: () => { draft.segments.push({ id: uid('sg'), name: '新段', fromTemp: 800, toTemp: 1000, durationMin: 60, atmosphere: 0 }); relink(); paintSeg(); } }, '＋ 加段'),
          h('button', {
            class: 'small danger', onclick: async () => {
              if (confirm(`删除曲线「${c.name}」？`)) { await store.deleteCurve(c.id); selectedId = s.curves[0]?.id; paintAll(); }
            },
          }, '删除'))),
      h('input', {
        value: draft.comment, style: 'margin-top:8px', placeholder: '备注',
        oninput: (e) => { draft.comment = (e.target as HTMLInputElement).value; },
      }),
      h('div', { class: 'stat-grid', style: 'margin-top:12px' },
        stat('峰值温度', `${peakTemperature(draft)} ℃`),
        stat('还原指数', reductionIndex(draft).toFixed(3)),
        stat('还原窗口', rw.depth > 0 ? `${rw.startTemp}~${rw.endTemp}℃` : '无还原段'),
        stat('还原深度', rw.depth.toFixed(2))));
    right.append(head);

    const chartCard = h('div', { class: 'card', style: 'margin-top:16px' });
    chartCard.append(h('h3', { class: 'section-title' }, '温度-时间曲线（红色阴影=还原段）'));
    chartCard.append(curveSvg(draft));
    right.append(chartCard);

    const segCard = h('div', { class: 'card', style: 'margin-top:16px' });
    segCard.append(h('h3', { class: 'section-title' }, '分段参数'));
    const segBox = h('div', {});
    segCard.append(segBox);
    right.append(segCard);

    function relink() {
      // 相邻段温度自动接续
      for (let i = 0; i < draft.segments.length; i++) {
        if (i > 0) draft.segments[i].fromTemp = draft.segments[i - 1].toTemp;
      }
    }

    function paintSeg() {
      clear(segBox);
      segBox.append(h('div', { class: 'seg-row faint' },
        h('span', {}, '段名'), h('span', {}, '起℃'), h('span', {}, '止℃'),
        h('span', {}, '分钟'), h('span', {}, '气氛 -1~1'), h('span', {})));
      draft.segments.forEach((seg: FiringSegment, i: number) => {
        const atmColor = seg.atmosphere < -0.05 ? 'var(--red)' : seg.atmosphere > 0.05 ? 'var(--accent-2)' : 'var(--fg-dim)';
        segBox.append(h('div', { class: 'seg-row' },
          h('input', { value: seg.name, oninput: (e) => { seg.name = (e.target as HTMLInputElement).value; } }),
          numberInput(seg.fromTemp, 10, (v) => { seg.fromTemp = v; }, 0, 1500),
          numberInput(seg.toTemp, 10, (v) => { seg.toTemp = v; relink(); paintSeg(); refreshChart(); }, 0, 1500),
          numberInput(seg.durationMin, 5, (v) => { seg.durationMin = Math.max(1, v); refreshChart(); }, 1),
          h('span', { style: `color:${atmColor};font-weight:600` },
            numberInput(seg.atmosphere, 0.05, (v) => { seg.atmosphere = Math.max(-1, Math.min(1, v)); paintSeg(); refreshChart(); }, -1, 1)),
          h('button', {
            class: 'small danger',
            onclick: () => { draft.segments.splice(i, 1); relink(); paintSeg(); refreshChart(); },
          }, '删')));
      });
      segBox.append(h('div', { style: 'display:flex;gap:10px;margin-top:12px;align-items:center' },
        h('button', { class: 'primary', onclick: () => store.saveCurve(draft).then(paintAll) }, '保存曲线'),
        h('span', { class: 'faint' }, '总用时 ' + draft.segments.reduce((a, x) => a + x.durationMin, 0) + ' 分钟')));
    }

    function refreshChart() {
      const old = chartCard.querySelectorAll('svg');
      old.forEach((n) => n.remove());
      chartCard.append(curveSvg(draft));
      // 顶部统计也刷新
      paintHeadStats();
    }
    function paintHeadStats() {
      const stats = head.querySelectorAll('.stat');
      const vals = [`${peakTemperature(draft)} ℃`, reductionIndex(draft).toFixed(3),
        rw.depth > 0 ? `${rw.startTemp}~${rw.endTemp}℃` : '无还原段', rw.depth.toFixed(2)];
      stats.forEach((el, i) => { (el.querySelector('.v') as HTMLElement).textContent = vals[i]; });
    }
    paintSeg();
  }

  function paintAll() { paintList(); paintDetail(); }
  paintAll();
  root.append(body);
  return root;
}

function stat(k: string, v: string): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
}

function curveSvg(c: FiringCurve): SVGElement {
  const W = 680, H = 260, padL = 46, padB = 34, padT = 14, padR = 14;
  const totalMin = c.segments.reduce((a, s) => a + s.durationMin, 0) || 1;
  const peak = Math.max(peakTemperature(c), 100);
  const x = (min: number) => padL + (min / totalMin) * (W - padL - padR);
  const y = (t: number) => H - padB - (t / (peak * 1.05)) * (H - padT - padB);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'curve-svg');

  // 温度网格
  for (let t = 0; t <= peak * 1.05; t += 200) {
    svg.append(ele('line', { x1: padL, y1: y(t), x2: W - padR, y2: y(t), stroke: 'rgba(255,255,255,.07)' }));
    const txt = ele('text', { x: padL - 6, y: y(t) + 4, 'text-anchor': 'end', fill: '#8a93a5', 'font-size': 10 }, `${t}`);
    svg.append(txt);
  }

  // 还原段阴影
  let acc = 0;
  for (const s of c.segments) {
    if (s.atmosphere < -0.05 && (s.fromTemp + s.toTemp) / 2 > 900) {
      const rect = ele('rect', {
        x: x(acc), y: padT, width: x(acc + s.durationMin) - x(acc), height: H - padT - padB,
        fill: 'rgba(212,100,92,.16)',
      });
      svg.append(rect);
    }
    acc += s.durationMin;
  }

  // 温度折线
  let d = `M${x(0)},${y(c.segments[0]?.fromTemp ?? 0)}`;
  acc = 0;
  for (const s of c.segments) {
    acc += s.durationMin;
    d += ` L${x(acc)},${y(s.toTemp)}`;
  }
  svg.append(ele('path', { d, fill: 'none', stroke: '#e0945f', 'stroke-width': 2.5 }));

  // 气氛柱（底部）
  acc = 0;
  for (const s of c.segments) {
    const hgt = Math.abs(s.atmosphere) * 26;
    const yy = s.atmosphere < 0 ? H - padB : H - padB - hgt;
    svg.append(ele('rect', {
      x: x(acc), y: yy, width: Math.max(2, x(acc + s.durationMin) - x(acc) - 1), height: hgt,
      fill: s.atmosphere < 0 ? 'rgba(212,100,92,.8)' : 'rgba(111,168,184,.8)',
    }));
    acc += s.durationMin;
  }

  // 轴标注
  svg.append(ele('text', { x: padL, y: H - 8, fill: '#8a93a5', 'font-size': 10 }, '0 min'));
  svg.append(ele('text', { x: W - padR, y: H - 8, 'text-anchor': 'end', fill: '#8a93a5', 'font-size': 10 }, `${totalMin} min`));
  svg.append(ele('text', { x: 8, y: padT + 8, fill: '#8a93a5', 'font-size': 10 }, '℃'));
  return svg;
}

function ele(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text != null) el.textContent = text;
  return el;
}
