/** 极简 DOM 构造工具，免 JSX */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | null | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(el: HTMLElement) {
  el.replaceChildren();
}

export function numberInput(value: number, step: number, onChange: (v: number) => void, min?: number, max?: number) {
  const input = h('input', {
    type: 'number', step, value: round(value),
    ...(min != null ? { min } : {}), ...(max != null ? { max } : {}),
    oninput: () => {
      const v = parseFloat((input as HTMLInputElement).value);
      if (!Number.isNaN(v)) onChange(v);
    },
  }) as HTMLInputElement;
  return input;
}

export function select<T extends string>(
  value: T,
  options: { value: T; label: string }[],
  onChange: (v: T) => void,
) {
  const sel = h('select', {
    onchange: () => onChange((sel as HTMLSelectElement).value as T),
  }) as HTMLSelectElement;
  for (const o of options) {
    sel.append(h('option', { value: o.value, ...(o.value === value ? { selected: true } : {}) }, o.label));
  }
  return sel;
}

export function round(v: number, digits = 3): number {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

export function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

/** 线性 rgb(0..1) 转 css 字符串（输入按线性、显示做 gamma） */
export function linearToCss(rgb: [number, number, number], alpha = 1): string {
  const g = (x: number) => Math.round(Math.min(1, Math.max(0, x)) ** (1 / 2.2) * 255);
  return `rgba(${g(rgb[0])},${g(rgb[1])},${g(rgb[2])},${alpha})`;
}

export function download(filename: string, content: string, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
