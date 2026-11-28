/**
 * WebGPU 引擎：单例 device，负责
 * - 顶点/interleave 缓冲、sim 存储缓冲
 * - 窑变 compute pipeline（确定性推演）
 * - 渲染 pipeline（多层釉 SSS + 釉面高光）
 * - 轨道相机与帧循环、FPS 统计、截图
 */
import simWgsl from '../shaders/sim.wgsl?raw';
import renderWgsl from '../shaders/render.wgsl?raw';
import commonWgsl from '../shaders/common.wgsl?raw';
import { preprocessWgsl } from './wgsl';
import { mat4LookAt, mat4Multiply, mat4Perspective, mat4Identity, type Mat4, type Vec3 } from './math';
import type { MeshData } from '../core/geometry';

const VIN_STRIDE = 48; // 与 WGSL VIn 对齐：pos4 + nrm4 + uv2 + h + pad
const VOUT_STRIDE = 64;

export interface SimUniformData {
  seed: number;       // u32 种子
  application: number; // u32: 0 dip 1 spray 2 brush 3 pour
  thicknessScale: number;
  baseThickness: number;
  peakTemp: number;
  reduction: number;
  cuo: number;
  fe2o3: number;
  sio2: number;
  p2o5: number;
  sno2: number;
  tio2: number;
  hasUnder: number;
  underMix: number;
  flowStrength: number;
}

export interface CameraUniformData {
  viewProj: Mat4;
  eyePos: Vec3;
  lightDir: Vec3;
  lightColor: Vec3;
  ambient: Vec3;
  exposure: number;
  underMix: number;
  underColor: Vec3;
}

let deviceSingleton: GPUDevice | null = null;
let adapterSingleton: GPUAdapter | null = null;

export async function getGpuDevice(): Promise<{ device: GPUDevice; adapter: GPUAdapter }> {
  if (deviceSingleton && adapterSingleton) return { device: deviceSingleton, adapter: adapterSingleton };
  if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('未找到可用 GPU 适配器');
  const device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', (e) => {
    const err = (e as GPUUncapturedErrorEvent).error;
    console.error('[WebGPU]', err.constructor.name, err.message);
  });
  deviceSingleton = device;
  adapterSingleton = adapter;
  return { device, adapter };
}

export function isWebGpuAvailable(): boolean {
  return !!navigator.gpu;
}

function interleave(mesh: MeshData): Float32Array {
  const buf = new Float32Array(mesh.vertexCount * 12);
  for (let i = 0; i < mesh.vertexCount; i++) {
    buf.set(mesh.positions.subarray(i * 3, i * 3 + 3), i * 12);
    buf.set(mesh.normals.subarray(i * 3, i * 3 + 3), i * 12 + 4);
    buf.set(mesh.uvs.subarray(i * 2, i * 2 + 2), i * 12 + 8);
    buf[i * 12 + 10] = mesh.heightNorm[i];
    buf[i * 12 + 11] = 0;
  }
  return buf;
}

export class OrbitCamera {
  yaw = 0.6;
  pitch = 0.18;
  distance = 1.0;
  target: Vec3 = [0, 0, 0];
  fov = Math.PI / 5.5;
  eye: Vec3 = [0, 0, 1];

  constructor(distance: number) {
    this.distance = distance;
  }

  update(aspect: number): Mat4 {
    const cp = Math.cos(this.pitch);
    this.eye = [
      this.target[0] + this.distance * cp * Math.sin(this.yaw),
      this.target[1] + this.distance * Math.sin(this.pitch),
      this.target[2] + this.distance * cp * Math.cos(this.yaw),
    ];
    const view = mat4LookAt(this.eye, this.target, [0, 1, 0]);
    const proj = mat4Perspective(this.fov, aspect, 1, 6000);
    return mat4Multiply(proj, view);
  }

  attach(canvas: HTMLCanvasElement) {
    let dragging = false;
    let lastX = 0, lastY = 0;
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); };
    const up = (e: PointerEvent) => { dragging = false; try { canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ } };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      this.yaw -= (e.clientX - lastX) * 0.008;
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + (e.clientY - lastY) * 0.008));
      lastX = e.clientX; lastY = e.clientY;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.distance = Math.max(120, Math.min(4000, this.distance * (1 + Math.sign(e.deltaY) * 0.09)));
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('wheel', wheel);
    };
  }
}

