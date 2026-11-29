// ============================================================================
// 对比报告：把两侧仿真参数、统计与截图打包成可下载的 HTML / JSON
// ============================================================================

import type { SimulationResult } from '../core/types';
import type { GlazeRecipe, KilnPosition, FiringCurve, VesselShape } from '../core/types';

export interface ReportSide {
  label: string;
  result: SimulationResult;
  recipe: GlazeRecipe;
  shape: VesselShape;
  position: KilnPosition;
  curve: FiringCurve;
  screenshot: string; // PNG dataURL
}

export interface ReportPayload {
  title: string;
  left: ReportSide;
  right: ReportSide;
  createdAt: number;
}

function sideSection(s: ReportSide): string {
  const { result } = s;
  const rows: Array<[string, string]> = [
    ['釉方', s.recipe.name],
    ['器型', s.shape.name],
    ['窑位', s.position.name],
    ['烧成曲线', s.curve.name],
    ['厚度倍率', String(result.config.thicknessMul)],
    ['随机种子', String(result.config.seed)],
    ['峰值温度', `${result.stats.peakTempC.toFixed(0)} ℃`],
    ['还原剂量', result.stats.reductionDose.toFixed(2)],
    ['高温保温', `${result.stats.soakMin} min`],
    ['平均升温', `${result.stats.avgRampRate.toFixed(2)} ℃/min`],
  ];
  const fieldMeans = meanChannels(result);
  rows.push(
    ['铜红发育均值', fieldMeans.copperRed.toFixed(3)],
    ['天青发育均值', fieldMeans.skyCyan.toFixed(3)],
    ['乳浊均值', fieldMeans.opacity.toFixed(3)],
    ['平均釉厚', `${fieldMeans.thickness.toFixed(3)} mm`],
  );
  return `
    <section class="side">
      <h2>${escapeHtml(s.label)}</h2>
      <img src="${s.screenshot}" alt="${escapeHtml(s.label)}" />
      <table>${rows
        .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
        .join('')}</table>
    </section>`;
}

export function buildReportHtml(payload: ReportPayload): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(payload.title)}</title>
<style>
  body { font-family: "Microsoft YaHei", system-ui, sans-serif; margin: 32px; color: #222; }
  h1 { font-size: 22px; }
  .meta { color: #666; font-size: 13px; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
  section.side { border: 1px solid #ddd; border-radius: 8px; padding: 16px; }
  img { width: 100%; border-radius: 6px; background: #111; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #eee; }
  th { width: 42%; color: #555; font-weight: normal; }
</style>
</head>
<body>
  <h1>${escapeHtml(payload.title)}</h1>
  <div class="meta">生成时间：${new Date(payload.createdAt).toLocaleString('zh-CN')}</div>
  <div class="grid">${sideSection(payload.left)}${sideSection(payload.right)}</div>
</body>
</html>`;
}

export function buildReportJson(payload: ReportPayload): string {
  const strip = (s: ReportSide) => ({
    label: s.label,
    config: s.result.config,
    stats: s.result.stats,
    absorption: {
      body: s.result.bodyAbsorption,
      red: s.result.redAbsorption,
      cyan: s.result.cyanAbsorption,
    },
    means: meanChannels(s.result),
  });
  return JSON.stringify(
    {
      title: payload.title,
      createdAt: payload.createdAt,
      left: strip(payload.left),
      right: strip(payload.right),
    },
    null,
    2,
  );
}

export function meanChannels(result: SimulationResult): {
  thickness: number;
  copperRed: number;
  skyCyan: number;
  opacity: number;
} {
  const f = result.field;
  let t = 0;
  let r = 0;
  let c = 0;
  let o = 0;
  for (let i = 0; i < f.thickness.length; i++) {
    t += f.thickness[i];
    r += f.copperRed[i];
    c += f.skyCyan[i];
    o += f.opacity[i];
  }
  const n = f.thickness.length;
  // 厚度场 0..1 存储值 × 2mm 标定还原毫米
  return {
    thickness: (t / n) * 2,
    copperRed: r / n,
    skyCyan: c / n,
    opacity: o / n,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 浏览器端触发下载 */
export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
