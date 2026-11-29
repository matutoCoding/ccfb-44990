// ============================================================================
// 页面四：烧成曲线
// - 分段编辑：段末温度 / 时长 / 气氛 / 还原浓度
// - 温度-时间曲线 + 还原窗口高亮
// - 积分统计：峰值、还原剂量、保温时长、升温速率
// ============================================================================

import { makeId } from '../core/db';
import { integrateCurve, tempAt } from '../core/kiln';
import type { FiringCurve, FiringSegment, KilnZone } from '../core/types';
import { clear, h, numberInput, selectInput, toast } from './dom';
import { store } from './store';

export function renderCurvePage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '烧成曲线' }));

  const curve = store.getCurve(store.config.curveId) ?? store.curves[0];
  if (!curve) {
    root.append(h('p', { textContent: '暂无曲线数据' }));
    return;
  }
  const editing: FiringCurve = structuredClone(curve);

  const chart = h('canvas', { width: 860, height: 300, style: 'background:#0c0e13;border-radius:8px;max-width:100%' });
  const card = h('div', { className: 'card' }, h('h3', { textContent: `分段编辑：${editing.name}` }));

  const head = h('div', { className: 'curve-row curve-head' },
    h('span', { textContent: '段名' }),
    h('span', { textContent: '段末温度 ℃' }),
    h('span', { textContent: '时长 min' }),
    h('span', { textContent: '气氛' }),
    h('span', { textContent: '还原浓度 0~1' }),
    h('span', { textContent: '段末时刻' }),
    h('span', { textContent: '' }),
  );
  const rows = h('div', { className: 'curve-editor' }, head);

  const redraw = (): void => {
    drawCurveChart(chart, editing);
    // 统计
    statsBox.replaceChildren();
    const stats = integrateCurve(editing);
    const position = store.getPosition(store.config.kilnPositionId);
    const statsAtPos = position ? integrateCurve(editing, position) : null;
    statsBox.append(
      h('h3', { textContent: '积分统计' }),
      h('table', { className: 'data' },
        h('tbody', {},
          statRow('总时长', `${totalMinutes(editing)} min`),
          statRow('曲线峰值温度', `${stats.peakTempC.toFixed(0)} ℃`),
          statRow('还原窗口', stats.reductionWindow ? `${stats.reductionWindow.startMin}~${stats.reductionWindow.endMin} min` : '无还原段'),
          statRow('还原剂量 ∑浓度·时长', stats.reductionDose.toFixed(2)),
          statRow('高温保温（≥1150℃）', `${stats.soakMin} min`),
          statRow('平均升温速率', `${stats.avgRampRate.toFixed(2)} ℃/min`),
          ...(statsAtPos
            ? [
                statRow(`当前窑位「${position!.name}」峰值`, `${statsAtPos.peakTempC.toFixed(0)} ℃（温偏 ${position!.tempOffsetC}℃）`),
                statRow('当前窑位还原剂量', statsAtPos.reductionDose.toFixed(2)),
              ]
            : []),
        ),
      ),
    );
  };

  const renderRows = (): void => {
    // 保留 head，清掉其余
    Array.from(rows.children).slice(1).forEach((c) => c.remove());
    let t = 0;
    editing.segments.forEach((seg, i) => {
      t += seg.durationMin;
      const tempIn = numberInput(seg.endTempC, 5, 100, 1400);
      const durIn = numberInput(seg.durationMin, 5, 1, 600);
      const zoneSel = selectInput(
        [
          { value: 'oxidizing', label: '氧化' },
          { value: 'neutral', label: '中性' },
          { value: 'reducing', label: '还原' },
        ],
        seg.atmosphere,
      );
      const strengthIn = numberInput(seg.reductionStrength, 0.05, 0, 1);
      const bind = (): void => {
        seg.endTempC = Number(tempIn.value) || 0;
        seg.durationMin = Math.max(1, Number(durIn.value) || 1);
        seg.atmosphere = zoneSel.value as KilnZone;
        seg.reductionStrength = Math.max(0, Math.min(1, Number(strengthIn.value) || 0));
        redraw();
      };
      for (const el of [tempIn, durIn, zoneSel, strengthIn]) el.addEventListener('input', bind);
      rows.append(
        h('div', { className: 'curve-row' },
          h('input', { value: seg.name, oninput: (e: Event) => { seg.name = (e.target as HTMLInputElement).value; } }),
          tempIn,
          durIn,
          zoneSel,
          strengthIn,
          h('span', { className: 'muted', textContent: `${t} min` }),
          h('button', {
            className: 'danger',
            textContent: '删',
            onclick: () => {
              editing.segments.splice(i, 1);
              renderRows();
              redraw();
            },
          }),
        ),
      );
    });
  };

  const statsBox = h('div');
  card.append(
    rows,
    h('div', { className: 'row', style: 'margin-top:12px' },
      h('button', {
        textContent: '＋ 添加段',
        onclick: () => {
          const last = editing.segments[editing.segments.length - 1];
          editing.segments.push({
            id: makeId('fs'),
            name: '新段',
            endTempC: last?.endTempC ?? 1000,
            durationMin: 30,
            atmosphere: 'neutral',
            reductionStrength: 0,
          } satisfies FiringSegment);
          renderRows();
          redraw();
        },
      }),
      h('button', {
        className: 'primary',
        textContent: '保存曲线',
        onclick: async () => {
          await store.save('curves', editing);
          store.patchConfig({ curveId: editing.id });
          toast('烧成曲线已保存');
        },
      }),
      h('button', {
        className: 'ghost',
        textContent: '另存为新曲线',
        onclick: async () => {
          const copy: FiringCurve = structuredClone(editing);
          copy.id = makeId('curve');
          copy.name = `${editing.name}（副本）`;
          await store.save('curves', copy);
          store.patchConfig({ curveId: copy.id });
          toast(`已另存为 ${copy.name}`);
          renderCurvePage(root);
        },
      }),
    ),
  );

  root.append(
    h('div', { className: 'card' }, h('h3', { textContent: '温度-时间曲线（红色区间 = 还原期，深浅 = 还原浓度）' }), chart),
    card,
    statsBox,
  );
  renderRows();
  redraw();
}

