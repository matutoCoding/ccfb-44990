import { h, clear, numberInput } from '../ui/dom';
import { store } from '../core/store';
import { buildLathe, parseObj, thicknessFactor, type MeshData } from '../core/geometry';
import type { Vessel } from '../core/types';
import { uid } from '../core/random';

export async function renderVessels(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  let selectedId = s.vessels[0]?.id;

  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '器型'),
      h('p', { class: 'page-desc' }, '轮廓母线旋转生成器型，也可导入外部 OBJ；下方曲线同时展示施釉后的釉层厚度分布——口沿与底足各薄一圈。')),
  );
  const body = h('div', { class: 'grid grid-side' });
  const left = h('div', { class: 'card' });
  const right = h('div', {});
  body.append(left, right);

  function paintList() {
    clear(left);
    left.append(h('strong', { style: 'display:block;margin-bottom:10px' }, `器型（${s.vessels.length}）`));
    for (const v of s.vessels) {
      left.append(h('div', {
        class: `list-row ${v.id === selectedId ? 'sel' : ''}`,
        onclick: () => { selectedId = v.id; paintAll(); },
      },
        h('div', {},
          h('div', { class: 'name' }, v.name),
          h('div', { class: 'sub' }, v.kind === 'lathe'
            ? `旋转体 · 高 ${v.height}mm · ${v.radialSegments} 段`
            : `OBJ 导入 · ${v.objName ?? ''}`))));
    }
    left.append(h('button', {
      class: 'small primary', style: 'margin-top:8px;width:100%',
      onclick: () => openEditor(null),
    }, '＋ 新建轮廓器型'));
  }

  function paintDetail() {
    clear(right);
    const v = s.vessels.find((x) => x.id === selectedId);
    if (!v) return;

    let mesh: MeshData | null = null;
    if (v.kind === 'lathe' && v.profile) mesh = buildLathe(v.profile, v.radialSegments, v.height);

    right.append(
      h('div', { class: 'card' },
        h('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
          h('strong', { style: 'font-size:16px' }, v.name),
          h('div', { style: 'display:flex;gap:8px' },
            v.kind === 'lathe' ? h('button', { class: 'small', onclick: () => openEditor(v) }, '编辑轮廓') : null,
            h('button', {
              class: 'small danger',
              onclick: async () => { if (confirm(`删除器型「${v.name}」？`)) { await store.deleteVessel(v.id); selectedId = s.vessels[0]?.id; paintAll(); } },
            }, '删除'))),
        h('div', { class: 'faint', style: 'margin-top:6px' },
          mesh ? `${mesh.vertexCount} 顶点 / ${mesh.indexCount / 3} 三角面 · 最大半径 ${mesh.radius.toFixed(1)}mm · 高 ${v.height}mm` : v.objSummary),
      ),
    );

    if (mesh) {
      const card = h('div', { class: 'card', style: 'margin-top:16px' });
      card.append(h('h3', { class: 'section-title' }, '母线（右半剖面）与釉厚分布'));
      card.append(profileSvg(v, mesh));
      right.append(card);
    } else {
      right.append(h('div', { class: 'card faint', style: 'margin-top:16px' }, 'OBJ 器型不提供母线编辑，可在窑变预览页直接查看釉厚效果。'));
    }

    // OBJ 导入
    const importCard = h('div', { class: 'card', style: 'margin-top:16px' },
      h('h3', { class: 'section-title' }, '导入 OBJ 器型'),
      h('p', { class: 'faint' }, '支持仅含 v / f 的标准多边形 OBJ（多边形自动三角扇化，法线自动重算）。'),
      h('input', {
        type: 'file', accept: '.obj',
        onchange: async (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (!file) return;
          try {
            const text = await file.text();
            const { mesh: m, summary } = parseObj(text);
            const vessel: Vessel = {
              id: uid('vp'), name: file.name.replace(/\.obj$/i, ''), kind: 'obj',
              height: m.height, wallMm: 4, radialSegments: 0,
              objName: file.name, objSummary: summary, createdAt: Date.now(),
            };
            await store.saveVessel(vessel);
            selectedId = vessel.id;
            paintAll();
          } catch (err) {
            alert(`OBJ 解析失败：${(err as Error).message}`);
          }
        },
      }));
    right.append(importCard);
  }

  function paintAll() { paintList(); paintDetail(); }
  paintAll();
  root.append(body);

  // ---------- 轮廓编辑器 ----------
  function openEditor(origin: Vessel | null) {
    const draft: Vessel = origin
      ? structuredClone(origin)
      : {
          id: uid('vp'), name: '新器型', kind: 'lathe',
          profile: [
            { r: 0, y: 0 }, { r: 40, y: 0 }, { r: 46, y: 20 },
            { r: 80, y: 60 }, { r: 90, y: 110 }, { r: 70, y: 140 },
            { r: 34, y: 152 }, { r: 30, y: 170 }, { r: 0, y: 172 },
          ],
          height: 172, wallMm: 4, radialSegments: 96, createdAt: Date.now(),
        };

    const mask = h('div', { class: 'modal-mask', onclick: (e) => { if (e.target === mask) mask.remove(); } });
    const modal = h('div', { class: 'modal' });
    mask.append(modal);

    const nameInput = h('input', { value: draft.name }) as HTMLInputElement;
    const heightInput = numberInput(draft.height, 1, (v) => { draft.height = v; paintEdit(); }, 20, 2000);
    const segInput = numberInput(draft.radialSegments, 8, (v) => { draft.radialSegments = Math.max(12, Math.min(192, v)); }, 12, 192);
    const pointBox = h('div', { style: 'max-height:230px;overflow:auto' });
    const svgHost = h('div', {});

    function paintEdit() {
      clear(svgHost);
      const m = buildLathe(draft.profile!, draft.radialSegments, draft.height);
      svgHost.append(profileSvg(draft, m, true, (idx, nr, ny) => {
        draft.profile![idx].r = nr;
        draft.profile![idx].y = ny;
        paintEdit();
      }));
      clear(pointBox);
      pointBox.append(h('div', { class: 'faint', style: 'margin-bottom:6px' }, '控制点（r 半径 mm / y 高度 mm），端点 r=0 用于封口'));
      draft.profile!.forEach((pt, i) => {
        pointBox.append(h('div', { style: 'display:grid;grid-template-columns:34px 1fr 1fr auto;gap:6px;align-items:center;margin-bottom:4px' },
          h('span', { class: 'faint' }, `P${i}`),
          numberInput(pt.r, 1, (v) => { pt.r = Math.max(0, v); paintEdit(); }, 0),
          numberInput(pt.y, 1, (v) => { pt.y = Math.max(0, v); paintEdit(); }, 0),
          h('button', {
            class: 'small danger',
            onclick: () => { if (draft.profile!.length > 4) { draft.profile!.splice(i, 1); paintEdit(); } },
          }, '删')));
      });
    }

    modal.append(
      h('h3', {}, origin ? '编辑轮廓' : '新建轮廓器型'),
      h('label', { class: 'field' }, h('span', {}, '名称'), nameInput),
      h('div', { class: 'grid grid-2' },
        h('label', { class: 'field' }, h('span', {}, '总高 mm'), heightInput),
        h('label', { class: 'field' }, h('span', {}, '旋转分段（越大越圆）'), segInput)),
      svgHost,
      h('div', { style: 'margin:10px 0;display:flex;gap:8px' },
        h('button', {
          class: 'small', onclick: () => {
            const last = draft.profile![draft.profile!.length - 1];
            draft.profile!.splice(draft.profile!.length - 1, 0, { r: last.r, y: last.y - 12 });
            paintEdit();
          },
        }, '＋ 增加控制点'),
      ),
      pointBox,
      h('div', { class: 'row-actions' },
        h('button', { onclick: () => mask.remove() }, '取消'),
        h('button', {
          class: 'primary',
          onclick: async () => {
            draft.name = nameInput.value || '未命名器型';
            draft.profile!.sort((a, b) => a.y - b.y);
            await store.saveVessel(draft);
            selectedId = draft.id;
            mask.remove();
            paintAll();
          },
        }, '保存')),
    );
    paintEdit();
    document.body.append(mask);
  }

  return root;
}

