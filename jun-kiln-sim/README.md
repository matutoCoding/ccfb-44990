# 钧瓷窑变釉色推演系统

浏览器内的钧瓷窑变工艺推演：TypeScript + WebGPU（WGSL compute/render）+ IndexedDB。
同一套釉方/窑位/曲线参数，同种子两次推演结果逐字节一致；WebGPU 不可用时自动降级 CPU 渲染。

## 启动

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # 类型检查 + 生产构建
npm run preview    # 预览构建产物
```

WebGPU 要求 Chrome/Edge 113+（Windows 上建议 121+）。不支持时左侧状态栏会提示，预览自动走 Canvas2D 兜底。

## 六个页面

| 页面 | 功能 |
| --- | --- |
| 釉方库 | 14 种氧化物 wt% 录入、塞格式（实验式）自动归一换算、铜/铁/钴/锰超常用范围告警、多层釉（内层釉）配置 |
| 器型 | 轮廓母线 Catmull-Rom 插值旋转生成、控制点拖拽编辑、OBJ 导入（多边形三角扇化、法线重算）、釉厚分布剖面（口沿/底足薄圈） |
| 装窑 | 12 窑位俯视温度场热图、每窑位温度/气氛偏差编辑、实际峰温与还原指数标注 |
| 烧成曲线 | 分段温度-时间编辑、气氛 -1（强还原）~1（强氧化）、还原窗口阴影标注、还原指数积分 |
| 窑变预览 | WGSL compute 逐顶点推演 + GGX 釉面高光/SSS 渲染、确定性自检、釉厚翻倍走向验证、FPS 显示 |
| 对比与报告 | 双方案并排（不同配方/窑位/种子）、差异表、PNG 截图 + HTML 报告导出 |

## 窑变模型（WGSL 与 CPU 镜像同式）

`src/shaders/sim.wgsl` 与 `src/core/simCpu.ts` 是同一套公式的两份实现：

- **釉厚**：基础厚 × 施釉方式系数 × 高度分布（口沿、底足高斯薄圈）
- **温度**：曲线峰温 + 窑位偏差 + 确定性 value-noise 顶点扰动；铜红有 1240~1285℃ 温度窗口，过温烧枯
- **还原**：曲线还原段（>950℃）气氛时间积分 × 窑位气氛偏差 × 釉厚渗透系数
- **铜红/天青**：CuO/Fe₂O₃ 塞格式摩尔 × 还原 × 温度窗口 × 厚度，斑块用 fbm 流纹调制；高还原铜红向玫瑰紫偏移，氧化焰铁走琥珀色
- **乳浊**：SnO₂/TiO₂/P₂O₅ 分相
- **蚯蚓走泥纹**：厚度+温度门控下的 fbm 条带；**开片**：cellular（Voronoi 边）裂纹，密度随硅含量与釉厚；**气泡**：稀疏格点凸点
- **流淌**：高温低黏度下沿 -y 迁移，下部承接、口沿流失、底足刮釉
- **渲染**：底色（推演色）与釉面 GGX 高光分离，背光 SSS 回渗、菲涅尔边缘反射、内层釉 Beer-Lambert 透射

## 确定性保证

- 随机全部来自 `mulberry32/哈希 value-noise`（`src/core/random.ts` 与 `common.wgsl` 同式），种子由参数派生，无 `Date.now/Math.random/时间戳` 进入推演
- 预览页「确定性自检」对 8000+ 顶点 × 13 字段做两次推演零偏差校验
- 「釉厚翻倍验证」检查流淌堆积、铜红、开片的单调合理性

## 测试

```bash
npx esbuild test/core.test.ts --bundle --platform=node --format=esm --outfile=test/run.mjs && node test/run.mjs
```

覆盖：塞格式归一、超限告警、推演零偏差、换种子有效、釉厚翻倍走向、还原/氧化铜红差异、窑位温差、OBJ 解析。

## 数据

全部存 IndexedDB（库 `jun-kiln-sim`）：`recipes / vessels / curves / slots / simRuns / reports / meta`。
首次启动写入 12 个测试釉方（宋钧天青、玫瑰紫、海棠红、葡萄紫、月白乳浊、雨过天青、朱砂红、胭脂红、窑变花釉、豆青、炉钧、乌金墨釉）、梅瓶/敞口碗/鼓钉洗三个器型、12 窑位、3 条烧成曲线。

## 目录

```
src/
  core/      类型、化学/塞格式、确定性随机、几何、窑炉模型、CPU 镜像推演、IndexedDB、种子数据
  shaders/   common.wgsl（噪声库） sim.wgsl（compute） render.wgsl（渲染）
  webgpu/    device、管线、轨道相机、mat4
  pages/     六个页面
  ui/        DOM 工具、预览封装（GPU + CPU 兜底）
```
