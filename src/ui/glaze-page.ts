// ============================================================================
// 页面一：釉方库
// - 氧化物质量百分比录入（自动归一化）
// - 实时塞格式换算与经验比值
// - CuO / Fe2O3 等超常用范围预警
// ============================================================================

import { OXIDE_META, chemistryWarnings, normalizeMassPct, toSeger } from '../core/chemistry';
import { makeId } from '../core/db';
import type { ApplicationMethod, GlazeRecipe, OxideId } from '../core/types';
import { OXIDE_IDS } from '../core/types';
import { clear, h, labeledField, numberInput, selectInput, toast } from './dom';
import { store } from './store';

export function renderGlazePage(root: HTMLElement): void {
  clear(root);
  root.append(h('h2', { className: 'page-title', textContent: '釉方库' }));

  const listCard = h('div', { className: 'card' }, h('h3', { textContent: `配方列表（${store.recipes.length}）` }));
  const table = h('table', { className: 'data' });
  table.append(
    h('thead', {}, h('tr', {},
      h('th', { textContent: '名称' }),
      h('th', { textContent: '施釉' }),
      h('th', { textContent: '基础厚度' }),
      h('th', { textContent: 'CuO' }),
      h('th', { textContent: 'Fe₂O₃' }),
      h('th', { textContent: '预警' }),
      h('th', { textContent: '操作' }),
    )),
  );
  const tbody = h('tbody');
  for (const r of store.recipes) {
    const seger = toSeger(r);
    const warns = chemistryWarnings(r);
    tbody.append(
      h('tr', {},
        h('td', { textContent: r.name }),
        h('td', { textContent: applicationLabel(r.application) }),
        h('td', { textContent: `${r.baseThicknessMm} mm` }),
        h('td', { textContent: `${(seger.massPct.CuO ?? 0).toFixed(2)}%` }),
        h('td', { textContent: `${(seger.massPct.Fe2O3 ?? 0).toFixed(2)}%` }),
        h('td', {}, h('span', { className: `tag ${warns.length ? 'warn' : 'info'}`, textContent: warns.length ? `${warns.length} 条` : '正常' })),
        h('td', {},
          h('button', {
            textContent: '编辑',
            onclick: () => editorCard(r),
          }),
          h('button', {
            className: 'danger',
            textContent: '删除',
            onclick: async () => {
              await store.remove('recipes', r.id);
              toast(`已删除釉方 ${r.name}`);
              renderGlazePage(root);
            },
          }),
        ),
      ),
    );
  }
  table.append(tbody);
  listCard.append(table, h('button', {
    className: 'primary',
    textContent: '＋ 新建釉方',
    style: 'margin-top:12px',
    onclick: () => editorCard(null),
  }));
  root.append(listCard);

  function editorCard(existing: GlazeRecipe | null): void {
    const editing: GlazeRecipe = existing
      ? structuredClone(existing)
      : {
          id: makeId('recipe'),
          name: '新釉方',
          note: '',
          oxides: { SiO2: 62, Al2O3: 12, Fe2O3: 1.5, CaO: 14, K2O: 4, Na2O: 1.5, CuO: 0.8, MgO: 2, P2O5: 1, SnO2: 1.2 },
          application: 'dip',
          baseThicknessMm: 0.9,
          secondLayerId: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

    const card = h('div', { className: 'card' });
    card.append(h('h3', { textContent: existing ? `编辑：${existing.name}` : '新建釉方' }));

    const nameInput = h('input', { value: editing.name, style: 'width:220px' });
    const noteInput = h('input', { value: editing.note, style: 'width:360px', placeholder: '备注' });
    const appSelect = selectInput(
      (['dip', 'spray', 'pour'] as ApplicationMethod[]).map((v) => ({ value: v, label: applicationLabel(v) })),
      editing.application,
    );
    const thickInput = numberInput(editing.baseThicknessMm, 0.05, 0.2, 3);
    card.append(
      h('div', { className: 'row' },
        labeledField('名称', nameInput),
        labeledField('备注', noteInput),
        labeledField('施釉方式', appSelect),
        labeledField('基础厚度 mm', thickInput),
      ),
    );

    // 氧化物录入表
    const oxideCard = h('div', { className: 'card seger-table' });
    oxideCard.append(h('h3', { textContent: '氧化物质量百分比（录入后自动归一化到 100%）' }));
    const inputs = new Map<OxideId, HTMLInputElement>();
    const grid = h('div', { className: 'row' });
    for (const id of OXIDE_IDS) {
      const meta = OXIDE_META[id];
      const input = numberInput(editing.oxides[id] ?? 0, 0.01, 0, 100);
      inputs.set(id, input);
      grid.append(
        labeledField(`${id}（${meta.name}）`, input, meta.normalPct ? `常用 ${meta.normalPct[0]}~${meta.normalPct[1]}%` : '不做范围检查'),
      );
    }
    oxideCard.append(grid);

    const segerBox = h('div');
    const warnBox = h('div');
    const refreshAnalysis = () => {
      const oxides: Partial<Record<OxideId, number>> = {};
      for (const [id, el] of inputs) oxides[id] = Number(el.value) || 0;
      const probe: GlazeRecipe = { ...editing, oxides };
      const normalized = normalizeMassPct(oxides);
      const seger = toSeger(probe);
      const warns = chemistryWarnings(probe);
      clear(segerBox);
      segerBox.append(
        h('h3', { textContent: '塞格式（助熔剂归一化 = 1）' }),
        renderSegerTable(seger.normalized, normalized),
        h('p', { className: 'muted', textContent: `硅铝摩尔比 ${formatNum(seger.ratios.silicaAlumina)}　钙/碱金属比 ${formatNum(seger.ratios.calciaAlkali)}　助熔剂摩尔和 ${seger.fluxSum.toFixed(4)}` }),
      );
      clear(warnBox);
      if (warns.length) {
        warnBox.append(
          h('h3', { textContent: '范围提醒' }),
          h('ul', { className: 'warning-list' },
            ...warns.map((w) => h('li', { className: w.level, textContent: w.message })),
          ),
        );
      } else {
        warnBox.append(h('p', { className: 'muted', textContent: '所有指标在常用范围内。' }));
      }
    };
    for (const el of inputs.values()) el.addEventListener('input', refreshAnalysis);
    refreshAnalysis();

    oxideCard.append(segerBox, warnBox);
    card.append(oxideCard);

    card.append(
      h('div', { className: 'row', style: 'margin-top:12px' },
        h('button', {
          className: 'primary',
          textContent: '保存',
          onclick: async () => {
            const oxides: Partial<Record<OxideId, number>> = {};
            for (const [id, el] of inputs) {
              const v = Number(el.value) || 0;
              if (v > 0) oxides[id] = v;
            }
            const saved: GlazeRecipe = {
              ...editing,
              name: nameInput.value.trim() || '未命名釉方',
              note: noteInput.value,
              application: appSelect.value as ApplicationMethod,
              baseThicknessMm: Math.max(0.05, Number(thickInput.value) || 0.9),
              oxides: normalizeMassPct(oxides),
              updatedAt: Date.now(),
            };
            await store.save('recipes', saved);
            toast(`已保存 ${saved.name}`);
            renderGlazePage(root);
          },
        }),
        h('button', {
          className: 'ghost',
          textContent: '取消',
          onclick: () => renderGlazePage(root),
        }),
      ),
    );
    root.append(card);
    card.scrollIntoView({ behavior: 'smooth' });
  }
}

function renderSegerTable(
  normalized: Partial<Record<OxideId, number>>,
  massPct: Partial<Record<OxideId, number>>,
): HTMLElement {
  const table = h('table', { className: 'data' });
  table.append(
    h('thead', {}, h('tr', {},
      h('th', { textContent: '氧化物' }),
      h('th', { textContent: '角色' }),
      h('th', { textContent: '归一化质量 %' }),
      h('th', { textContent: '塞格式摩尔数' }),
    )),
  );
  const body = h('tbody');
  for (const id of OXIDE_IDS) {
    const m = normalized[id];
    if (m === undefined) continue;
    body.append(
      h('tr', {},
        h('td', { textContent: id }),
        h('td', { textContent: groupLabel(OXIDE_META[id].group) }),
        h('td', { textContent: (massPct[id] ?? 0).toFixed(3) }),
        h('td', { textContent: m.toFixed(4) }),
      ),
    );
  }
  table.append(body);
  return table;
}

function applicationLabel(v: ApplicationMethod): string {
  return v === 'dip' ? '蘸釉' : v === 'spray' ? '喷釉' : '浇釉';
}

function groupLabel(g: string): string {
  return g === 'flux' ? '助熔剂' : g === 'amphoteric' ? '两性' : '酸性（骨架）';
}

function formatNum(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '∞';
}
