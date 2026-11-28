/** 极简 WGSL 预处理：把 #include './x.wgsl' 替换成文件原文（Vite ?raw 内联） */
const cache = new Map<string, string>();

export function preprocessWgsl(src: string, loader: (name: string) => string, from = ''): string {
  const key = from + '|' + src.length;
  const hit = cache.get(key);
  if (hit) return hit;
  const out = src.replace(/^\s*#include\s+'([^']+)'/gm, (_m, name: string) => {
    const base = from ? from.split('/').slice(0, -1).join('/') + '/' : '';
    return preprocessWgsl(loader(base + name), loader, base + name);
  });
  cache.set(key, out);
  return out;
}
