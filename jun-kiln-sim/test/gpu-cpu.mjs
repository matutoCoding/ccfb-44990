/**
 * GPU/CPU 同构校验：
 * 在浏览器内跑一次 WebGPU compute，回读存储缓冲，与 CPU 镜像逐顶点对比。
 * 用最小设备（模拟梅瓶少量顶点）直接构造，不依赖页面渲染。
 */
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const exe = ['C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe']
  .find((p) => existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });

const result = await page.evaluate(async () => {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();

  // 取页面已加载的模块（通过动态 import 同源 vite 资源）
  const [chem, geo, kiln, cpuMod, seedMod] = await Promise.all([
    import('/src/core/chemistry.ts'),
    import('/src/core/geometry.ts'),
    import('/src/core/kiln.ts'),
    import('/src/core/simCpu.ts'),
    import('/src/core/seed.ts'),
  ]);

  const recipes = seedMod.seedRecipes();
  const vessels = seedMod.seedVessels();
  const slots = seedMod.seedSlots();
  const curves = seedMod.seedCurves();
  const recipe = recipes.find((r) => r.name === '玫瑰紫');
  const vessel = vessels[0];
  const slot = slots[5];
  const curve = curves[0];
  const seed = 345288223;

  const mesh = geo.buildLathe(vessel.profile, vessel.radialSegments, vessel.height);

  // ---- CPU 参考 ----
  const cpuVerts = cpuMod.runCpuSim({
    mesh, recipe, underRecipe: null, curve, slot,
    seed, thicknessScale: 1, reductionScale: 1,
  });

  // ---- GPU compute（手动组装，复用页面 shader 源码）----
  const commonSrc = await (await fetch('/src/shaders/common.wgsl')).text();
  let simSrc = await (await fetch('/src/shaders/sim.wgsl')).text();
  simSrc = simSrc.replace(/^\s*#include\s+'[^']+'/m, commonSrc);

  // 交织 VIn
  const vin = new Float32Array(mesh.vertexCount * 12);
  for (let i = 0; i < mesh.vertexCount; i++) {
    vin.set(mesh.positions.subarray(i * 3, i * 3 + 3), i * 12);
    vin.set(mesh.normals.subarray(i * 3, i * 3 + 3), i * 12 + 4);
    vin.set(mesh.uvs.subarray(i * 2, i * 2 + 2), i * 12 + 8);
    vin[i * 12 + 10] = mesh.heightNorm[i];
  }
  const VOUT = 64;
  const voutSize = mesh.vertexCount * VOUT;

  const seger = (await import('/src/core/seger.ts')).computeSegerFormula(recipe);
  const uData = new Float32Array(16);
  const u32 = new Uint32Array(uData.buffer);
  u32[0] = seed >>> 0;
  u32[1] = ({ dip: 0, spray: 1, brush: 2, pour: 3 })[recipe.application];
  const peak = kiln.localPeakTemp(curve, slot, (await import('/src/core/random.ts')).mixSeed(seed, 991));
  const reduction = kiln.localReduction(curve, slot, 1);
  uData.set([
    1, recipe.baseThicknessMm,
    peak, reduction,
    seger.flux.CuO ?? 0, seger.flux.Fe2O3 ?? 0,
    seger.acid.SiO2 ?? 0, seger.acid.P2O5 ?? 0,
    seger.acid.SnO2 ?? 0, seger.acid.TiO2 ?? 0,
    0, 0, 0.9, 0,
  ], 2);

  const uBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const inBuf = device.createBuffer({ size: vin.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const outBuf = device.createBuffer({ size: voutSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const readBuf = device.createBuffer({ size: voutSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(uBuf, 0, uData);
  device.queue.writeBuffer(inBuf, 0, vin);

  const bgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
    ],
  });
  const module = device.createShaderModule({ code: simSrc });
  const info = await module.getCompilationInfo();
  const compileMsgs = info.messages.filter((m) => m.type === 'error').map((m) => m.message);
  if (compileMsgs.length) return { compileMsgs };

  const pipe = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    compute: { module, entryPoint: 'main' },
  });
  const bg = device.createBindGroup({ layout: bgl, entries: [
    { binding: 0, resource: { buffer: uBuf } },
    { binding: 1, resource: { buffer: inBuf } },
    { binding: 2, resource: { buffer: outBuf } },
  ]});
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipe);
  pass.setBindGroup(0, bg);
  pass.dispatchWorkgroups(Math.ceil(mesh.vertexCount / 128));
  pass.end();
  enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, voutSize);
  device.queue.submit([enc.finish()]);
  await readBuf.mapAsync(GPUMapMode.READ);
  const gpu = new Float32Array(readBuf.getMappedRange().slice(0));
  readBuf.unmap();

  // VOut 字段偏移（f32 单位）：thickness0, temp, reduction, copperRed, celadon, opal,
  // earthworm, crackle, bubble, flowed, flowX, flowY, color(3), pad
  const fields = ['thickness', 'localPeakTemp', 'reduction', 'copperRed', 'celadon',
    'opalescence', 'earthworm', 'crackle', 'bubble', 'flowedThickness', 'flowX', 'flowY'];
  const worst = {};
  let totalComp = 0, overTol = 0;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const base = i * 16;
    fields.forEach((f, k) => {
      const d = Math.abs(gpu[base + k] - cpuVerts[i][f]);
      worst[f] = Math.max(worst[f] ?? 0, d);
      totalComp++;
      if (d > 1e-4) overTol++;
    });
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(gpu[base + 12 + c] - cpuVerts[i][['colorR', 'colorG', 'colorB'][c]]);
      worst['color' + c] = Math.max(worst['color' + c] ?? 0, d);
      totalComp++;
      if (d > 1e-4) overTol++;
    }
  }
  return { vertexCount: mesh.vertexCount, totalComp, overTol, worst };
});

console.log(JSON.stringify(result, null, 2));
console.log('页面错误：', errs.length ? errs : '无');
await browser.close();
