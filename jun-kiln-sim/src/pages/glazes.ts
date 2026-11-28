import { h, clear, numberInput, select, round, linearToCss } from '../ui/dom';
import { store } from '../core/store';
import { OXIDES, OXIDE_ORDER, COLORANT_RANGE } from '../core/chemistry';
import { computeSegerFormula, checkChemistry, formatSegerTable } from '../core/seger';
import type { GlazeRecipe, OxideId, GlazeApplication } from '../core/types';
import { uid } from '../core/random';
import { runCpuSim, summarize } from '../core/simCpu';
import { resolveSim } from '../core/resolve';
import { buildLathe } from '../core/geometry';

const APP_LABEL: Record<GlazeApplication, string> = {
  dip: '浸釉', spray: '喷釉', brush: '刷釉', pour: '浇釉',
};

export async function renderGlazes(): Promise<HTMLElement> {
  const s = store.get();
  const root = h('div', {});
  root.append(
    h('div', { class: 'page-head' },
      h('h1', { class: 'page-title' }, '釉方库'),
      h('p', { class: 'page-desc' }, '按氧化物质量百分比录入，自动换算塞格式（实验式）；铜、铁等着色剂超出钧釉常用范围会给出提醒。')),
  );

  const body = h('div', { class: 'grid grid-side' });
  const left = h('div', { class: 'card' });
  const right = h('div', {});
  body.append(left, right);

  let selectedId = s.recipes[0]?.id;

  function paintList() {
    clear(left);
    left.append(
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px' },
        h('strong', {}, `釉方（${s.recipes.length}）`),
        h('button', { class: 'small primary', onclick: () => openEditor(null) }, '＋ 新建')),
    );
    for (const r of s.recipes) {
      const f = computeSegerFormula(r);
      left.append(h('div', {
        class: `list-row ${r.id === selectedId ? 'sel' : ''}`,
        onclick: () => { selectedId = r.id; paintAll(); },
      },
        h('div', {},
          h('div', { class: 'name' }, r.name),
          h('div', { class: 'sub' },
            `CuO ${r.oxides.CuO?.toFixed(2) ?? '0'}% · Fe₂O₃ ${r.oxides.Fe2O3?.toFixed(2) ?? '0'}% · ${APP_LABEL[r.application]} · ${r.baseThicknessMm}mm`)),
        h('span', { class: `tag ${f.cuoWtPct > (COLORANT_RANGE.CuO.max) ? 'warn' : 'ok'}` },
          `Cu ${f.cuoWtPct.toFixed(2)}%`),
      ));
    }
  }

  function paintDetail() {
    clear(right);
    const r = s.recipes.find((x) => x.id === selectedId);
    if (!r) { right.append(h('div', { class: 'card faint' }, '左侧选择或新建一个釉方')); return; }
    const f = computeSegerFormula(r);
    const warns = checkChemistry(r);

    // 均值色预览：拿当前默认器型/窑位/曲线跑一次 CPU 推演
    const params = { ...s.params, recipeId: r.id };
    const resolved = resolveSim(params);
    let avgColor: [number, number, number] = [0.7, 0.72, 0.75];
    if (resolved) {
      const mesh = buildLathe(resolved.vessel.profile!, resolved.vessel.radialSegments, resolved.vessel.height);
      const verts = runCpuSim({
        mesh, recipe: r, underRecipe: resolved.underRecipe ?? null, curve: resolved.curve,
        slot: resolved.slot, seed: params.seed, thicknessScale: 1, reductionScale: 1,
      });
      avgColor = summarize(verts, resolved.curve).avgColor;
    }

    right.append(
      h('div', { class: 'card' },
        h('div', { style: 'display:flex;gap:16px;align-items:flex-start' },
          h('div', { class: 'swatch', style: `width:64px;height:64px;background:${linearToCss(avgColor)}` }),
          h('div', { style: 'flex:1' },
            h('div', { style: 'display:flex;justify-content:space-between;align-items:center' },
              h('strong', { style: 'font-size:16px' }, r.name),
              h('div', { style: 'display:flex;gap:8px' },
                h('button', { class: 'small', onclick: () => openEditor(r) }, '编辑'),
                h('button', {
                  class: 'small danger',
                  onclick: async () => { if (confirm(`删除釉方「${r.name}」？`)) { await store.deleteRecipe(r.id); selectedId = s.recipes[0]?.id; paintAll(); } },
                }, '删除'),
              )),
            h('div', { class: 'muted', style: 'margin-top:4px' }, r.comment || '（无备注）'),
            h('div', { style: 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' },
              h('span', { class: 'tag' }, APP_LABEL[r.application]),
              h('span', { class: 'tag' }, `基础釉厚 ${r.baseThicknessMm} mm`),
              h('span', { class: 'tag' }, `输入合计 ${round(f.totalInputPct, 2)}%`),
              r.underLayer ? h('span', { class: 'tag info' }, `内层：${store.findRecipe(r.underLayer.recipeId)?.name ?? '?'} ${r.underLayer.thicknessMm}mm`) : null,
            ))),
        h('div', { class: 'warn-list' },
          ...(warns.length
            ? warns.map((w) => h('div', { class: `warn-item ${w.level}` }, w.message))
            : [h('div', { class: 'warn-item info' }, '✓ 各氧化物均在钧釉常用范围内')])),
      ),
    );

    // 氧化物 wt% 表 + 塞格式
    const tables = h('div', { class: 'grid grid-2', style: 'margin-top:16px' });
    const wtCard = h('div', { class: 'card' },
      h('h3', { class: 'section-title' }, '氧化物质量配比（wt%）'));
    const wtRows = OXIDE_ORDER.filter((id) => (r.oxides[id] ?? 0) > 0);
    const maxWt = Math.max(...wtRows.map((id) => r.oxides[id] ?? 0), 1);
    const wtTable = h('table', {}, h('tbody', {},
      ...wtRows.map((id) => {
        const v = r.oxides[id] ?? 0;
        const range = COLORANT_RANGE[id];
        const over = range && (v > range.max);
        return h('tr', {},
          h('td', { style: 'width:120px' }, `${OXIDES[id].name} `, h('span', { class: 'faint' }, id)),
          h('td', { class: 'num', style: 'width:70px' }, v.toFixed(2)),
          h('td', {}, h('div', { class: 'bar' },
            h('i', { style: `width:${(v / maxWt) * 100}%;background:${over ? 'var(--red)' : 'var(--accent-2)'}` }))),
        );
      })));
    wtCard.append(wtTable);

    const segerCard = h('div', { class: 'card' },
      h('h3', { class: 'section-title' }, '塞格式（熔剂和归一为 1）'),
      h('div', { class: 'faint', style: 'margin-bottom:8px' },
        `硅铝摩尔比 ${f.silicaAluminaRatio.toFixed(2)} · 归一系数 ${f.unityFactor.toFixed(4)}`),
      h('table', {}, ...formatSegerTable(f).flatMap((g) => [
        h('tr', {}, h('th', { colspan: '3' }, g.group)),
        ...g.rows.map(([id, v]) => h('tr', {},
          h('td', {}, id), h('td', { class: 'num' }, v.toFixed(4)),
          h('td', { class: 'faint' }, OXIDES[id].name))),
      ])));
    tables.append(wtCard, segerCard);
    right.append(tables);
  }

  function paintAll() { paintList(); paintDetail(); }
  paintAll();
  root.append(body);

  // ---------- 编辑弹窗 ----------
  function openEditor(origin: GlazeRecipe | null) {
    const draft: GlazeRecipe = origin
      ? structuredClone(origin)
      : {
          id: uid('rz'), name: '新釉方', comment: '',
          oxides: { SiO2: 70, Al2O3: 11, CaO: 9.5, K2O: 3, Na2O: 1.5, Fe2O3: 1.5, CuO: 0.3, MgO: 1.8 },
          application: 'dip', baseThicknessMm: 0.9, underLayer: null,
          createdAt: Date.now(), updatedAt: Date.now(),
        };

    const mask = h('div', { class: 'modal-mask', onclick: (e) => { if (e.target === mask) mask.remove(); } });
    const modal = h('div', { class: 'modal' });
    mask.append(modal);

    const nameInput = h('input', { value: draft.name, oninput: () => { draft.name = (nameInput as HTMLInputElement).value; } }) as HTMLInputElement;
    const commentInput = h('textarea', { rows: 2, oninput: () => { draft.comment = (commentInput as HTMLTextAreaElement).value; } }) as HTMLTextAreaElement;
    commentInput.value = draft.comment;

    const oxideBox = h('div', { class: 'oxide-grid' });
    function paintOxides() {
      clear(oxideBox);
      for (const id of OXIDE_ORDER) {
        const val = draft.oxides[id] ?? 0;
        const range = COLORANT_RANGE[id];
        const input = numberInput(val, 0.01, (v) => {
          draft.oxides[id] = v;
          refreshLive();
        }, 0, 100) as HTMLInputElement;
        const label = h('label', {},
          h('span', { title: OXIDES[id].name, style: range && val > range.max ? 'color:var(--red)' : '' }, id),
          input);
        oxideBox.append(label);
      }
    }

    const appSel = select(draft.application,
      (Object.keys(APP_LABEL) as GlazeApplication[]).map((v) => ({ value: v, label: APP_LABEL[v] })),
      (v) => { draft.application = v; });
    const thickInput = numberInput(draft.baseThicknessMm, 0.05, (v) => { draft.baseThicknessMm = v; }, 0.1, 2.5);

    const underSel = h('select', { onchange: () => {
      const id = (underSel as HTMLSelectElement).value;
      draft.underLayer = id ? { recipeId: id, thicknessMm: draft.underLayer?.thicknessMm ?? 0.4 } : null;
    } }) as HTMLSelectElement;
    underSel.append(h('option', { value: '' }, '（无内层釉）'));
    for (const r of s.recipes) if (r.id !== draft.id) {
      underSel.append(h('option', { value: r.id, ...(draft.underLayer?.recipeId === r.id ? { selected: true } : {}) }, r.name));
    }

    const live = h('div', {});
    function refreshLive() {
      clear(live);
      const f = computeSegerFormula(draft);
      const warns = checkChemistry(draft);
      live.append(
        h('div', { class: 'faint', style: 'margin:6px 0' },
          `合计 ${round(f.totalInputPct, 2)}% · 硅铝比 ${f.silicaAluminaRatio.toFixed(2)} · CuO ${f.cuoWtPct.toFixed(2)}% · Fe₂O₃ ${f.fe2o3WtPct.toFixed(2)}%`),
        h('div', { class: 'warn-list' }, ...warns.map((w) => h('div', { class: `warn-item ${w.level}` }, w.message))),
      );
    }

    modal.append(
      h('h3', {}, origin ? `编辑釉方：${origin.name}` : '新建釉方'),
      h('label', { class: 'field' }, h('span', {}, '名称'), nameInput),
      h('label', { class: 'field' }, h('span', {}, '备注'), commentInput),
      h('div', { class: 'grid grid-2' },
        h('label', { class: 'field' }, h('span', {}, '施釉方式'), appSel),
        h('label', { class: 'field' }, h('span', {}, '基础釉厚 mm'), thickInput),
        h('label', { class: 'field', style: 'grid-column:1/-1' }, h('span', {}, '内层釉（多层釉）'), underSel),
      ),
      h('div', { class: 'section-title', style: 'margin-top:6px' }, '氧化物配比 wt%（SiO₂ 可手动调整，不强制凑 100%）'),
      oxideBox,
      live,
      h('div', { class: 'row-actions' },
        h('button', { onclick: () => mask.remove() }, '取消'),
        h('button', {
          class: 'primary',
          onclick: async () => {
            if (!draft.name.trim()) { alert('请填写名称'); return; }
            // 清掉 0 值保持干净
            for (const id of Object.keys(draft.oxides) as OxideId[]) {
              if (!(draft.oxides[id]! > 0)) delete draft.oxides[id];
            }
            await store.saveRecipe(draft);
            selectedId = draft.id;
            mask.remove();
            paintAll();
          },
        }, '保存')),
    );
    paintOxides();
    refreshLive();
    document.body.append(mask);
  }

  return root;
}
