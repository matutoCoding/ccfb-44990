// ============================================================================
// 极简 DOM 构建工具（hyperscript）+ 共享状态
// ============================================================================

export type ElChild = Node | string | null | undefined | false;

type ElProps<K extends keyof HTMLElementTagNameMap> = Omit<
  Partial<HTMLElementTagNameMap[K]>,
  'style' | 'dataset'
> & {
  style?: string | Partial<CSSStyleDeclaration>;
  dataset?: Record<string, string>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElProps<K>,
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined) continue;
    if (k === 'dataset') {
      Object.assign(el.dataset, v);
    } else if (k === 'style' && typeof v === 'string') {
      el.setAttribute('style', v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else {
      (el as unknown as Record<string, unknown>)[k] = v;
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function labeledField(
  label: string,
  input: HTMLElement,
  hint?: string,
): HTMLDivElement {
  return h('div', { className: 'field' }, h('label', { textContent: label }), input, hint ? h('small', { textContent: hint }) : undefined);
}

export function numberInput(value: number, step = 0.1, min?: number, max?: number): HTMLInputElement {
  const el = h('input', { type: 'number', value: String(value), step: String(step) });
  if (min !== undefined) el.min = String(min);
  if (max !== undefined) el.max = String(max);
  return el;
}

export function selectInput(options: Array<{ value: string; label: string }>, value: string): HTMLSelectElement {
  const el = h('select');
  for (const o of options) {
    el.append(h('option', { value: o.value, textContent: o.label, selected: o.value === value }));
  }
  return el;
}

export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const node = h('div', { className: `toast toast-${kind}`, textContent: message });
  document.body.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 300);
  }, 2600);
}