export class KilnRenderer {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  simPipeline: GPUComputePipeline;
  renderPipeline: GPURenderPipeline;
  simBindGroupLayout: GPUBindGroupLayout;
  renderBindGroupLayout: GPUBindGroupLayout;
  modelBindGroupLayout: GPUBindGroupLayout;
  depthView: GPUTextureView | null = null;
  depthSize = { w: 0, h: 0 };
  camera = new OrbitCamera(900);
  autoRotate = true;
  fps = 0;
  private frameTimes: number[] = [];
  private raf = 0;
  private lastT = 0;
  private destroyed = false;
  private modelAngle = 0;
  private currentModelBg: GPUBindGroup | null = null;
  private indexCount = 0;
  private simUniformBuf: GPUBuffer;
  private cameraBuf: GPUBuffer;
  private modelBuf: GPUBuffer;
  private simBindGroup: GPUBindGroup;
  private renderBindGroup: GPUBindGroup;
  private vertexCount = 0;

  constructor(canvas: HTMLCanvasElement, mesh: MeshData) {
    if (!deviceSingleton) throw new Error('先 await getGpuDevice()');
    this.device = deviceSingleton;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('WebGPU canvas 上下文获取失败');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
      // 截图需要把当前帧纹理 copy 出来
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });

    const loader = (name: string): string => {
      if (name.endsWith('common.wgsl')) return commonWgsl;
      throw new Error('未知 include: ' + name);
    };
    const simModule = this.device.createShaderModule({ code: preprocessWgsl(simWgsl, loader, 'sim.wgsl') });
    const renderModule = this.device.createShaderModule({ code: preprocessWgsl(renderWgsl, loader, 'render.wgsl') });

    this.simBindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        // compute 需要写回推演结果
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.simPipeline = this.device.createComputePipeline({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.simBindGroupLayout] }),
      compute: { module: simModule, entryPoint: 'main' },
    });

    this.renderBindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.modelBindGroupLayout = this.device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    });
    this.renderPipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({
        bindGroupLayouts: [this.renderBindGroupLayout, this.modelBindGroupLayout],
      }),
      vertex: { module: renderModule, entryPoint: 'vs_main' },
      fragment: { module: renderModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: 'less',
        format: 'depth24plus',
      },
    });

    // 几何缓冲
    const interleaved = interleave(mesh);
    this.vertexCount = mesh.vertexCount;
    this.indexCount = mesh.indexCount;
    const vBuf = this.device.createBuffer({
      size: interleaved.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(vBuf, 0, interleaved);
    const iBuf = this.device.createBuffer({
      size: Math.ceil(mesh.indices.byteLength / 4) * 4,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(iBuf, 0, mesh.indices);

    const outSize = mesh.vertexCount * VOUT_STRIDE;
    const outBuf = this.device.createBuffer({
      size: outSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });

    this.simUniformBuf = this.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.cameraBuf = this.device.createBuffer({ size: 160, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.modelBuf = this.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    this.simBindGroup = this.device.createBindGroup({
      layout: this.simBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.simUniformBuf } },
        { binding: 1, resource: { buffer: vBuf } },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });
    this.renderBindGroup = this.device.createBindGroup({
      layout: this.renderBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuf } },
        { binding: 1, resource: { buffer: vBuf } },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });
    this.currentModelBg = this.device.createBindGroup({
      layout: this.modelBindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: this.modelBuf } }],
    });

    // 存一份 index buffer 到 this 供绘制
    (this as unknown as { iBuf: GPUBuffer }).iBuf = iBuf;
    this.camera.distance = Math.max(mesh.height, mesh.radius * 2.4) * 2.1;
  }

  /** 写入推演参数并跑一次 compute（参数不变结果不变） */
  runSimulation(u: SimUniformData) {
    // 前两个槽位是 u32（seed/application），用同一缓冲的 u32 视图写入
    const data = new Float32Array(16);
    const u32 = new Uint32Array(data.buffer);
    u32[0] = u.seed >>> 0;
    u32[1] = u.application >>> 0;
    data.set([
      u.thicknessScale, u.baseThickness,
      u.peakTemp, u.reduction, u.cuo, u.fe2o3,
      u.sio2, u.p2o5, u.sno2, u.tio2,
      u.hasUnder, u.underMix, u.flowStrength, 0,
    ], 2);
    this.device.queue.writeBuffer(this.simUniformBuf, 0, data);
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.simPipeline);
    pass.setBindGroup(0, this.simBindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.vertexCount / 128));
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private ensureDepth(w: number, h: number) {
    if (this.depthView && this.depthSize.w === w && this.depthSize.h === h) return;
    const tex = this.device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = tex.createView();
    this.depthSize = { w, h };
  }

  private writeCamera(canvas: HTMLCanvasElement, cam: CameraUniformData, model: Mat4) {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    // 始终用轨道相机实时矩阵（不能让外部传入的 identity 占位覆盖）
    const viewProj = this.camera.update(aspect);
    // 布局与 render.wgsl Camera 对齐：每个 vec3 占 16 字节
    const c = new Float32Array(37);
    c.set(viewProj, 0);                 // 0..15
    c.set(cam.eyePos ?? this.camera.eye, 16);  // 16..18（19 对齐填充）
    c.set(cam.lightDir, 20);            // 20..22
    c.set(cam.lightColor, 24);          // 24..26
    c.set(cam.ambient, 28);             // 28..30
    c[32] = cam.exposure;
    c[33] = cam.underMix;
    c.set(cam.underColor, 34);          // 34..36
    this.device.queue.writeBuffer(this.cameraBuf, 0, c);
    this.device.queue.writeBuffer(this.modelBuf, 0, model);
  }

  private defaultLight(): CameraUniformData {
    return {
      viewProj: mat4Identity(), // 占位，writeCamera 内会用实时矩阵替换
      eyePos: this.camera.eye,
      lightDir: normalize([-0.45, 0.85, 0.55]),
      lightColor: [1.25, 1.2, 1.12],
      ambient: [0.42, 0.45, 0.5],
      exposure: 1.0,
      underMix: 0,
      underColor: [0, 0, 0],
    };
  }

  start(canvas: HTMLCanvasElement, lightOverrides?: Partial<CameraUniformData>) {
    const detach = this.camera.attach(canvas);
    const iBuf = (this as unknown as { iBuf: GPUBuffer }).iBuf;
    const loop = (t: number) => {
      if (this.destroyed) return;
      this.raf = requestAnimationFrame(loop);
      if (this.lastT) {
        const dt = t - this.lastT;
        if (dt > 0) {
          this.frameTimes.push(dt);
          if (this.frameTimes.length > 60) this.frameTimes.shift();
          this.fps = 1000 / (this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length);
        }
        if (this.autoRotate) this.modelAngle += dt * 0.00025;
      }
      this.lastT = t;

      const w = Math.max(2, canvas.clientWidth * (window.devicePixelRatio || 1));
      const h = Math.max(2, canvas.clientHeight * (window.devicePixelRatio || 1));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
      }
      this.ensureDepth(canvas.width, canvas.height);
      const light = { ...this.defaultLight(), ...lightOverrides };
      const model = mat4Identity();
      // 模型旋转写进 model matrix（绕 Y）
      const c = Math.cos(this.modelAngle), s = Math.sin(this.modelAngle);
      model[0] = c; model[2] = -s; model[8] = s; model[10] = c;
      this.writeCamera(canvas, light, model);

      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0.075, g: 0.082, b: 0.095, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        }],
        depthStencilAttachment: {
          view: this.depthView!,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(this.renderPipeline);
      pass.setBindGroup(0, this.renderBindGroup);
      pass.setBindGroup(1, this.currentModelBg!);
      pass.setIndexBuffer(iBuf, 'uint32');
      pass.drawIndexed(this.indexCount);
      pass.end();
      this.device.queue.submit([encoder.finish()]);
    };
    this.raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(this.raf); detach(); };
  }

  /** 当前帧截图为 PNG dataURL：WebGPU 走 texture copy，保证不空白 */
  async screenshot(): Promise<string> {
    await this.device.queue.onSubmittedWorkDone();
    const canvas = this.context.canvas as HTMLCanvasElement;
    const w = canvas.width, h = canvas.height;

    const tex = this.device.createTexture({
      size: [w, h],
      format: this.format,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToTexture(
      { texture: this.context.getCurrentTexture() },
      { texture: tex },
      [w, h, 1],
    );
    // rgba8unorm-srgb 需要转 buffer 时用 unpadded 对齐宽度
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    const buf = this.device.createBuffer({
      size: bytesPerRow * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    encoder.copyTextureToBuffer(
      { texture: tex },
      { buffer: buf, bytesPerRow, rowsPerImage: h },
      [w, h, 1],
    );
    this.device.queue.submit([encoder.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = new Uint8ClampedArray(buf.getMappedRange().slice(0));
    buf.unmap();
    buf.destroy();
    tex.destroy();

    // 去掉行 padding，翻转 Y（GPU 原点在左下，canvas 在左上）；bgra 格式交换红蓝
    const bgra = this.format.startsWith('bgra');
    const image = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * bytesPerRow;
      const dstOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        const si = srcRow + x * 4, di = dstOff + x * 4;
        image.data[di] = raw[si + (bgra ? 2 : 0)];
        image.data[di + 1] = raw[si + 1];
        image.data[di + 2] = raw[si + (bgra ? 0 : 2)];
        image.data[di + 3] = 255;
      }
    }
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d')!.putImageData(image, 0, 0);
    return out.toDataURL('image/png');
  }

  dispose() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
  }
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
