// ============================================================================
// WebGPU 渲染器：网格/釉场管理、双层 pass（HDR 釉面 + ACES 后处理）、
// 轨道相机、FPS 统计、截图
// ============================================================================

import type { GlazeField, MeshData, SimulationResult } from '../core/types';
import { clamp, lerp } from '../core/rng';
import glazeWgsl from './glaze.wgsl?raw';
import postWgsl from './post.wgsl?raw';

interface CameraUniforms {
  viewProj: Float32Array;
  model: Float32Array;
  eyePos: [number, number, number];
  _pad0: number;
  lightDir: [number, number, number];
  _pad1: number;
}

interface MaterialUniforms {
  bodyAbsorption: [number, number, number];
  _p0: number;
  redAbsorption: [number, number, number];
  _p1: number;
  cyanAbsorption: [number, number, number];
  _p2: number;
  scatterTint: [number, number, number];
  thicknessScale: number;
  roughness: number;
  _p3: number;
  _p4: number;
}

export interface OrbitState {
  yaw: number;
  pitch: number;
  distance: number;
  autoRotate: boolean;
}

export class WebGpuRenderer {
  device!: GPUDevice;
  context!: GPUCanvasContext;
  format!: GPUTextureFormat;
  private pipeline!: GPURenderPipeline;
  private postPipeline!: GPURenderPipeline;
  private bindGroup!: GPUBindGroup;
  private postBindGroup!: GPUBindGroup;
  private cameraBuffer!: GPUBuffer;
  private materialBuffer!: GPUBuffer;
  private postBuffer!: GPUBuffer;
  private fieldTexture!: GPUTexture;
  private detailTexture!: GPUTexture;
  private hdrTexture!: GPUTexture;
  private sampler!: GPUSampler;
  private hdrView!: GPUTextureView;
  private depthView!: GPUTextureView;
  private msaaView!: GPUTextureView;
  private vertexBuffer!: GPUBuffer;
  private normalBuffer!: GPUBuffer;
  private uvBuffer!: GPUBuffer;
  private indexBuffer!: GPUBuffer;
  private indexCount = 0;
  private meshBounds = { maxY: 1, maxR: 1 };

  orbit: OrbitState = { yaw: 0.6, pitch: 0.35, distance: 0, autoRotate: true };
  roughness = 0.18;
  exposure = 1.05;
  private lastTime = 0;
  private frameMs = 16.7;
  fps = 60;
  private raf = 0;
  private canvas: HTMLCanvasElement;
  private disposed = false;
  /** 旋转一整圈的耗时（秒），用于稳定帧率测量 */
  private modelMatrix = identity4();

  static async create(canvas: HTMLCanvasElement): Promise<WebGpuRenderer> {
    if (!('gpu' in navigator)) {
      throw new Error('当前浏览器不支持 WebGPU，请使用最新版 Chrome/Edge');
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('找不到可用的 GPU 适配器');
    const device = await adapter.requestDevice();
    const r = new WebGpuRenderer(canvas);
    r.device = device;
    r.format = navigator.gpu.getPreferredCanvasFormat();
    r.context = canvas.getContext('webgpu') as GPUCanvasContext;
    r.context.configure({ device, format: r.format, alphaMode: 'opaque' });
    r.initPipelines();
    r.bindInput();
    return r;
  }

  private constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  private initPipelines(): void {
    const shader = this.device.createShaderModule({ code: glazeWgsl });
    this.pipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: shader,
        entryPoint: 'vs_main',
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
          { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
          { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
        ],
      },
      fragment: {
        module: shader,
        entryPoint: 'fs_main',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: 'less',
        format: 'depth24plus',
      },
      multisample: { count: 4 },
    });

