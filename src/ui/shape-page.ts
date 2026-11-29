// ============================================================================
// 页面二：器型
// - 轮廓线编辑器（r/y 点表 + 2D 预览，旋转成器）
// - OBJ 导入（文本粘贴 / 文件读取）
// - 施釉厚度分布说明与可视化（口沿、底足薄一圈）
// ============================================================================

import { makeId } from '../core/db';
import {
  applyThicknessDistribution,
  latheToMesh,
  parseObj,
} from '../core/geometry';
import type { ProfilePoint, VesselShape } from '../core/types';
import { clear, h, labeledField, numberInput, toast } from './dom';
import { store } from './store';

export function renderShapePage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '器型' }));

  const listCard = h('div', { className: 'card' }, h('h3', { textContent: `器型列表（${store.shapes.length}）` }));
  const table = h('table', { className: 'data' });
  table.append(
    h('thead', {}, h('tr', {},
      h('th', { textContent: '名称' }),
      h('th', { textContent: '来源' }),
      h('th', { textContent: '标称高度' }),
      h('th', { textContent: '操作' }),
    )),
  );
  const tbody = h('tbody');
  for (const s of store.shapes) {
    tbody.append(
      h('tr', {},
        h('td', { textContent: s.name }),
        h('td', { textContent: s.source.kind === 'lathe' ? `轮廓旋转（${s.source.profile.length} 点 / ${s.source.segments} 段）` : `OBJ：${s.source.fileName}` }),
        h('td', { textContent: `${s.nominalHeightCm} cm` }),
        h('td', {},
          h('button', {
            textContent: s.source.kind === 'lathe' ? '编辑轮廓' : '查看',
            onclick: () => (s.source.kind === 'lathe' ? latheEditor(s) : objViewer(s)),
          }),
          h('button', {
            className: 'danger',
            textContent: '删除',
            onclick: async () => {
              await store.remove('shapes', s.id);
              toast(`已删除器型 ${s.name}`);
              renderShapePage(root);
            },
          }),
        ),
      ),
    );
  }
  table.append(tbody);
  listCard.append(
    table,
    h('div', { className: 'row', style: 'margin-top:12px' },
      h('button', { className: 'primary', textContent: '＋ 新建轮廓器型', onclick: () => latheEditor(null) }),
      h('button', { textContent: '↑ 导入 OBJ', onclick: () => objImporter() }),
    ),
  );
  root.append(listCard);

  // --------------------------------------------------------------------------
  function latheEditor(existing: VesselShape | null): void {
    const editing: VesselShape = existing
      ? structuredClone(existing)
      : {
          id: makeId('shape'),
          name: '新轮廓器型',
          nominalHeightCm: 20,
          createdAt: Date.now(),
          source: {
            kind: 'lathe',
            profile: [
              { r: 0, y: 0 },
              { r: 4, y: 0.4 },
              { r: 5, y: 6 },
              { r: 5.4, y: 14 },
              { r: 3.4, y: 18 },
              { r: 3.8, y: 18.6 },
            ],
            segments: 64,
          },
        };
    const profile: ProfilePoint[] =
      editing.source.kind === 'lathe' ? editing.source.profile : [];

    const card = h('div', { className: 'card' });
    card.append(h('h3', { textContent: existing ? `编辑：${existing.name}` : '轮廓线编辑器（自底心 → 口沿）' }));
    const nameInput = h('input', { value: editing.name, style: 'width:220px' });
    const heightInput = numberInput(editing.nominalHeightCm, 0.5, 2, 200);
    const segInput = numberInput(editing.source.kind === 'lathe' ? editing.source.segments : 64, 8, 8, 128);
    card.append(
      h('div', { className: 'row' },
        labeledField('名称', nameInput),
        labeledField('标称高度 cm', heightInput),
        labeledField('旋转分段数', segInput),
      ),
    );

    const preview = h('canvas', { width: 520, height: 360, style: 'background:#0c0e13;border-radius:8px' });
    const pointTable = h('table', { className: 'data' });
    const redraw = (): void => {
      drawProfilePreview(preview, profile, Number(heightInput.value) || 20);
      renderPointRows();
    };
    const renderPointRows = (): void => {
      pointTable.replaceChildren();
      pointTable.append(
        h('thead', {}, h('tr', {},
          h('th', { textContent: '#' }),
          h('th', { textContent: '半径 r (cm)' }),
          h('th', { textContent: '高度 y (cm)' }),
          h('th', { textContent: '操作' }),
        )),
      );
      const body = h('tbody');
      profile.forEach((p, i) => {
        const rIn = numberInput(p.r, 0.1, 0, 60);
        const yIn = numberInput(p.y, 0.1, 0, 200);
        rIn.addEventListener('input', () => {
          p.r = Number(rIn.value) || 0;
          drawProfilePreview(preview, profile, Number(heightInput.value) || 20);
        });
        yIn.addEventListener('input', () => {
          p.y = Number(yIn.value) || 0;
          drawProfilePreview(preview, profile, Number(heightInput.value) || 20);
        });
        body.append(
          h('tr', {},
            h('td', { textContent: String(i + 1) }),
            h('td', {}, rIn),
            h('td', {}, yIn),
            h('td', {}, h('button', {
              className: 'danger',
              textContent: '删点',
              onclick: () => {
                if (profile.length <= 2) return toast('至少保留 2 个点', 'error');
                profile.splice(i, 1);
                redraw();
              },
            })),
          ),
        );
      });
      pointTable.append(body);
    };

    card.append(
      h('div', { className: 'row', style: 'align-items:flex-start' },
        h('div', {}, preview, h('p', { className: 'muted', textContent: '蓝线：外壁轮廓（绕中轴旋转）；橙带：口沿/底足薄釉区' })),
        h('div', { style: 'flex:1;min-width:320px' }, pointTable),
      ),
      h('div', { className: 'row', style: 'margin-top:10px' },
        h('button', { textContent: '＋ 末尾加点', onclick: () => {
          const last = profile[profile.length - 1];
          profile.push({ r: last.r, y: last.y + 1 });
          redraw();
        } }),
        h('button', { className: 'primary', textContent: '保存器型', onclick: async () => {
          if (profile[0].r !== 0) {
            return toast('轮廓首点必须在中轴上（r=0，底心）', 'error');
          }
          const saved: VesselShape = {
            ...editing,
            name: nameInput.value.trim() || '未命名器型',
            nominalHeightCm: Number(heightInput.value) || 20,
            source: { kind: 'lathe', profile: profile.map((p) => ({ ...p })), segments: Math.round(Number(segInput.value) || 64) },
          };
          await store.save('shapes', saved);
          toast(`已保存 ${saved.name}`);
          renderShapePage(root);
        } }),
        h('button', { className: 'ghost', textContent: '取消', onclick: () => renderShapePage(root) }),
      ),
    );
    root.append(card);
    redraw();
    card.scrollIntoView({ behavior: 'smooth' });
  }

  // --------------------------------------------------------------------------
  function objImporter(): void {
    const card = h('div', { className: 'card' });
    card.append(h('h3', { textContent: '导入 OBJ' }));
    const nameInput = h('input', { value: 'OBJ 导入器型', style: 'width:220px' });
    const heightInput = numberInput(20, 0.5, 2, 200);
    const fileInput = h('input', { type: 'file', accept: '.obj,text/plain' });
    const textArea = h('textarea', { rows: 10, style: 'width:100%;font-family:monospace', placeholder: '也可直接粘贴 OBJ 文本（v / vt / vn / f）' });
    let fileName = 'pasted.obj';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileName = file.name;
      const reader = new FileReader();
      reader.onload = () => {
        textArea.value = String(reader.result ?? '');
      };
      reader.readAsText(file);
    });
    card.append(
      h('div', { className: 'row' },
        labeledField('名称', nameInput),
        labeledField('标称高度 cm（自动缩放）', heightInput),
        labeledField('OBJ 文件', fileInput),
      ),
      textArea,
      h('div', { className: 'row', style: 'margin-top:10px' },
        h('button', {
          className: 'primary',
          textContent: '导入',
          onclick: async () => {
            const text = textArea.value.trim();
            if (!text) return toast('请先选择文件或粘贴 OBJ 文本', 'error');
            try {
              const mesh = parseObj(text, Number(heightInput.value) || 20);
              if (mesh.indices.length === 0) throw new Error('无有效面');
            } catch (e) {
              return toast(`OBJ 解析失败：${(e as Error).message}`, 'error');
            }
            const saved: VesselShape = {
              id: makeId('shape'),
              name: nameInput.value.trim() || 'OBJ 器型',
              source: { kind: 'obj', text, fileName },
              nominalHeightCm: Number(heightInput.value) || 20,
              createdAt: Date.now(),
            };
            await store.save('shapes', saved);
            toast(`已导入 ${saved.name}（${fileName}）`);
            renderShapePage(root);
          },
        }),
        h('button', { className: 'ghost', textContent: '取消', onclick: () => renderShapePage(root) }),
      ),
    );
    root.append(card);
    card.scrollIntoView({ behavior: 'smooth' });
  }

  function objViewer(shape: VesselShape): void {
    if (shape.source.kind !== 'obj') return;
    let mesh;
    try {
      mesh = parseObj(shape.source.text, shape.nominalHeightCm);
    } catch (e) {
      toast(`解析失败：${(e as Error).message}`, 'error');
      return;
    }
    applyThicknessDistribution(mesh, 'dip');
    const card = h('div', { className: 'card' }, h('h3', { textContent: shape.name }));
    const cv = h('canvas', { width: 520, height: 320, style: 'background:#0c0e13;border-radius:8px' });
    drawMeshSideView(cv, mesh);
    card.append(
      cv,
      h('p', { className: 'muted', textContent: `顶点 ${mesh.positions.length / 3}　三角面 ${mesh.indices.length / 3}　文件 ${shape.source.fileName}　标称高度 ${shape.nominalHeightCm}cm（已缩放）` }),
      h('button', { className: 'ghost', textContent: '返回', onclick: () => renderShapePage(root) }),
    );
    root.append(card);
  }
}