function statRow(k: string, v: string): HTMLTableRowElement {
  return h('tr', {}, h('th', { textContent: k }), h('td', { textContent: v }));
}

function totalMinutes(curve: FiringCurve): number {
  return curve.segments.reduce((s, x) => s + x.durationMin, 0);
}

function drawCurveChart(canvas: HTMLCanvasElement, curve: FiringCurve): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const padL = 56;
  const padB = 36;
  const padT = 16;
  const total = Math.max(1, totalMinutes(curve));
  const maxTemp = Math.max(...curve.segments.map((s) => s.endTempC), 1300);
  const xOf = (t: number) => padL + (t / total) * (W - padL - 16);
  const yOf = (temp: number) => H - padB - (temp / (maxTemp * 1.05)) * (H - padB - padT);

  // 网格
  ctx.strokeStyle = '#2a2f3d';
  ctx.fillStyle = '#9aa1b5';
  ctx.font = '11px sans-serif';
  for (let temp = 200; temp <= maxTemp; temp += 200) {
    ctx.beginPath();
    ctx.moveTo(padL, yOf(temp));
    ctx.lineTo(W - 16, yOf(temp));
    ctx.stroke();
    ctx.fillText(`${temp}℃`, 8, yOf(temp) + 4);
  }

  // 还原窗口背景
  let t = 0;
  for (const seg of curve.segments) {
    if (seg.atmosphere === 'reducing') {
      const x0 = xOf(t);
      const x1 = xOf(t + seg.durationMin);
      ctx.fillStyle = `rgba(200,80,60,${0.12 + seg.reductionStrength * 0.22})`;
      ctx.fillRect(x0, padT, x1 - x0, H - padB - padT);
    }
    t += seg.durationMin;
  }

  // 折线
  ctx.strokeStyle = '#e6b060';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(20));
  t = 0;
  let prev = 20;
  for (const seg of curve.segments) {
    // 段内中点与终点
    ctx.lineTo(xOf(t + seg.durationMin), yOf(seg.endTempC));
    t += seg.durationMin;
    prev = seg.endTempC;
  }
  ctx.stroke();
  void prev;

  // 坐标轴标注
  ctx.fillStyle = '#9aa1b5';
  for (let m = 0; m <= total; m += Math.max(30, Math.round(total / 8 / 30) * 30)) {
    ctx.fillText(`${m}min`, xOf(m) - 10, H - 12);
  }
  // 段节点
  ctx.fillStyle = '#e6e8ef';
  t = 0;
  for (const seg of curve.segments) {
    t += seg.durationMin;
    ctx.beginPath();
    ctx.arc(xOf(t), yOf(seg.endTempC), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  void tempAt; // 保留导出引用（外部模块使用）
}