/** 母线 SVG：按器型真实高宽比的剖面图，右半母线 + 镜像，蓝带为釉厚 */
function profileSvg(v: Vessel, mesh: MeshData, editable = false, onDrag?: (i: number, r: number, y: number) => void): HTMLElement {
  const pad = 28;
  const maxR = mesh.radius * 1.18 || 1;
  const maxY = v.height;
  // 数据坐标：x ∈ [-maxR, maxR]，y ∈ [0, maxY]
  const W = 460;
  const H = Math.round((W * maxY) / (2 * maxR)); // 等比例：宽对应 2*maxR
  const sx = (r: number) => pad + ((r + maxR) / (2 * maxR)) * (W - pad * 2);
  const sy = (y: number) => H - pad - (y / maxY) * (H - pad * 2);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('style', 'width:100%;max-height:460px;background:var(--bg-panel);border-radius:10px;border:1px solid var(--line)');

  // 网格
  for (let g = 0; g <= 4; g++) {
    const x = pad + ((W - pad * 2) * g) / 4;
    svg.append(svgLine(x, pad, x, H - pad, 'rgba(255,255,255,.06)'));
    const y = pad + ((H - pad * 2) * g) / 4;
    svg.append(svgLine(pad, y, W - pad, y, 'rgba(255,255,255,.06)'));
  }
  // 中轴线
  svg.append(svgLine(sx(0), pad, sx(0), H - pad, 'rgba(255,255,255,.14)'));

  const recipe = store.get().recipes[0];
  const app = recipe?.application ?? 'dip';
  const baseT = recipe?.baseThicknessMm ?? 0.9;
  const profilePts = v.profile ?? [];

  // 釉厚带（右半，厚度视觉放大 2.2×）
  const thickPath = document.createElementNS(svg.namespaceURI, 'path');
  let td = '';
  profilePts.forEach((p, i) => {
    const hn = Math.max(0, Math.min(1, p.y / maxY));
    const t = baseT * thicknessFactor(hn, app) * 2.2;
    td += `${i === 0 ? 'M' : 'L'}${sx(p.r)},${sy(p.y)} L${sx(p.r + t)},${sy(p.y)} `;
  });
  for (let i = profilePts.length - 1; i >= 0; i--) {
    td += `L${sx(profilePts[i].r)},${sy(profilePts[i].y)} `;
  }
  thickPath.setAttribute('d', td);
  thickPath.setAttribute('fill', 'rgba(111,168,184,.4)');
  svg.append(thickPath);

  // 右半母线 + 左半镜像
  const right = profilePts.map((p) => `${sx(p.r)},${sy(p.y)}`).join(' L');
  const left = profilePts.map((p) => `${sx(-p.r)},${sy(p.y)}`).reverse().join(' L');
  const body = document.createElementNS(svg.namespaceURI, 'path');
  body.setAttribute('d', `M${right} L${left} Z`);
  body.setAttribute('fill', 'rgba(231,233,240,.05)');
  body.setAttribute('stroke', '#e7e9f0');
  body.setAttribute('stroke-width', '2');
  svg.append(body);

  // 控制点（仅右半，可拖拽）
  if (editable && onDrag) {
    profilePts.forEach((p, i) => {
      const c = document.createElementNS(svg.namespaceURI, 'circle');
      c.setAttribute('cx', String(sx(p.r)));
      c.setAttribute('cy', String(sy(p.y)));
      c.setAttribute('r', '5');
      c.setAttribute('fill', '#c8794a');
      c.setAttribute('style', 'cursor:grab');
      const drag = (e: PointerEvent) => {
        c.setPointerCapture(e.pointerId);
        const move = (ev: Event) => {
          const pev = ev as PointerEvent;
          const rect = svg.getBoundingClientRect();
          const px = ((pev.clientX - rect.left) / rect.width) * W;
          const py = ((pev.clientY - rect.top) / rect.height) * H;
          const nr = Math.max(0, Math.min(maxR, ((px - pad) / (W - pad * 2)) * 2 * maxR - maxR));
          const ny = Math.max(0, Math.min(maxY, ((H - pad - py) / (H - pad * 2)) * maxY));
          onDrag(i, Math.round(nr * 10) / 10, Math.round(ny * 10) / 10);
        };
        const up = () => { c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); };
        c.addEventListener('pointermove', move);
        c.addEventListener('pointerup', up);
      };
      c.addEventListener('pointerdown', drag as EventListener);
      svg.append(c);
    });
  }

  const note = h('div', { class: 'faint', style: 'margin-top:6px;display:flex;gap:16px;flex-wrap:wrap' },
    h('span', {}, '— 器型剖面（左右镜像）'),
    h('span', { style: 'color:var(--accent-2)' }, '▒ 釉层厚度（视觉放大 2.2×，口沿/底足薄圈可见）'),
    h('span', {}, `施釉：${recipe ? recipe.name : '默认'} / 基础厚 ${baseT}mm`));
  return h('div', {}, svg as unknown as HTMLElement, note);
}

function svgLine(x1: number, y1: number, x2: number, y2: number, stroke = 'rgba(255,255,255,.14)'): SVGLineElement {
  const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l.setAttribute('x1', String(x1)); l.setAttribute('y1', String(y1));
  l.setAttribute('x2', String(x2)); l.setAttribute('y2', String(y2));
  l.setAttribute('stroke', stroke);
  return l;
}