/** 2D 轮廓预览：含口沿/底足薄釉区提示 */
function drawProfilePreview(canvas: HTMLCanvasElement, profile: ProfilePoint[], heightCm: number): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const maxR = Math.max(...profile.map((p) => p.r), 1);
  const pad = 30;
  const scale = Math.min((canvas.width - pad * 2) / (maxR * 2), (canvas.height - pad * 2) / Math.max(heightCm, maxR));
  const cx = canvas.width / 2;
  const toX = (r: number) => cx + r * scale;
  const toY = (y: number) => canvas.height - pad - y * scale;

  // 薄釉区
  ctx.fillStyle = 'rgba(200,100,60,0.12)';
  ctx.fillRect(pad, toY(heightCm), canvas.width - pad * 2, heightCm * 0.12 * scale);
  ctx.fillRect(pad, toY(heightCm * 0.12), canvas.width - pad * 2, heightCm * 0.12 * scale);

  // 中轴
  ctx.strokeStyle = '#444b5e';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(cx, pad);
  ctx.lineTo(cx, canvas.height - pad);
  ctx.stroke();
  ctx.setLineDash([]);

  // 右侧轮廓 + 镜像
  ctx.strokeStyle = '#6ea8c8';
  ctx.lineWidth = 2;
  for (const mirror of [1, -1]) {
    ctx.beginPath();
    profile.forEach((p, i) => {
      const x = cx + mirror * p.r * scale;
      const y = toY(p.y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  // 点
  ctx.fillStyle = '#e6e8ef';
  for (const p of profile) {
    ctx.beginPath();
    ctx.arc(toX(p.r), toY(p.y), 3.5, 0, Math.PI * 2);
    ctx.arc(cx - p.r * scale, toY(p.y), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMeshSideView(canvas: HTMLCanvasElement, mesh: { positions: Float32Array; thicknessFactor: Float32Array; bounds: { maxY: number } }): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const positions = mesh.positions;
  let maxR = 0;
  for (let i = 0; i < positions.length; i += 3) {
    maxR = Math.max(maxR, Math.hypot(positions[i], positions[i + 2]));
  }
  const pad = 24;
  const scale = Math.min((canvas.width - pad * 2) / (maxR * 2), (canvas.height - pad * 2) / mesh.bounds.maxY);
  const cx = canvas.width / 2;
  ctx.fillStyle = '#6ea8c8';
  for (let i = 0; i < positions.length; i += 3) {
    const r = Math.hypot(positions[i], positions[i + 2]);
    const x = cx + r * scale * (positions[i] >= 0 ? 1 : -1);
    const y = canvas.height - pad - positions[i + 1] * scale;
    const t = mesh.thicknessFactor[i / 3];
    ctx.globalAlpha = 0.35 + t * 0.5;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.globalAlpha = 1;
}