    const post = this.device.createShaderModule({ code: postWgsl });
    this.postPipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: post, entryPoint: 'vs_fullscreen' },
      fragment: {
        module: post,
        entryPoint: 'fs_main',
        targets: [{ format: this.format }],
      },
      primitive: { topology: 'triangle-list' },
    });

    // WGSL 布局：viewProj(64) + model(64) + eyePos(16) + lightDir(16) = 160
    this.cameraBuffer = this.device.createBuffer({
      size: 160,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.materialBuffer = this.device.createBuffer({
      size: 96,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    // PostUniforms 逻辑占 16 字节，但 uniform 绑定最小尺寸按 32 字节对齐要求
    this.postBuffer = this.device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = this.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'clamp-to-edge',
    });
  }

  private bindInput(): void {
    this.device.queue.writeBuffer(this.postBuffer, 0, new Float32Array([this.exposure, 0, 0, 0]));
  }

  /** 上传/替换网格 */
  setMesh(mesh: MeshData): void {
    this.vertexBuffer = this.device.createBuffer({
      size: mesh.positions.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.vertexBuffer, 0, toGpuView(mesh.positions));
    this.normalBuffer = this.device.createBuffer({
      size: mesh.normals.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.normalBuffer, 0, toGpuView(mesh.normals));
    this.uvBuffer = this.device.createBuffer({
      size: mesh.uvs.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.uvBuffer, 0, toGpuView(mesh.uvs));
    this.indexBuffer = this.device.createBuffer({
      size: mesh.indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.indexBuffer, 0, toGpuView(mesh.indices));
    this.indexCount = mesh.indices.length;
    this.meshBounds = { maxY: mesh.bounds.maxY, maxR: mesh.bounds.maxR };
    if (this.orbit.distance === 0) {
      this.orbit.distance = mesh.bounds.maxY * 1.9;
    }
  }

  /** 上传仿真结果（釉场 + 材质常量） */
  setSimulation(result: SimulationResult): void {
    const field = result.field;
    this.fieldTexture?.destroy();
    this.detailTexture?.destroy();
    this.fieldTexture = this.createFieldTexture(field, 0); // 厚度/铜红/天青/乳浊
    this.detailTexture = this.createFieldTexture(field, 1); // 气泡/蚯蚓/开片/流淌

    const mat: MaterialUniforms = {
      bodyAbsorption: result.bodyAbsorption,
      _p0: 0,
      redAbsorption: result.redAbsorption,
      _p1: 0,
      cyanAbsorption: result.cyanAbsorption,
      _p2: 0,
      scatterTint: result.scatterTint,
      // 厚度场标定：场中 1.0 对应约 2mm（绝大多数像素落在 0.2~1.4mm）
      thicknessScale: 2.0,
      roughness: this.roughness,
      _p3: 0,
      _p4: 0,
    };
    this.device.queue.writeBuffer(this.materialBuffer, 0, toGpuView(new Float32Array(packMaterial(mat))));

    this.bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuffer } },
        { binding: 1, resource: { buffer: this.materialBuffer } },
        { binding: 2, resource: this.fieldTexture.createView() },
        { binding: 3, resource: this.detailTexture.createView() },
        { binding: 4, resource: this.sampler },
      ],
    });
  }

  private createFieldTexture(field: GlazeField, pack: 0 | 1): GPUTexture {
    const data =
      pack === 0
        ? packRGBA(field.thickness, field.copperRed, field.skyCyan, field.opacity)
        : packRGBA(field.bubbles, field.earthworm, field.crackle, field.flow);
    const tex = this.device.createTexture({
      size: { width: field.width, height: field.height },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture(
      { texture: tex },
      toGpuView(data),
      { bytesPerRow: field.width * 4, rowsPerImage: field.height },
      { width: field.width, height: field.height },
    );
    return tex;
  }

  private ensureTargets(): void {
    // detached 或尚未布局时 clientWidth 可能为 0，回退到现有像素尺寸
    const cw = this.canvas.clientWidth || this.canvas.width || 1;
    const ch = this.canvas.clientHeight || this.canvas.height || 1;
    const w = cw * (window.devicePixelRatio || 1);
    const h = ch * (window.devicePixelRatio || 1);
    const need =
      !this.hdrView ||
      this.canvas.width !== Math.max(1, Math.floor(w)) ||
      this.canvas.height !== Math.max(1, Math.floor(h));
    if (!need) return;
    this.canvas.width = Math.max(1, Math.floor(w));
    this.canvas.height = Math.max(1, Math.floor(h));
    const size = { width: this.canvas.width, height: this.canvas.height };

    this.hdrTexture = this.device.createTexture({
      size,
      format: 'rgba16float',
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
      sampleCount: 1,
    });
    this.hdrView = this.hdrTexture.createView();
    this.depthView = this.device
      .createTexture({
        size,
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        sampleCount: 4,
      })
      .createView();
    this.msaaView = this.device
      .createTexture({
        size,
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        sampleCount: 4,
      })
      .createView();

    this.postBindGroup = this.device.createBindGroup({
      layout: this.postPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.hdrView },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.postBuffer } },
      ],
    });
  }

  start(): void {
    const loop = (t: number) => {
      if (this.disposed) return;
      if (this.lastTime > 0) {
        const dt = Math.min(0.05, (t - this.lastTime) / 1000);
        this.frameMs = lerp(this.frameMs, dt * 1000, 0.08);
        this.fps = 1000 / this.frameMs;
        if (this.orbit.autoRotate) this.orbit.yaw += dt * 0.5;
      }
      this.lastTime = t;
      this.render();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  setExposure(v: number): void {
    this.exposure = v;
    this.device.queue.writeBuffer(this.postBuffer, 0, new Float32Array([v, 0, 0, 0]));
  }

  setRoughness(v: number): void {
    this.roughness = clamp(v, 0.05, 0.8);
  }

  private render(): void {
    if (!this.bindGroup || this.indexCount === 0) return;
    this.ensureTargets();
    this.updateCamera();

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.msaaView,
          resolveTarget: this.hdrView,
          clearValue: { r: 0.06, g: 0.07, b: 0.09, a: 1 },
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    pass.setPipeline(this.pipeline);
    pass.setVertexBuffer(0, this.vertexBuffer);
    pass.setVertexBuffer(1, this.normalBuffer);
    pass.setVertexBuffer(2, this.uvBuffer);
    pass.setIndexBuffer(this.indexBuffer, 'uint32');
    pass.setBindGroup(0, this.bindGroup);
    pass.drawIndexed(this.indexCount);
    pass.end();

    const post = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    post.setPipeline(this.postPipeline);
    post.setBindGroup(0, this.postBindGroup);
    post.draw(3);
    post.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private updateCamera(): void {
    const { yaw, pitch, distance } = this.orbit;
    const cp = Math.cos(pitch);
    const eye: [number, number, number] = [
      distance * cp * Math.sin(yaw),
      distance * Math.sin(pitch) + this.meshBounds.maxY * 0.45,
      distance * cp * Math.cos(yaw),
    ];
    const target: [number, number, number] = [0, this.meshBounds.maxY * 0.42, 0];
    const view = lookAt(eye, target, [0, 1, 0]);
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = perspective((45 * Math.PI) / 180, aspect, 0.1, 500);
    const viewProj = multiply4(proj, view);

    // 模型居中并缩放到统一视高
    this.modelMatrix = identity4();
    const scale = 20 / Math.max(this.meshBounds.maxY, this.meshBounds.maxR * 2);
    this.modelMatrix[0] = scale;
    this.modelMatrix[5] = scale;
    this.modelMatrix[10] = scale;

    const cam: CameraUniforms = {
      viewProj,
      model: this.modelMatrix,
      eyePos: eye,
      _pad0: 0,
      lightDir: normalize3([-0.45, -0.85, -0.55]),
      _pad1: 0,
    };
    this.device.queue.writeBuffer(this.cameraBuffer, 0, toGpuView(new Float32Array(packCamera(cam))));
  }

  /**
   * 从 HDR 纹理读回并编码为 PNG dataURL。
   * 不依赖 swapchain（getCurrentTexture 的帧时序在截图时不可靠），
   * 直接 copy HDR 纹理，应用与 post.wgsl 一致的 ACES + sRGB 转换。
   */
  async screenshot(): Promise<string> {
    // 先确保队列里的渲染指令已落到 HDR 纹理
    this.render();
    await this.device.queue.onSubmittedWorkDone();

    const W = this.canvas.width;
    const H = this.canvas.height;
    // rgba16float = 每像素 8 字节；bytesPerRow 需 256 字节对齐
    const bytesPerRow = Math.ceil((W * 8) / 256) * 256;
    const buffer = this.device.createBuffer({
      size: bytesPerRow * H,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: this.hdrTexture },
      { buffer, bytesPerRow, rowsPerImage: H },
      { width: W, height: H },
    );
    this.device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(buffer.getMappedRange());
    const view = new DataView(mapped.buffer, mapped.byteOffset, mapped.byteLength);
    const image = new ImageData(W, H);
    for (let y = 0; y < H; y++) {
      const rowStart = y * bytesPerRow;
      for (let x = 0; x < W; x++) {
        const off = rowStart + x * 8;
        const r = halfToFloat(view.getUint16(off, true));
        const g = halfToFloat(view.getUint16(off + 2, true));
        const b = halfToFloat(view.getUint16(off + 4, true));
        const di = (y * W + x) * 4;
        image.data[di] = clampByte(linearToSrgb8(acesTonemap(r * this.exposure)));
        image.data[di + 1] = clampByte(linearToSrgb8(acesTonemap(g * this.exposure)));
        image.data[di + 2] = clampByte(linearToSrgb8(acesTonemap(b * this.exposure)));
        image.data[di + 3] = 255;
      }
    }
    buffer.unmap();
    buffer.destroy();
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    off.getContext('2d')!.putImageData(image, 0, 0);
    return off.toDataURL('image/png');
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.fieldTexture?.destroy();
    this.detailTexture?.destroy();
    this.device?.destroy();
  }
}

// ----------------------------------------------------------------------------
// 数据打包与矩阵工具
// ----------------------------------------------------------------------------

function packRGBA(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  a: Float32Array,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(r.length * 4);
  for (let i = 0; i < r.length; i++) {
    out[i * 4] = clampByte(r[i]);
    out[i * 4 + 1] = clampByte(g[i]);
    out[i * 4 + 2] = clampByte(b[i]);
    out[i * 4 + 3] = clampByte(a[i]);
  }
  return out;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 1 ? 255 : Math.round(v * 255);
}

/** 与 post.wgsl 中 acesTone 完全一致的 CPU 实现，用于截图色调映射 */
function acesTonemap(x: number): number {
  const a = 2.51;
  const b = 0.03;
  const c = 2.43;
  const d = 0.59;
  const e = 0.14;
  const v = (x * (a * x + b)) / (x * (c * x + d) + e);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 线性光 → sRGB 0..1（与 post.wgsl 的 pow(1/2.2) 近似保持一致） */
function linearToSrgb8(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.2) - 0.055;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** IEEE 754 half-float (uint16) → number，自包含实现避免依赖 ES2024 DataView.getFloat16 */
function halfToFloat(h: number): number {
  const sign = (h & 0x8000) >> 15;
  const exp = (h & 0x7c00) >> 10;
  const frac = h & 0x03ff;
  let val: number;
  if (exp === 0) {
    val = Math.pow(2, -14) * (frac / 1024);
  } else if (exp === 0x1f) {
    val = frac === 0 ? Infinity : NaN;
  } else {
    val = Math.pow(2, exp - 15) * (1 + frac / 1024);
  }
  return sign ? -val : val;
}

/**
 * WebGPU 类型要求 TypedArray 由 ArrayBuffer（非 SharedArrayBuffer）支撑。
 * 复制一份到全新 ArrayBuffer，顺带保证字节偏移/长度连续。
 */
function toGpuView(view: Float32Array): Float32Array<ArrayBuffer>;
function toGpuView(view: Uint32Array): Uint32Array<ArrayBuffer>;
function toGpuView(view: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer>;
function toGpuView(view: Float32Array | Uint32Array | Uint8ClampedArray): Float32Array | Uint32Array | Uint8ClampedArray {
  const copy = new ArrayBuffer(view.byteLength);
  new Uint8Array(copy).set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return new (view.constructor as new (buf: ArrayBuffer) => Float32Array | Uint32Array | Uint8ClampedArray)(copy);
}

function packCamera(c: CameraUniforms): ArrayBuffer {
  const buf = new Float32Array(32);
  buf.set(c.viewProj, 0); // mat4x4 16
  buf.set(c.model, 16); // 再 16 → 32，共 128 字节
  // eye/light 放在第二个 vec4 区块之后：按 WGSL 布局 viewProj(64) model(64) eye(16) light(16)
  const full = new Float32Array(32 + 8);
  full.set(buf, 0);
  full.set(c.eyePos, 32);
  full[35] = c._pad0;
  full.set(c.lightDir, 36);
  full[39] = c._pad1;
  return full.buffer;
}

function packMaterial(m: MaterialUniforms): ArrayBuffer {
  const f = new Float32Array(24);
  let o = 0;
  f.set(m.bodyAbsorption, o);
  f[o + 3] = m._p0;
  o += 4;
  f.set(m.redAbsorption, o);
  f[o + 3] = m._p1;
  o += 4;
  f.set(m.cyanAbsorption, o);
  f[o + 3] = m._p2;
  o += 4;
  f.set(m.scatterTint, o);
  f[o + 3] = m.thicknessScale;
  o += 4;
  f[o] = m.roughness;
  f[o + 1] = m._p3;
  f[o + 2] = m._p4;
  return f.buffer;
}

function identity4(): Float32Array {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function perspective(fovy: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = (far * near) / (near - far);
  return m;
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function lookAt(
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number],
): Float32Array {
  const z = normalize3([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  const x = normalize3(cross3(up, z));
  const y = cross3(z, x);
  const m = new Float32Array(16);
  m[0] = x[0];
  m[1] = y[0];
  m[2] = z[0];
  m[3] = 0;
  m[4] = x[1];
  m[5] = y[1];
  m[6] = z[1];
  m[7] = 0;
  m[8] = x[2];
  m[9] = y[2];
  m[10] = z[2];
  m[11] = 0;
  m[12] = -dot3(x, eye);
  m[13] = -dot3(y, eye);
  m[14] = -dot3(z, eye);
  m[15] = 1;
  return m;
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * 列主序矩阵乘法 out = a * b。
 * WGSL mat4x4 与 GL 风格 Float32Array 都是列主序：元素 m[col*4+row]。
 * 列主序下 out 的第 c 列 = a × (b 的第 c 列)。
 */
function multiply4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

