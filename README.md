# 钧瓷窑变釉色推演系统

浏览器内的钧瓷窑变釉色推演工具：TypeScript + WebGPU（WGSL），配方与窑次持久化在 IndexedDB。

## 启动

```bash
npm install
npm run dev        # 开发服务器
npm test           # 单元测试（vitest，32 项）
npm run build      # 类型检查 + 生产构建
```

需要支持 WebGPU 的浏览器（Chrome/Edge 113+）。首次启动自动写入种子数据：12 个釉方、梅瓶/碗/洗三个器型、6 个窑位、一条标准还原烧曲线。

## 六个页面

| 路由 | 功能 |
|---|---|
| `#/glaze` 釉方库 | 氧化物质量%录入（自动归一化）、塞格式实时换算、CuO/Fe₂O₃ 等超常用范围预警 |
| `#/shape` 器型 | 轮廓线编辑器旋转成器、OBJ 导入（v/vt/vn/负索引）、口沿底足薄釉分布 |
| `#/kiln` 装窑 | 6 窑位平面布置、温气氛偏差编辑、24×24 窑内温度场切片 |
| `#/curve` 烧成曲线 | 分段编辑温度/时长/气氛/还原浓度、还原窗口高亮、积分统计 |
| `#/preview` 窑变预览 | 确定性釉场烘焙 + WebGPU 实时渲染、厚度倍率验证、逐字节复现校验、截图 |
| `#/compare` 对比报告 | 双配方/双窑位并排、同步视角、HTML+JSON 报告导出 |

## 架构

```
src/
  core/            纯函数领域层（无 DOM、无 WebGPU，可独立单测）
    types.ts       数据模型
    rng.ts         种子化 PRNG（mulberry32）+ 整数格点哈希噪声
    chemistry.ts   塞格式、范围预警、铜红/天青呈色吸收模型
    geometry.ts    轮廓旋转、OBJ 解析、施釉厚度分布
    kiln.ts        窑位温度场、烧成曲线积分
    simulation.ts  釉场烘焙（厚度/呈色/流淌/蚯蚓纹/开片/气泡/乳浊）
    color.ts       Beer–Lambert、sRGB、热力色带
    seed.ts        12 釉方 + 3 器型种子数据
    db.ts          IndexedDB Promise 封装
  render/
    glaze.wgsl     釉面着色器：多层吸收 + 次表面散射 + 清漆高光
    post.wgsl      ACES 色调映射 + sRGB
    renderer.ts    WebGPU 管线、轨道相机、HDR 读回截图
    report.ts      对比报告 HTML/JSON
  ui/              六个页面 + 状态 store
```

## 三项关键指标的实现保证

**1. 同参数两次推演逐字节一致。** 仿真不使用 `Math.random`/`Date.now`，所有随机来自
`(channelSeed, ix, iy)` 整数格点哈希（见 `simulation.ts` 的 `latticeRand`），与遍历顺序无关；
气泡等少量序列随机用固定种子的 mulberry32。时间戳只在结果对象返回后由调用方打。
测试 `simulation.test.ts` 逐元素比对两次全部 8 个釉场通道。

**2. 釉厚翻倍颜色走向合理。** 呈色建模为 Beer–Lambert 吸收：`T = exp(-absorption × d)`，
厚度翻倍时 `T(2d) = T(d)²`，厚处铜红/天青单调加深、亮度单调下降，薄口沿仍透胎色（脱口）。
CPU 只烘焙"发育度"标量场，真正的厚度积分在 WGSL 逐像素完成。实测 0.5×/1×/2× 三档：
平均釉厚 0.62/1.25/2.49mm，铜红均值 0.229/0.276/0.317，中心亮度 1.31/0.86/0.81。

**3. 1080p 旋转帧率。** 仿真在 CPU 一次性烘焙成数据纹理，渲染器每帧只做一次网格绘制
+ 一次全屏后处理，无逐像素仿真开销。SwiftShader 软件渲染（无独立显卡的最差情况）
1920×1080 中位帧耗时约 3.7ms（>200 FPS）；真实 GPU 余量更大，45 FPS 目标有充足保障。
画布左上角有实时 FPS 徽章，低于 45 标红。

## 验证记录

- `tsc --noEmit`：0 错误
- `vitest run`：32/32 通过（塞格式、预警、曲线积分、确定性、厚度走向、几何、OBJ）
- 浏览器 CDP 实测：WebGPU adapter/device 创建成功，两个 WGSL 着色器编译 0 错误，
  无 validation error；不同釉方/窑位产出可区分釉色
